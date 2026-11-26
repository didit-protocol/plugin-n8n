import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export type DiditContext =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| IHookFunctions
	| IWebhookFunctions;

export const DEFAULT_BASE_URL = 'https://verification.didit.me';

export interface DiditRequestOptions {
	/** Return the response body as a Buffer (for PDF downloads). */
	binary?: boolean;
	/** Idempotency-Key header for write calls. */
	idempotencyKey?: string;
	itemIndex?: number;
}

/** Plain English messages for the HTTP status codes the Didit API documents. */
export function describeHttpStatus(status: number | undefined): string | undefined {
	switch (status) {
		case 400:
			return 'Didit rejected the request: check the fields listed in the error details';
		case 401:
			return 'The Didit API key is wrong, revoked or expired: update the Didit API credential';
		case 402:
			return 'The Didit balance cannot cover this request: top up your balance in the Didit Business Console';
		case 403:
			return 'This API key has no access to this resource or action, or the request came from an address outside its IP list';
		case 404:
			return 'Didit could not find this resource (or it is outside the API key’s workflows)';
		case 409:
			return 'The request conflicts with the current state of the resource in Didit';
		case 429:
			return 'Didit rate limit reached: wait a moment and try again';
		case 500:
		case 502:
		case 503:
		case 504:
			return 'Didit is temporarily unavailable: try again shortly';
		default:
			return undefined;
	}
}

function errorStatus(error: JsonObject): number | undefined {
	const candidates = [
		error.httpCode,
		error.statusCode,
		error.status,
		(error.response as JsonObject | undefined)?.status,
		(error.cause as JsonObject | undefined)?.status,
	];
	for (const candidate of candidates) {
		const value = Number(candidate);
		if (Number.isInteger(value) && value >= 100) return value;
	}
	return undefined;
}

/** Didit's own reason for a refusal: `detail` (or `message`) and `code`, from the response body. */
export function diditErrorReason(error: JsonObject): string | undefined {
	const cause = error.cause as JsonObject | undefined;
	const candidates = [
		(error.response as JsonObject | undefined)?.data,
		(cause?.response as JsonObject | undefined)?.data,
		cause?.error,
		error.error,
	];
	for (const candidate of candidates) {
		let data = candidate;
		if (typeof data === 'string') {
			try {
				data = JSON.parse(data) as JsonObject;
			} catch {
				continue;
			}
		}
		if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
		const body = data as JsonObject;
		const detail = [body.detail, body.message, body.error].find(
			(value) => typeof value === 'string' && value.trim(),
		) as string | undefined;
		const code = typeof body.code === 'string' && body.code ? body.code : undefined;
		if (detail && code) return `${detail} (${code})`;
		if (detail) return detail;
		if (code) return code;
	}
	return undefined;
}

/** The API address from the credential. Refuses anything but HTTPS, before the key is attached. */
export function diditBaseUrl(credentials: IDataObject): string {
	const baseUrl = String(credentials.baseUrl || DEFAULT_BASE_URL)
		.trim()
		.replace(/\/+$/, '');
	if (!/^https:\/\//i.test(baseUrl)) {
		throw new Error(
			'The Didit API address in the credential must start with https://, so the API key is never sent unencrypted',
		);
	}
	return baseUrl;
}

export async function diditApiRequest<T = IDataObject>(
	this: DiditContext,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
	options: DiditRequestOptions = {},
): Promise<T> {
	const credentials = await this.getCredentials('diditApi');
	let baseUrl: string;
	try {
		baseUrl = diditBaseUrl(credentials);
	} catch (error) {
		throw new NodeOperationError(this.getNode(), (error as Error).message, {
			...(options.itemIndex !== undefined ? { itemIndex: options.itemIndex } : {}),
		});
	}

	const request: IHttpRequestOptions = {
		method,
		url: `${baseUrl}${path}`,
		json: !options.binary,
		headers: { Accept: options.binary ? 'application/pdf' : 'application/json' },
		// Never follow a redirect: the next hop could be plain HTTP or another host, and n8n would send the
		// API key (and the body) there as well. Didit's API does not redirect.
		disableFollowRedirect: true,
	};
	if (body !== undefined && Object.keys(body).length > 0) request.body = body;
	if (qs !== undefined && Object.keys(qs).length > 0) request.qs = qs;
	if (options.idempotencyKey) {
		request.headers = { ...request.headers, 'Idempotency-Key': options.idempotencyKey };
	}
	if (options.binary) {
		request.encoding = 'arraybuffer';
	}

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(this, 'diditApi', request)) as T;
	} catch (error) {
		const status = errorStatus(error as JsonObject);
		const explanation = describeHttpStatus(status);
		const reason = diditErrorReason(error as JsonObject);
		const message = reason ? `Didit: ${reason}` : explanation;
		if (error instanceof NodeApiError) {
			// n8n's helper already threw its own NodeApiError, and wrapping it again returns it unchanged:
			// add Didit's reason and the item to that error instead.
			const apiError = error;
			if (message) apiError.message = message;
			if (reason && explanation) apiError.description = explanation;
			if (status) apiError.httpCode = String(status);
			if (options.itemIndex !== undefined) apiError.context.itemIndex = options.itemIndex;
			throw apiError;
		}
		throw new NodeApiError(this.getNode(), error as JsonObject, {
			...(message ? { message } : {}),
			...(reason && explanation ? { description: explanation } : {}),
			...(status ? { httpCode: String(status) } : {}),
			...(options.itemIndex !== undefined ? { itemIndex: options.itemIndex } : {}),
		});
	}
}

