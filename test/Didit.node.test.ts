import type { IDataObject } from 'n8n-workflow';
// eslint-disable-next-line @n8n/community-nodes/no-restricted-imports -- test only; not in the published package
import { runInNewContext } from 'vm';
import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { DiditApi } from '../credentials/DiditApi.credentials';
import { Didit } from '../nodes/Didit/Didit.node';
import { DiditTrigger } from '../nodes/DiditTrigger/DiditTrigger.node';
import { NODE, fakeContext, fixture, httpError } from './helpers';

const BASE = 'https://verification.didit.me';
const SESSION = '11111111-2222-3333-4444-555555555555';

async function run(
	params: IDataObject | IDataObject[],
	respond: unknown[],
	continueOnFail = false,
) {
	const fake = fakeContext({ params, respond, continueOnFail });
	const output = await new Didit().execute.call(fake.ctx);
	return { ...fake, output: output[0] };
}

interface Case {
	title: string;
	params: IDataObject;
	fixture: string;
	method: string;
	path: string;
	body?: IDataObject;
	qs?: IDataObject;
	idempotencyKey?: string;
}

const cases: Case[] = [
	{
		title: 'session: create from a workflow',
		params: {
			resource: 'session',
			operation: 'create',
			workflowId: 'wf-uuid',
			vendorData: 'user-123',
			additionalFields: {
				callback: 'https://example.com/done',
				language: 'es',
				email: 'jane@example.com',
				send_notification_emails: true,
				first_name: 'Jane',
				metadata: '{"plan":"pro"}',
				tags: 'vip, onboarding',
				idempotencyKey: 'order-42',
			},
		},
		fixture: 'session-create',
		method: 'POST',
		path: '/v3/session/',
		body: {
			workflow_id: 'wf-uuid',
			vendor_data: 'user-123',
			callback: 'https://example.com/done',
			language: 'es',
			metadata: { plan: 'pro' },
			tags: ['vip', 'onboarding'],
			contact_details: { email: 'jane@example.com', send_notification_emails: true },
			expected_details: { first_name: 'Jane' },
		},
		idempotencyKey: 'order-42',
	},
	{
		title: 'session: get decision',
		params: {
			resource: 'session',
			operation: 'getDecision',
			sessionId: SESSION,
			include: ['events'],
		},
		fixture: 'session-decision',
		method: 'GET',
		path: `/v3/session/${SESSION}/decision/`,
		qs: { include: 'events' },
	},
	{
		title: 'session: update status',
		params: {
			resource: 'session',
			operation: 'updateStatus',
			sessionId: SESSION,
			newStatus: 'Declined',
			updateOptions: { comment: 'Document mismatch' },
		},
		fixture: 'session-update-status',
		method: 'PATCH',
		path: `/v3/session/${SESSION}/update-status/`,
		body: { new_status: 'Declined', comment: 'Document mismatch' },
	},
	{
		title: 'session: resubmit named steps',
		params: {
			resource: 'session',
			operation: 'updateStatus',
			sessionId: SESSION,
			newStatus: 'Resubmitted',
			updateOptions: { nodes_to_resubmit: '[{"node_id":"feature_ocr","feature":"OCR"}]' },
		},
		fixture: 'session-update-status',
		method: 'PATCH',
		path: `/v3/session/${SESSION}/update-status/`,
		body: {
			new_status: 'Resubmitted',
			nodes_to_resubmit: [{ node_id: 'feature_ocr', feature: 'OCR' }],
		},
	},
	{
		title: 'session: delete never keeps face data',
		params: { resource: 'session', operation: 'delete', sessionId: SESSION, privacyErasure: false },
		fixture: 'session-delete',
		method: 'DELETE',
		path: `/v3/session/${SESSION}/delete/`,
		body: { retain_face_embeddings: false },
	},
	{
		title: 'session: delete as privacy erasure',
		params: { resource: 'session', operation: 'delete', sessionId: SESSION, privacyErasure: true },
		fixture: 'session-delete',
		method: 'DELETE',
		path: `/v3/session/${SESSION}/delete/`,
		body: { retain_face_embeddings: false, deletion_instruction: 'privacy_erasure' },
	},
	{
		title: 'aml: screen a company with ongoing monitoring',
		params: {
			resource: 'aml',
			operation: 'screen',
			fullName: 'Acme Trading Ltd',
			entityType: 'company',
			additionalFields: {
				nationality: 'GB',
				include_ongoing_monitoring: true,
				vendor_data: 'biz-9',
			},
		},
		fixture: 'aml-screen',
		method: 'POST',
		path: '/v3/aml/',
		body: {
			full_name: 'Acme Trading Ltd',
			entity_type: 'company',
			nationality: 'GB',
			include_ongoing_monitoring: true,
			vendor_data: 'biz-9',
		},
	},
	{
		title: 'phone: send code',
		params: {
			resource: 'phone',
			operation: 'sendCode',
			phoneNumber: '+14155552671',
			additionalFields: { code_size: 6, preferred_channel: 'sms', vendor_data: 'user-1234' },
		},
		fixture: 'phone-send',
		method: 'POST',
		path: '/v3/phone/send/',
		body: {
			phone_number: '+14155552671',
			options: { code_size: 6, preferred_channel: 'sms' },
			vendor_data: 'user-1234',
		},
	},
	{
		title: 'phone: check code',
		params: {
			resource: 'phone',
			operation: 'checkCode',
			phoneNumber: '+14155552671',
			code: '123456',
			checkOptions: { voip_number_action: 'DECLINE' },
		},
		fixture: 'phone-check',
		method: 'POST',
		path: '/v3/phone/check/',
		body: { phone_number: '+14155552671', code: '123456', voip_number_action: 'DECLINE' },
	},
	{
		title: 'email: send code',
		params: {
			resource: 'email',
			operation: 'sendCode',
			email: 'alice@example.com',
			additionalFields: { locale: 'fr' },
		},
		fixture: 'email-send',
		method: 'POST',
		path: '/v3/email/send/',
		body: { email: 'alice@example.com', options: { locale: 'fr' } },
	},
	{
		title: 'email: check code',
		params: {
			resource: 'email',
			operation: 'checkCode',
			email: 'alice@example.com',
			code: '654321',
			checkOptions: {},
		},
		fixture: 'email-check',
		method: 'POST',
		path: '/v3/email/check/',
		body: { email: 'alice@example.com', code: '654321' },
	},
	{
		title: 'kyb: search a company by registration number',
		params: {
			resource: 'kyb',
			operation: 'search',
			countryCode: 'gb',
			searchBy: 'registration_number',
			searchValue: '00445790',
			additionalFields: {},
		},
		fixture: 'kyb-search',
		method: 'POST',
		path: '/v3/kyb/search/',
		body: { country_code: 'GB', registration_number: '00445790' },
	},
	{
		title: 'kyb: select a registry result',
		params: {
			resource: 'kyb',
			operation: 'select',
			kybResponseId: '69aeeb95febb0f1704042259',
			additionalFields: { vendor_data: 'company-1234' },
		},
		fixture: 'kyb-select',
		method: 'POST',
		path: '/v3/kyb/select/',
		body: { kyb_response_id: '69aeeb95febb0f1704042259', vendor_data: 'company-1234' },
	},
	{
		title: 'transaction: create',
		params: {
			resource: 'transaction',
			operation: 'create',
			transactionId: 'txn-001',
			category: 'finance',
			direction: 'outbound',
			amount: '250.5',
			currency: 'EUR',
			subjectVendorData: 'user-12345',
			subjectFullName: 'Jane Doe',
			additionalFields: { action_type: 'withdrawal', transaction_at: '2026-11-20T10:00:00.000Z' },
		},
		fixture: 'transaction-create',
		method: 'POST',
		path: '/v3/transactions/',
		body: {
			transaction_id: 'txn-001',
			transaction_category: 'finance',
			transaction_at: '2026-11-20T10:00:00.000Z',
			transaction_details: {
				direction: 'outbound',
				amount: '250.5',
				currency: 'EUR',
				action_type: 'withdrawal',
			},
			subject: { vendor_data: 'user-12345', full_name: 'Jane Doe' },
		},
	},
	{
		title: 'transaction: get',
		params: {
			resource: 'transaction',
			operation: 'get',
			transactionUuid: 'abcdef12-3456-4890-abcd-ef1234567890',
		},
		fixture: 'transaction-get',
		method: 'GET',
		path: '/v3/transactions/abcdef12-3456-4890-abcd-ef1234567890/',
	},
	{
		title: 'blocklist: add',
		params: {
			resource: 'blocklist',
			operation: 'add',
			sessionId: SESSION,
			items: ['face', 'email'],
		},
		fixture: 'blocklist-add',
		method: 'POST',
		path: '/v3/blocklist/add/',
		body: { session_id: SESSION, blocklist_face: true, blocklist_email: true },
	},
	{
		title: 'blocklist: remove',
		params: { resource: 'blocklist', operation: 'remove', sessionId: SESSION, items: ['document'] },
		fixture: 'blocklist-remove',
		method: 'POST',
		path: '/v3/blocklist/remove/',
		body: { session_id: SESSION, unblock_document: true },
	},
	{
		title: 'list: add an entry from a session',
		params: {
			resource: 'list',
			operation: 'addEntry',
			listId: 'list-uuid',
			source: 'session',
			referenceSessionId: SESSION,
			additionalFields: { comment: 'Reported fraud' },
		},
		fixture: 'list-entry-create',
		method: 'POST',
		path: '/v3/lists/list-uuid/entries/',
		body: { reference_session_id: SESSION, comment: 'Reported fraud' },
	},
	{
		title: 'bank: create a bank link',
		params: {
			resource: 'bank',
			operation: 'createLink',
			access: 'ongoing',
			additionalFields: { data: ['balances'], end_user_reference: 'client-7731', country: 'ES' },
		},
		fixture: 'bank-link-create',
		method: 'POST',
		path: '/v3/bank/links/',
		body: {
			access: 'ongoing',
			country: 'ES',
			data: ['accounts', 'balances'],
			end_user: { reference: 'client-7731' },
		},
	},
	{
		title: 'bank: get account',
		params: { resource: 'bank', operation: 'getAccount', accountId: 'acc-1' },
		fixture: 'bank-account',
		method: 'GET',
		path: '/v3/bank/accounts/acc-1/',
	},
	{
		title: 'bank: get balances',
		params: { resource: 'bank', operation: 'getBalances', accountId: 'acc-1' },
		fixture: 'bank-balances',
		method: 'GET',
		path: '/v3/bank/accounts/acc-1/balances/',
	},
];

