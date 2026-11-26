import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	compact,
	diditApiRequest,
	diditApiRequestAllItems,
	parseJsonParameter,
	type DiditRequestOptions,
} from './GenericFunctions';

type Result = IDataObject | IDataObject[] | INodeExecutionData;

const enc = encodeURIComponent;

/** Create Session accepts a link lifetime from 1 hour to 28 days. */
export const SESSION_EXPIRATION_MIN_SECONDS = 3600;
export const SESSION_EXPIRATION_MAX_SECONDS = 2419200;

/** A non-negative decimal with up to 18 decimal places (the direction carries the sign). */
const DECIMAL_AMOUNT = /^\d+(\.\d{1,18})?$/;

async function api(
	ctx: IExecuteFunctions,
	...args: Parameters<typeof diditApiRequest>
): Promise<IDataObject> {
	return (await diditApiRequest.apply(ctx, args)) as IDataObject;
}

function json(
	ctx: IExecuteFunctions,
	i: number,
	value: unknown,
	name: string,
): IDataObject | undefined {
	const parsed = parseJsonParameter(value);
	if (parsed === null) {
		throw new NodeOperationError(ctx.getNode(), `${name} must be a JSON object`, { itemIndex: i });
	}
	return parsed && Object.keys(parsed).length > 0 ? parsed : undefined;
}

/** Splits additional fields into the body and the request options (idempotency key). */
function takeRequestOptions(fields: IDataObject, i: number): [IDataObject, DiditRequestOptions] {
	const { idempotencyKey, ...rest } = fields;
	return [
		rest,
		{ itemIndex: i, idempotencyKey: idempotencyKey ? String(idempotencyKey) : undefined },
	];
}

function str(ctx: IExecuteFunctions, name: string, i: number): string {
	return String(ctx.getNodeParameter(name, i)).trim();
}

function required(ctx: IExecuteFunctions, name: string, label: string, i: number): string {
	const value = str(ctx, name, i);
	if (!value) throw new NodeOperationError(ctx.getNode(), `${label} is required`, { itemIndex: i });
	return value;
}

