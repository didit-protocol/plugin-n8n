import type { IDataObject, IHttpRequestOptions, INode } from 'n8n-workflow';

import fx_aml_screen from './fixtures/aml-screen.json';
import fx_bank_account from './fixtures/bank-account.json';
import fx_bank_balances from './fixtures/bank-balances.json';
import fx_bank_link_create from './fixtures/bank-link-create.json';
import fx_blocklist_add from './fixtures/blocklist-add.json';
import fx_blocklist_remove from './fixtures/blocklist-remove.json';
import fx_email_check from './fixtures/email-check.json';
import fx_email_send from './fixtures/email-send.json';
import fx_error_401 from './fixtures/error-401.json';
import fx_error_404 from './fixtures/error-404.json';
import fx_error_429 from './fixtures/error-429.json';
import fx_kyb_search from './fixtures/kyb-search.json';
import fx_kyb_select from './fixtures/kyb-select.json';
import fx_list_entry_create from './fixtures/list-entry-create.json';
import fx_lists_list from './fixtures/lists-list.json';
import fx_phone_check from './fixtures/phone-check.json';
import fx_phone_send from './fixtures/phone-send.json';
import fx_session_create from './fixtures/session-create.json';
import fx_session_decision from './fixtures/session-decision.json';
import fx_session_delete from './fixtures/session-delete.json';
import fx_session_update_status from './fixtures/session-update-status.json';
import fx_sessions_list from './fixtures/sessions-list.json';
import fx_transaction_create from './fixtures/transaction-create.json';
import fx_transaction_get from './fixtures/transaction-get.json';
import fx_webhook_destination_create from './fixtures/webhook-destination-create.json';
import fx_webhook_destination_get from './fixtures/webhook-destination-get.json';
import fx_workflows_list from './fixtures/workflows-list.json';

const FIXTURES: Record<string, unknown> = {
	'aml-screen': fx_aml_screen,
	'bank-account': fx_bank_account,
	'bank-balances': fx_bank_balances,
	'bank-link-create': fx_bank_link_create,
	'blocklist-add': fx_blocklist_add,
	'blocklist-remove': fx_blocklist_remove,
	'email-check': fx_email_check,
	'email-send': fx_email_send,
	'error-401': fx_error_401,
	'error-404': fx_error_404,
	'error-429': fx_error_429,
	'kyb-search': fx_kyb_search,
	'kyb-select': fx_kyb_select,
	'list-entry-create': fx_list_entry_create,
	'lists-list': fx_lists_list,
	'phone-check': fx_phone_check,
	'phone-send': fx_phone_send,
	'session-create': fx_session_create,
	'session-decision': fx_session_decision,
	'session-delete': fx_session_delete,
	'session-update-status': fx_session_update_status,
	'sessions-list': fx_sessions_list,
	'transaction-create': fx_transaction_create,
	'transaction-get': fx_transaction_get,
	'webhook-destination-create': fx_webhook_destination_create,
	'webhook-destination-get': fx_webhook_destination_get,
	'workflows-list': fx_workflows_list,
};

export function fixture<T = IDataObject>(name: string): T {
	if (!(name in FIXTURES)) throw new Error(`Unknown fixture ${name}`);
	return structuredClone(FIXTURES[name]) as T;
}

export const NODE: INode = {
	id: 'node-1',
	name: 'Didit',
	type: '@didit-protocol/n8n-nodes-didit.didit',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
	credentials: { diditApi: { id: 'cred-1', name: 'Didit API' } },
};

export const CREDENTIALS = { apiKey: 'test-api-key', baseUrl: 'https://verification.didit.me' };

export type Responder = (request: IHttpRequestOptions) => unknown;

export interface FakeContext {
	requests: IHttpRequestOptions[];
	staticData: IDataObject;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	ctx: any;
}

/** A minimal stand-in for n8n's execute/hook/webhook function contexts. */
export function fakeContext(options: {
	params: IDataObject | IDataObject[];
	respond?: Responder | unknown[];
	continueOnFail?: boolean;
	staticData?: IDataObject;
	webhookUrl?: string;
	request?: { headers: Record<string, string>; rawBody?: Buffer; body?: unknown };
	workflow?: { id?: string; name?: string };
	credentials?: IDataObject;
	node?: INode;
}): FakeContext {
	const requests: IHttpRequestOptions[] = [];
	const staticData = options.staticData ?? {};
	const paramsFor = (i: number): IDataObject =>
		Array.isArray(options.params) ? options.params[i] : options.params;
	const queue = Array.isArray(options.respond) ? [...options.respond] : undefined;
	const responses: { status?: number; body?: unknown } = {};
	const listeners: Record<string, Array<() => void>> = {};
	// Stands in for the Express response n8n gives the webhook: finish() simulates n8n's own answer.
	const res = {
		statusCode: 200,
		writableFinished: false,
		status(code: number) {
			responses.status = code;
			res.statusCode = code;
			return res;
		},
		json(body: unknown) {
			responses.body = body;
			return res;
		},
		once(event: string, listener: () => void) {
			(listeners[event] ??= []).push(listener);
			return res;
		},
		finish(statusCode = 200) {
			res.statusCode = statusCode;
			res.writableFinished = true;
			for (const event of ['finish', 'close']) for (const l of listeners[event] ?? []) l();
		},
		abort() {
			for (const l of listeners.close ?? []) l();
		},
	};

	const ctx = {
		getInputData: () =>
			Array.from({ length: Array.isArray(options.params) ? options.params.length : 1 }, () => ({
				json: {},
			})),
		getNodeParameter: (name: string, i?: number | unknown, ...fallback: unknown[]) => {
			const index = typeof i === 'number' ? i : 0;
			const value = paramsFor(index)[name];
			if (value === undefined) {
				if (fallback.length) return fallback[0];
				throw new Error(`Missing test parameter ${name}`);
			}
			return value;
		},
		getNode: () => options.node ?? NODE,
		getCredentials: async () => options.credentials ?? CREDENTIALS,
		continueOnFail: () => options.continueOnFail ?? false,
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getWorkflow: () => options.workflow ?? { id: 'wf-1', name: 'KYC onboarding' },
		getRequestObject: () => options.request ?? { headers: {} },
		getBodyData: () => options.request?.body ?? {},
		getResponseObject: () => res,
		res,
		response: responses,
		helpers: {
			httpRequestWithAuthentication: async (credential: string, request: IHttpRequestOptions) => {
				if (credential !== 'diditApi') throw new Error('wrong credential');
				requests.push(request);
				const next = queue ? queue.shift() : (options.respond as Responder | undefined)?.(request);
				if (next instanceof Error) throw next;
				return next;
			},
			returnJsonArray: (data: IDataObject | IDataObject[]) =>
				(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			constructExecutionMetaData: (
				items: Array<{ json: IDataObject }>,
				meta: { itemData: { item: number } },
			) => items.map((item) => ({ ...item, pairedItem: meta.itemData })),
			prepareBinaryData: async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				fileName,
				mimeType,
			}),
		},
	};
	return { requests, staticData, ctx };
}

/** An error shaped like the one n8n's HTTP helper throws for a non-2xx response. */
export function httpError(status: number, body: unknown): Error {
	const error = new Error(`Request failed with status code ${status}`) as Error & IDataObject;
	error.httpCode = String(status);
	error.response = { status, data: body } as IDataObject;
	return error;
}
