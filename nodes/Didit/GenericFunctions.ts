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
import { NodeApiError } from 'n8n-workflow';

export type DiditContext = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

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

export async function diditApiRequest<T = IDataObject>(
	this: DiditContext,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
	options: DiditRequestOptions = {},
): Promise<T> {
	const credentials = await this.getCredentials('diditApi');
	const baseUrl = String(credentials.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');

	const request: IHttpRequestOptions = {
		method,
		url: `${baseUrl}${path}`,
		json: !options.binary,
		headers: { Accept: options.binary ? 'application/pdf' : 'application/json' },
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
		const message = describeHttpStatus(status);
		throw new NodeApiError(
			this.getNode(),
			error as JsonObject,
			{
				...(message ? { message } : {}),
				...(status ? { httpCode: String(status) } : {}),
				...(options.itemIndex !== undefined ? { itemIndex: options.itemIndex } : {}),
			},
		);
	}
}

/** Follows limit/offset pagination of a Didit list endpoint and returns every row. */
export async function diditApiRequestAllItems(
	this: DiditContext,
	path: string,
	qs: IDataObject = {},
	options: DiditRequestOptions = {},
): Promise<IDataObject[]> {
	const pageSize = 100;
	const results: IDataObject[] = [];
	let offset = 0;
	// Bounded loop: stops on an empty page, on a page without `next`, or when `count` is reached.
	for (let page = 0; page < 10000; page++) {
		const response = (await diditApiRequest.call(
			this,
			'GET',
			path,
			undefined,
			{ ...qs, limit: pageSize, offset },
			options,
		)) as IDataObject;
		const rows = (response.results as IDataObject[] | undefined) ?? [];
		results.push(...rows);
		offset += rows.length;
		const count = typeof response.count === 'number' ? response.count : undefined;
		if (rows.length === 0 || !response.next || (count !== undefined && offset >= count)) break;
	}
	return results;
}

export async function getWorkflows(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const workflows = await diditApiRequestAllItems.call(this, '/v3/workflows/');
	return workflows
		.filter((workflow) => workflow.is_archived !== true)
		.map((workflow) => {
			const id = String(workflow.workflow_id ?? workflow.uuid);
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