async function session(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	if (operation === 'create') {
		const [fields, opts] = takeRequestOptions(
			ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
			i,
		);
		const contact = compact({
			email: fields.email,
			phone: fields.phone,
			send_notification_emails: fields.send_notification_emails,
		});
		const expected = compact({
			first_name: fields.first_name,
			last_name: fields.last_name,
			date_of_birth: fields.date_of_birth,
			nationality: fields.nationality,
		});
		const tags = String(fields.tags ?? '')
			.split(',')
			.map((tag) => tag.trim())
			.filter(Boolean);
		const expiration = fields.session_expiration_time;
		if (expiration !== undefined && expiration !== null && expiration !== '') {
			const seconds = Number(expiration);
			if (
				!Number.isInteger(seconds) ||
				seconds < SESSION_EXPIRATION_MIN_SECONDS ||
				seconds > SESSION_EXPIRATION_MAX_SECONDS
			) {
				throw new NodeOperationError(
					ctx.getNode(),
					`Session Expiration must be a whole number of seconds from ${SESSION_EXPIRATION_MIN_SECONDS} (1 hour) to ${SESSION_EXPIRATION_MAX_SECONDS} (28 days)`,
					{ itemIndex: i },
				);
			}
			fields.session_expiration_time = seconds;
		}
		const body = compact({
			workflow_id: required(ctx, 'workflowId', 'Workflow', i),
			vendor_data: str(ctx, 'vendorData', i),
			callback: fields.callback,
			callback_method: fields.callback_method,
			language: fields.language,
			session_expiration_time: fields.session_expiration_time,
			sandbox_scenario: fields.sandbox_scenario,
			metadata: json(ctx, i, fields.metadata, 'Metadata'),
			tags: tags.length ? tags : undefined,
			contact_details: Object.keys(contact).length ? contact : undefined,
			expected_details: Object.keys(expected).length ? expected : undefined,
		});
		return await api(ctx, 'POST', '/v3/session/', body, undefined, opts);
	}

	if (operation === 'getAll') {
		const filters = ctx.getNodeParameter('filters', i, {}) as IDataObject;
		const qs = compact({
			...filters,
			status:
				Array.isArray(filters.status) && filters.status.length
					? filters.status.join(',')
					: undefined,
		});
		if (ctx.getNodeParameter('returnAll', i) as boolean) {
			if (qs.session_kind !== 'all') {
				return await diditApiRequestAllItems.call(ctx, '/v3/sessions/', qs, { itemIndex: i });
			}
			// With session_kind=all one page holds a page of each kind, and `next` follows only the KYC
			// side: list each kind on its own so no row is skipped.
			const rows: IDataObject[] = [];
			for (const kind of ['user', 'business']) {
				const page = await diditApiRequestAllItems.call(
					ctx,
					'/v3/sessions/',
					{ ...qs, session_kind: kind },
					{ itemIndex: i },
				);
				for (const row of page) rows.push(row);
			}
			return rows;
		}
		const limit = ctx.getNodeParameter('limit', i) as number;
		const response = (await api(
			ctx,
			'GET',
			'/v3/sessions/',
			undefined,
			{ ...qs, limit },
			{
				itemIndex: i,
			},
		)) as IDataObject;
		return ((response.results as IDataObject[]) ?? []).slice(0, limit);
	}

	const sessionId = enc(required(ctx, 'sessionId', 'Session ID', i));

	if (operation === 'getDecision') {
		const include = ctx.getNodeParameter('include', i, []) as string[];
		return await api(
			ctx,
			'GET',
			`/v3/session/${sessionId}/decision/`,
			undefined,
			include.length ? { include: include.join(',') } : undefined,
			{ itemIndex: i },
		);
	}

	if (operation === 'updateStatus') {
		const options = ctx.getNodeParameter('updateOptions', i, {}) as IDataObject;
		const newStatus = str(ctx, 'newStatus', i);
		let nodes: unknown;
		if (newStatus === 'Resubmitted' && options.nodes_to_resubmit) {
			try {
				nodes =
					typeof options.nodes_to_resubmit === 'string'
						? JSON.parse(options.nodes_to_resubmit || '[]')
						: options.nodes_to_resubmit;
			} catch {
				nodes = undefined;
				throw new NodeOperationError(ctx.getNode(), 'Steps to Resubmit must be a JSON array', {
					itemIndex: i,
				});
			}
			if (!Array.isArray(nodes)) {
				throw new NodeOperationError(ctx.getNode(), 'Steps to Resubmit must be a JSON array', {
					itemIndex: i,
				});
			}
			if (nodes.length === 0) nodes = undefined;
		}
		if (options.send_email && !options.email_address) {
			throw new NodeOperationError(
				ctx.getNode(),
				'Email Address is required to notify the user by email',
				{
					itemIndex: i,
				},
			);
		}
		const body = compact({
			new_status: newStatus,
			comment: options.comment,
			send_email: options.send_email,
			email_address: options.email_address,
			email_language: options.send_email ? options.email_language : undefined,
			nodes_to_resubmit: nodes as IDataObject[] | undefined,
		});
		return await api(ctx, 'PATCH', `/v3/session/${sessionId}/update-status/`, body, undefined, {
			itemIndex: i,
		});
	}

	if (operation === 'delete') {
		// Deletion means deletion: the session's face data goes with it, never kept as a template.
		const body: IDataObject = { retain_face_embeddings: false };
		if (ctx.getNodeParameter('privacyErasure', i, false) as boolean) {
			body.deletion_instruction = 'privacy_erasure';
		}
		const response = await api(ctx, 'DELETE', `/v3/session/${sessionId}/delete/`, body, undefined, {
			itemIndex: i,
		});
		return { deleted: true, ...((response as IDataObject) ?? {}) };
	}

	if (operation === 'generatePdf') {
		const language = str(ctx, 'reportLanguage', i);
		const binaryPropertyName = required(ctx, 'binaryPropertyName', 'Output field', i);
		const data = (await api(
			ctx,
			'GET',
			`/v3/session/${sessionId}/generate-pdf/`,
			undefined,
			language ? { language } : undefined,
			{ binary: true, itemIndex: i },
		)) as unknown as ArrayBuffer | Buffer;
		const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
		const binary = await ctx.helpers.prepareBinaryData(
			buffer,
			`didit-session-${decodeURIComponent(sessionId)}.pdf`,
			'application/pdf',
		);
		return {
			json: { session_id: decodeURIComponent(sessionId) },
			binary: { [binaryPropertyName]: binary },
		};
	}

	throw new NodeOperationError(ctx.getNode(), `Unknown session operation: ${operation}`, {
		itemIndex: i,
	});
}