describe('Didit node operations', () => {
	it.each(cases)('$title', async (c) => {
		const response = fixture(c.fixture);
		const { requests, output } = await run(c.params, [response]);
		expect(requests).toHaveLength(1);
		const [request] = requests;
		expect(request.method).toBe(c.method);
		expect(request.url).toBe(`${BASE}${c.path}`);
		expect(request.body).toEqual(c.body);
		expect(request.qs).toEqual(c.qs);
		if (c.idempotencyKey) expect(request.headers?.['Idempotency-Key']).toBe(c.idempotencyKey);
		expect(output).toHaveLength(1);
		expect(output[0].json).toMatchObject(response);
		expect(output[0].pairedItem).toEqual({ item: 0 });
	});

	it('session: get many with a limit returns the rows and sends filters', async () => {
		const response = fixture('sessions-list');
		const { requests, output } = await run(
			{
				resource: 'session',
				operation: 'getAll',
				returnAll: false,
				limit: 1,
				filters: { status: ['Approved', 'In Review'], vendor_data: 'u-1' },
			},
			[response],
		);
		expect(requests[0].url).toBe(`${BASE}/v3/sessions/`);
		expect(requests[0].qs).toEqual({ status: 'Approved,In Review', vendor_data: 'u-1', limit: 1 });
		expect(output).toHaveLength(1);
		expect(output[0].json.session_id).toBe((response.results as IDataObject[])[0].session_id);
	});

	it('session: get many with return all follows pagination', async () => {
		const page = fixture('sessions-list');
		const rows = page.results as IDataObject[];
		const { requests, output } = await run(
			{ resource: 'session', operation: 'getAll', returnAll: true, filters: {} },
			[
				{ count: 3, next: 'next-page', results: rows },
				{ count: 3, next: null, results: [rows[0]] },
			],
		);
		expect(requests.map((r) => r.qs)).toEqual([
			{ limit: 100, offset: 0 },
			{ limit: 100, offset: 2 },
		]);
		expect(output).toHaveLength(3);
	});

	it('session: generate PDF returns a binary file', async () => {
		const pdf = Buffer.from('%PDF-1.7 test');
		const { requests, output } = await run(
			{
				resource: 'session',
				operation: 'generatePdf',
				sessionId: SESSION,
				binaryPropertyName: 'report',
				reportLanguage: 'en',
			},
			[pdf],
		);
		expect(requests[0].url).toBe(`${BASE}/v3/session/${SESSION}/generate-pdf/`);
		expect(requests[0].encoding).toBe('arraybuffer');
		expect(requests[0].qs).toEqual({ language: 'en' });
		expect(output[0].binary?.report).toMatchObject({
			mimeType: 'application/pdf',
			fileName: `didit-session-${SESSION}.pdf`,
			data: pdf.toString('base64'),
		});
	});

	it('list: remove entry', async () => {
		const { requests, output } = await run(
			{ resource: 'list', operation: 'removeEntry', listId: 'list-uuid', entryId: 'entry-uuid' },
			[undefined],
		);
		expect(requests[0].method).toBe('DELETE');
		expect(requests[0].url).toBe(`${BASE}/v3/lists/list-uuid/entries/entry-uuid/`);
		expect(output[0].json).toEqual({
			deleted: true,
			list_uuid: 'list-uuid',
			entry_uuid: 'entry-uuid',
		});
	});

	it('load options: workflows show the latest published version, not a draft', async () => {
		const { ctx } = fakeContext({
			params: {},
			respond: [
				{
					count: 4,
					next: null,
					results: [
						{
							workflow_id: 'a',
							workflow_label: 'KYC draft',
							version: 3,
							status: 'draft',
							features: 'OCR + AML',
						},
						{
							workflow_id: 'a',
							workflow_label: 'KYC',
							version: 2,
							status: 'published',
							features: 'OCR + LIVENESS',
							is_default: true,
						},
						{
							workflow_id: 'a',
							workflow_label: 'KYC old',
							version: 1,
							status: 'published',
							features: 'OCR',
						},
						{ workflow_id: 'c', workflow_label: 'Never published', version: 1, status: 'draft' },
					],
				},
			],
		});
		const options = await new Didit().methods.loadOptions.getWorkflows.call(ctx);
		expect(options).toEqual([{ name: 'KYC (default)', value: 'a', description: 'OCR + LIVENESS' }]);
	});

	it('session: return all follows next past a count capped at 100', async () => {
		const rows = (n: number, from: number) =>
			Array.from({ length: n }, (_, k) => ({
				session_id: `s-${from + k}`,
				session_kind: 'business',
			}));
		const { requests, output } = await run(
			{
				resource: 'session',
				operation: 'getAll',
				returnAll: true,
				filters: { session_kind: 'business' },
			},
			[
				{
					count: 100,
					next: `${BASE}/v3/sessions/?limit=100&offset=100&session_kind=business`,
					results: rows(100, 0),
				},
				{ count: 100, next: null, results: rows(30, 100) },
			],
		);
		expect(requests.map((r) => r.qs?.offset)).toEqual([0, 100]);
		expect(output).toHaveLength(130);
		expect(output[129].json.session_id).toBe('s-129');
	});

	it('session: return all with both kinds lists KYC and KYB separately', async () => {
		const { requests, output } = await run(
			{
				resource: 'session',
				operation: 'getAll',
				returnAll: true,
				filters: { session_kind: 'all' },
			},
			[
				{ count: 1, next: null, results: [{ session_id: 'u-1', session_kind: 'user' }] },
				{ count: 2, next: null, results: [{ session_id: 'b-1' }, { session_id: 'b-2' }] },
			],
		);
		expect(requests.map((r) => r.qs?.session_kind)).toEqual(['user', 'business']);
		expect(output.map((o) => o.json.session_id)).toEqual(['u-1', 'b-1', 'b-2']);
	});

	it('session: create refuses a link lifetime outside 1 hour to 28 days', async () => {
		for (const seconds of [900, 2419201, 3600.5]) {
			const fake = fakeContext({
				params: {
					resource: 'session',
					operation: 'create',
					workflowId: 'wf',
					vendorData: '',
					additionalFields: { session_expiration_time: seconds },
				},
				respond: [],
			});
			await expect(new Didit().execute.call(fake.ctx)).rejects.toThrow(
				/from 3600 \(1 hour\) to 2419200/,
			);
			expect(fake.requests).toHaveLength(0);
		}
		const { requests } = await run(
			{
				resource: 'session',
				operation: 'create',
				workflowId: 'wf',
				vendorData: '',
				additionalFields: { session_expiration_time: '3600' },
			},
			[fixture('session-create')],
		);
		expect(requests[0].body).toMatchObject({ session_expiration_time: 3600 });
	});

	const txn = (extra: IDataObject) => ({
		resource: 'transaction',
		operation: 'create',
		transactionId: 'txn-2',
		category: 'travel_rule',
		direction: 'outbound',
		amount: '0.000125000000000001',
		currency: 'BTC',
		subjectVendorData: 'u',
		subjectFullName: 'Jane Doe',
		additionalFields: {},
		...extra,
	});

	it('transaction: sends the amount exactly and forwards Travel Rule details', async () => {
		const { requests } = await run(
			txn({ additionalFields: { travel_rule_details: '{"status":"AWAITING_COUNTERPARTY"}' } }),
			[fixture('transaction-create')],
		);
		const body = requests[0].body as IDataObject;
		expect((body.transaction_details as IDataObject).amount).toBe('0.000125000000000001');
		expect(body.travel_rule_details).toEqual({ status: 'AWAITING_COUNTERPARTY' });
	});

	it('transaction: rejects a malformed amount or Travel Rule details without a status', async () => {
		for (const params of [
			txn({ amount: '-5' }),
			txn({ amount: '1e5' }),
			txn({ amount: '0.0000000000000000001' }),
			txn({ additionalFields: { travel_rule_details: '{"originator_data":{}}' } }),
		]) {
			const fake = fakeContext({ params, respond: [] });
			await expect(new Didit().execute.call(fake.ctx)).rejects.toThrow(
				/Amount must be|must include a status/,
			);
			expect(fake.requests).toHaveLength(0);
		}
	});

	it('transaction: marks a crypto transfer and its network so wallet screening runs', async () => {
		const { requests } = await run(
			txn({ category: 'finance', currency: 'USDT', currencyKind: 'crypto', cryptoChain: ' tron ' }),
			[fixture('transaction-create')],
		);
		const details = (requests[0].body as IDataObject).transaction_details as IDataObject;
		expect(details.currency_kind).toBe('crypto');
		expect(details.crypto_params).toEqual({ crypto_chain: 'TRON' });

		// Fiat (the default) sends neither field, even if a network was left in the parameters.
		const fiat = await run(txn({ currency: 'EUR', cryptoChain: 'ETH' }), [
			fixture('transaction-create'),
		]);
		const fiatDetails = (fiat.requests[0].body as IDataObject).transaction_details as IDataObject;
		expect(fiatDetails).not.toHaveProperty('currency_kind');
		expect(fiatDetails).not.toHaveProperty('crypto_params');
	});

	it('load options: lists', async () => {
		const response = fixture('lists-list');
		const { ctx } = fakeContext({ params: {}, respond: [response] });
		const options = await new Didit().methods.loadOptions.getLists.call(ctx);
		expect(options[0].value).toBe((response.results as IDataObject[])[0].uuid);
	});
});