/** The offset in a `next` URL, or undefined when there is no next page. */
function nextOffset(next: unknown): number | undefined {
	if (typeof next !== 'string' || !next) return undefined;
	const match = /[?&]offset=(\d+)/.exec(next);
	return match ? Number(match[1]) : undefined;
}

/**
 * Follows limit/offset pagination of a Didit list endpoint until `next` is null, and returns every row.
 * `count` is not used as a total: some endpoints cap it (sessions stop counting at 100).
 */
export async function diditApiRequestAllItems(
	this: DiditContext,
	path: string,
	qs: IDataObject = {},
	options: DiditRequestOptions = {},
): Promise<IDataObject[]> {
	const pageSize = 100;
	const results: IDataObject[] = [];
	let offset = 0;
	// Bounded loop: stops on an empty page or a page without `next`.
	for (let page = 0; page < 100000; page++) {
		const response = (await diditApiRequest.call(
			this,
			'GET',
			path,
			undefined,
			{ ...qs, limit: pageSize, offset },
			options,
		)) as IDataObject;
		const rows = (response.results as IDataObject[] | undefined) ?? [];
		for (const row of rows) results.push(row);
		if (rows.length === 0 || !response.next) break;
		const next = nextOffset(response.next);
		offset = next !== undefined && next > offset ? next : offset + rows.length;
	}
	return results;
}

/**
 * The workflows a session can use: one option per workflow_id, from its latest published version.
 * List Workflows returns one row per version, drafts included, while Create Session runs the
 * latest published version of the workflow_id.
 */
export async function getWorkflows(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const rows = await diditApiRequestAllItems.call(this, '/v3/workflows/');
	const latest = new Map<string, IDataObject>();
	for (const row of rows) {
		if (row.is_archived === true) continue;
		if (row.status !== undefined && row.status !== 'published') continue;
		const id = String(row.workflow_id ?? row.uuid);
		const current = latest.get(id);
		if (!current || Number(row.version ?? 0) > Number(current.version ?? 0)) latest.set(id, row);
	}
	return [...latest.entries()].map(([id, workflow]) => {
		const label = String(workflow.workflow_label ?? id);
		return {
			name: workflow.is_default ? `${label} (default)` : label,
			value: id,
			description: workflow.features ? String(workflow.features) : undefined,
		};
	});
}

export async function getLists(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const lists = await diditApiRequestAllItems.call(this, '/v3/lists/');
	return lists.map((list) => ({
		name: `${String(list.name)} (${String(list.list_type)}, ${String(list.entry_type)})`,
		value: String(list.uuid),
		description: list.description ? String(list.description) : undefined,
	}));
}

/** Removes keys whose value is undefined, null or an empty string. */
export function compact(object: IDataObject): IDataObject {
	const result: IDataObject = {};
	for (const [key, value] of Object.entries(object)) {
		if (value === undefined || value === null || value === '') continue;
		result[key] = value;
	}
	return result;
}

/** Parses a JSON parameter that n8n may hand over as a string or as an object. Returns null when invalid. */
export function parseJsonParameter(value: unknown): IDataObject | undefined | null {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value === 'object') return Array.isArray(value) ? null : (value as IDataObject);
	try {
		const parsed: unknown = JSON.parse(String(value));
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
		return parsed as IDataObject;
	} catch {
		return null;
	}
}