async function aml(ctx: IExecuteFunctions, _operation: string, i: number): Promise<Result> {
	const [fields, opts] = takeRequestOptions(
		ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
		i,
	);
	const body = compact({
		full_name: required(ctx, 'fullName', 'Full Name', i),
		entity_type: str(ctx, 'entityType', i),
		...fields,
		metadata: json(ctx, i, fields.metadata, 'Metadata'),
	});
	return await api(ctx, 'POST', '/v3/aml/', body, undefined, opts);
}

async function phone(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	const phoneNumber = required(ctx, 'phoneNumber', 'Phone Number', i);
	if (operation === 'sendCode') {
		const [fields, opts] = takeRequestOptions(
			ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
			i,
		);
		const options = compact({
			code_size: fields.code_size,
			locale: fields.locale,
			preferred_channel: fields.preferred_channel,
		});
		const body = compact({
			phone_number: phoneNumber,
			options: Object.keys(options).length ? options : undefined,
			vendor_data: fields.vendor_data,
			metadata: json(ctx, i, fields.metadata, 'Metadata'),
		});
		return await api(ctx, 'POST', '/v3/phone/send/', body, undefined, opts);
	}
	const body = compact({
		phone_number: phoneNumber,
		code: required(ctx, 'code', 'Code', i),
		...(ctx.getNodeParameter('checkOptions', i, {}) as IDataObject),
	});
	return await api(ctx, 'POST', '/v3/phone/check/', body, undefined, {
		itemIndex: i,
	});
}

async function email(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	const address = required(ctx, 'email', 'Email', i);
	if (operation === 'sendCode') {
		const [fields, opts] = takeRequestOptions(
			ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
			i,
		);
		const options = compact({
			code_size: fields.code_size,
			alphanumeric_code: fields.alphanumeric_code,
			locale: fields.locale,
		});
		const body = compact({
			email: address,
			options: Object.keys(options).length ? options : undefined,
			vendor_data: fields.vendor_data,
			metadata: json(ctx, i, fields.metadata, 'Metadata'),
		});
		return await api(ctx, 'POST', '/v3/email/send/', body, undefined, opts);
	}
	const body = compact({
		email: address,
		code: required(ctx, 'code', 'Code', i),
		...(ctx.getNodeParameter('checkOptions', i, {}) as IDataObject),
	});
	return await api(ctx, 'POST', '/v3/email/check/', body, undefined, {
		itemIndex: i,
	});
}

async function kyb(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	const [fields, opts] = takeRequestOptions(
		ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
		i,
	);
	const common = {
		vendor_data: fields.vendor_data,
		metadata: json(ctx, i, fields.metadata, 'Metadata'),
	};
	if (operation === 'search') {
		const body = compact({
			country_code: required(ctx, 'countryCode', 'Country Code', i).toUpperCase(),
			[str(ctx, 'searchBy', i)]: required(ctx, 'searchValue', 'Search Value', i),
			...common,
		});
		return await api(ctx, 'POST', '/v3/kyb/search/', body, undefined, opts);
	}
	const body = compact({
		kyb_response_id: required(ctx, 'kybResponseId', 'Registry Result ID', i),
		...common,
	});
	return await api(ctx, 'POST', '/v3/kyb/select/', body, undefined, opts);
}