describe('Didit node errors', () => {
	it('a wrong API key gives a plain English error', async () => {
		const error = httpError(401, fixture('error-401'));
		await expect(
			run({ resource: 'session', operation: 'getDecision', sessionId: SESSION, include: [] }, [
				error,
			]),
		).rejects.toMatchObject({
			message: 'Didit: This API key has expired.',
			description: expect.stringMatching(/API key is wrong, revoked or expired/),
		});
	});

	it('a forbidden response keeps Didit’s own reason and code', async () => {
		const error = httpError(403, {
			detail: 'Not enough credits for a registry search.',
			code: 'insufficient_credits',
		});
		const { output } = await run(
			{
				resource: 'kyb',
				operation: 'search',
				countryCode: 'GB',
				searchBy: 'name',
				searchValue: 'Acme',
			},
			[error],
			true,
		);
		expect(output[0].json.error).toBe(
			'Didit: Not enough credits for a registry search. (insufficient_credits)',
		);
	});

	it('keeps Didit’s reason and the item on the error n8n’s own request helper throws', async () => {
		// n8n's authenticated helper throws a NodeApiError itself; wrapping it again would return it unchanged.
		const wrapped = new NodeApiError(
			NODE,
			httpError(403, { detail: 'Not enough credits.', code: 'insufficient_credits' }) as never,
		);
		const failure = await run(
			[
				{ resource: 'session', operation: 'getDecision', sessionId: SESSION },
				{ resource: 'session', operation: 'getDecision', sessionId: SESSION },
			],
			[fixture('session-decision'), wrapped],
		).catch((error: unknown) => error);
		expect(failure).toBe(wrapped);
		expect(wrapped).toMatchObject({
			message: 'Didit: Not enough credits. (insufficient_credits)',
			description: expect.stringMatching(/no access to this resource/),
			httpCode: '403',
		});
		expect(wrapped.context.itemIndex).toBe(1);
	});

	it('falls back to the status explanation when Didit gives no reason', async () => {
		await expect(
			run({ resource: 'session', operation: 'getDecision', sessionId: SESSION }, [
				httpError(403, {}),
			]),
		).rejects.toThrow(/no access to this resource/);
	});

	it('refuses a plain http API address before sending the key', async () => {
		const fake = fakeContext({
			params: { resource: 'transaction', operation: 'get', transactionUuid: 'x' },
			respond: [{}],
			credentials: { apiKey: 'test-api-key', baseUrl: 'http://verification.didit.me' },
		});
		await expect(new Didit().execute.call(fake.ctx)).rejects.toThrow(/must start with https:\/\//);
		expect(fake.requests).toHaveLength(0);
	});

	it('not found and rate limit are explained', async () => {
		await expect(
			run({ resource: 'session', operation: 'getDecision', sessionId: SESSION }, [
				httpError(404, fixture('error-404')),
			]),
		).rejects.toBeInstanceOf(NodeApiError);
		await expect(
			run({ resource: 'session', operation: 'getDecision', sessionId: SESSION }, [
				httpError(429, fixture('error-429')),
			]),
		).rejects.toThrow(/rate limit/);
	});

	it('a network failure surfaces as a node error', async () => {
		const network = Object.assign(new Error('getaddrinfo ENOTFOUND verification.didit.me'), {
			code: 'ENOTFOUND',
		});
		await expect(
			run({ resource: 'session', operation: 'getDecision', sessionId: SESSION }, [network]),
		).rejects.toBeInstanceOf(NodeApiError);
	});

	it('continue on fail keeps going with an error item', async () => {
		const { output } = await run(
			[
				{ resource: 'session', operation: 'getDecision', sessionId: SESSION },
				{ resource: 'session', operation: 'getDecision', sessionId: SESSION },
			],
			[httpError(401, fixture('error-401')), fixture('session-decision')],
			true,
		);
		expect(output).toHaveLength(2);
		expect(String(output[0].json.error)).toMatch(/API key/);
		expect(output[1].json.session_id).toBe(SESSION);
	});

	it('invalid metadata JSON is rejected before calling Didit', async () => {
		const fake = fakeContext({
			params: {
				resource: 'session',
				operation: 'create',
				workflowId: 'wf',
				vendorData: '',
				additionalFields: { metadata: '{not json' },
			},
			respond: [],
		});
		await expect(new Didit().execute.call(fake.ctx)).rejects.toThrow(
			/Metadata must be a JSON object/,
		);
		expect(fake.requests).toHaveLength(0);
	});

	it('the API key is never part of the request the node builds', async () => {
		const { requests } = await run(
			{ resource: 'transaction', operation: 'get', transactionUuid: 'x' },
			[{}],
		);
		expect(JSON.stringify(requests)).not.toContain('test-api-key');
	});

	it('never follows a redirect that could carry the API key elsewhere', async () => {
		const { requests } = await run(
			[
				{ resource: 'transaction', operation: 'get', transactionUuid: 'x' },
				{
					resource: 'session',
					operation: 'generatePdf',
					sessionId: SESSION,
					binaryPropertyName: 'report',
					reportLanguage: 'en',
				},
			],
			[{}, Buffer.from('%PDF')],
		);
		expect(requests).toHaveLength(2);
		for (const request of requests) expect(request.disableFollowRedirect).toBe(true);
	});
});

describe('Customer-facing text', () => {
	it('names no messaging app or other supplier in any option or description', () => {
		const text = JSON.stringify([new Didit().description, new DiditTrigger().description]);
		for (const name of ['telegram', 'whatsapp', 'viber', 'zalo', 'signal', 'imessage']) {
			expect(text.toLowerCase()).not.toMatch(new RegExp(`\\b${name}\\b`));
		}
	});
});

describe('Didit API credential', () => {
	it('sends the key in x-api-key and tests it against the workflows endpoint', () => {
		const credential = new DiditApi();
		expect(credential.authenticate).toEqual({
			type: 'generic',
			properties: { headers: { 'x-api-key': '={{$credentials.apiKey}}' } },
		});
		expect(credential.test.request.url).toBe('/v3/workflows/');
		expect(credential.test.request.disableFollowRedirect).toBe(true);
		const rules = (credential.test.rules ?? []) as Array<{
			properties: { value: number; message: string };
		}>;
		expect(rules.find((r) => r.properties.value === 401)?.properties.message).toMatch(
			/wrong, revoked or expired/,
		);
		expect(rules.find((r) => r.properties.value === 403)?.properties.message).toMatch(
			/accepted this API key/,
		);
		expect(credential.properties.find((p) => p.name === 'apiKey')?.typeOptions?.password).toBe(
			true,
		);
	});

	it('tests the address the node will use, and refuses http:// as the node does', () => {
		const expression = String(new DiditApi().test.request.baseURL);
		const body = /^=\{\{([\s\S]*)\}\}$/.exec(expression)?.[1];
		expect(body).toBeDefined();
		// The expression is plain JavaScript over $credentials, as n8n evaluates it.
		const baseUrlFor = (credentials: IDataObject) =>
			runInNewContext(`(${body})`, { $credentials: credentials, String }) as string;
		expect(baseUrlFor({})).toBe(BASE);
		expect(baseUrlFor({ baseUrl: ' https://eu.example.com/ ' })).toBe('https://eu.example.com');
		for (const baseUrl of ['http://verification.didit.me', 'verification.didit.me', 'ftp://x']) {
			expect(baseUrlFor({ baseUrl })).toBe('https://base-url-must-start-with-https.invalid');
		}
	});
});
