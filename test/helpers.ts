import { readFileSync } from 'fs';
import { join } from 'path';
import type { IDataObject, IHttpRequestOptions, INode } from 'n8n-workflow';

export function fixture<T = IDataObject>(name: string): T {
	return JSON.parse(readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8')) as T;
}

export const NODE: INode = {
	id: 'node-1',
	name: 'Didit',
	type: 'n8n-nodes-didit.didit',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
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
}): FakeContext {
	const requests: IHttpRequestOptions[] = [];
	const staticData = options.staticData ?? {};
	const paramsFor = (i: number): IDataObject =>
		Array.isArray(options.params) ? options.params[i] : options.params;
	const queue = Array.isArray(options.respond) ? [...options.respond] : undefined;
	const responses: { status?: number; body?: unknown } = {};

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
		getNode: () => NODE,
		getCredentials: async () => CREDENTIALS,
		continueOnFail: () => options.continueOnFail ?? false,
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getWorkflow: () => options.workflow ?? { id: 'wf-1', name: 'KYC onboarding' },
		getRequestObject: () => options.request ?? { headers: {} },
		getBodyData: () => options.request?.body ?? {},
		getResponseObject: () => {
			const res = {
				status(code: number) {
					responses.status = code;
					return res;
				},
				json(body: unknown) {
					responses.body = body;
					return res;
				},
			};
			return res;
		},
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