async function transaction(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	if (operation === 'get') {
		const id = enc(required(ctx, 'transactionUuid', 'Transaction ID', i));
		return await api(ctx, 'GET', `/v3/transactions/${id}/`, undefined, undefined, {
			itemIndex: i,
		});
	}
	const [fields, opts] = takeRequestOptions(
		ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
		i,
	);
	const category = str(ctx, 'category', i);
	// Sent as a decimal string so amounts such as 0.000125 BTC or 18-decimal tokens stay exact.
	const amount = String(ctx.getNodeParameter('amount', i) ?? '').trim();
	if (!DECIMAL_AMOUNT.test(amount)) {
		throw new NodeOperationError(
			ctx.getNode(),
			'Amount must be a positive decimal number with up to 18 decimal places, such as 1500 or 0.000125',
			{ itemIndex: i },
		);
	}
	const travelRule = json(ctx, i, fields.travel_rule_details, 'Travel Rule Details');
	if (travelRule && !travelRule.status) {
		throw new NodeOperationError(
			ctx.getNode(),
			'Travel Rule Details must include a status, such as "AWAITING_COUNTERPARTY"',
			{ itemIndex: i },
		);
	}
	// Didit screens wallets only for transactions marked crypto; fiat keeps Didit's default.
	const crypto = ctx.getNodeParameter('currencyKind', i, 'fiat') === 'crypto';
	const chain = crypto
		? String(ctx.getNodeParameter('cryptoChain', i, '') ?? '')
				.trim()
				.toUpperCase()
		: '';
	const body = compact({
		transaction_id: required(ctx, 'transactionId', 'Your Transaction ID', i),
		transaction_category: category,
		transaction_at: fields.transaction_at
			? new Date(String(fields.transaction_at)).toISOString()
			: undefined,
		time_zone: fields.time_zone,
		transaction_details: compact({
			direction: str(ctx, 'direction', i),
			amount,
			currency: required(ctx, 'currency', 'Currency', i),
			currency_kind: crypto ? 'crypto' : undefined,
			crypto_params: chain ? { crypto_chain: chain } : undefined,
			action_type: fields.action_type,
			payment_details: fields.payment_details,
		}),
		subject: compact({
			vendor_data: required(ctx, 'subjectVendorData', 'Subject Vendor Data', i),
			full_name: required(ctx, 'subjectFullName', 'Subject Full Name', i),
			entity_type: fields.entity_type,
		}),
		counterparty: json(ctx, i, fields.counterparty, 'Counterparty'),
		custom_properties: json(ctx, i, fields.custom_properties, 'Custom Properties'),
		travel_rule_details: travelRule,
	});
	return await api(ctx, 'POST', '/v3/transactions/', body, undefined, opts);
}

async function blocklist(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	const items = ctx.getNodeParameter('items', i, []) as string[];
	if (!items.length) {
		throw new NodeOperationError(ctx.getNode(), 'Choose at least one item', { itemIndex: i });
	}
	const prefix = operation === 'add' ? 'blocklist' : 'unblock';
	const body: IDataObject = { session_id: required(ctx, 'sessionId', 'Session ID', i) };
	for (const item of items) body[`${prefix}_${item}`] = true;
	return await api(ctx, 'POST', `/v3/blocklist/${operation}/`, body, undefined, {
		itemIndex: i,
	});
}

async function list(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	const listId = enc(required(ctx, 'listId', 'List', i));
	if (operation === 'removeEntry') {
		const entryId = enc(required(ctx, 'entryId', 'Entry ID', i));
		await api(ctx, 'DELETE', `/v3/lists/${listId}/entries/${entryId}/`, undefined, undefined, {
			itemIndex: i,
		});
		return {
			deleted: true,
			list_uuid: decodeURIComponent(listId),
			entry_uuid: decodeURIComponent(entryId),
		};
	}
	const [fields, opts] = takeRequestOptions(
		ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
		i,
	);
	const source = str(ctx, 'source', i);
	const body = compact({
		...(source === 'session'
			? { reference_session_id: required(ctx, 'referenceSessionId', 'Session ID', i) }
			: { value: required(ctx, 'value', 'Value', i) }),
		...fields,
	});
	return await api(ctx, 'POST', `/v3/lists/${listId}/entries/`, body, undefined, opts);
}

async function bank(ctx: IExecuteFunctions, operation: string, i: number): Promise<Result> {
	if (operation === 'getAccount' || operation === 'getBalances') {
		const accountId = enc(required(ctx, 'accountId', 'Account ID', i));
		const suffix = operation === 'getBalances' ? 'balances/' : '';
		return await api(ctx, 'GET', `/v3/bank/accounts/${accountId}/${suffix}`, undefined, undefined, {
			itemIndex: i,
		});
	}
	const [fields, opts] = takeRequestOptions(
		ctx.getNodeParameter('additionalFields', i, {}) as IDataObject,
		i,
	);
	const { end_user_reference: reference, data, ...rest } = fields;
	const body = compact({
		access: str(ctx, 'access', i),
		...rest,
		data: Array.isArray(data) && data.length ? ['accounts', ...data] : undefined,
		end_user: reference ? { reference } : undefined,
	});
	return await api(ctx, 'POST', '/v3/bank/links/', body, undefined, opts);
}

export const resourceHandlers: Record<
	string,
	(ctx: IExecuteFunctions, operation: string, i: number) => Promise<Result>
> = { session, aml, phone, email, kyb, transaction, blocklist, list, bank };
