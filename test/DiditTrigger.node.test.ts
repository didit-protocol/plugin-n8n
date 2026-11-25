import { createHmac } from 'crypto';
import type { IDataObject } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DiditTrigger } from '../nodes/DiditTrigger/DiditTrigger.node';
import { canonicalJson } from '../nodes/DiditTrigger/signature';
import { fakeContext, fixture, httpError } from './helpers';

const BASE = 'https://verification.didit.me';
const WEBHOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';
const SECRET = 'secret-from-didit';
const NOW = 1774970000;

function signedDelivery(body: IDataObject, secret = SECRET, timestamp = NOW) {
	return {
		headers: {
			'x-timestamp': String(timestamp),
			'x-signature-v2': createHmac('sha256', secret).update(canonicalJson(body)).digest('hex'),
		},
		body,
	};
}

const statusEvent = {
	event_id: 'evt-1',
	webhook_type: 'status.updated',
	timestamp: NOW,
	session_id: 'sess-1',
	status: 'Approved',
	decision: { status: 'Approved' },
};

describe('Didit Trigger webhook lifecycle', () => {
	const hooks = new DiditTrigger().webhookMethods.default;

	it('creates a destination on activation and stores its secret', async () => {
		const destination = fixture('webhook-destination-create');
		const fake = fakeContext({
			params: { events: ['status.updated', 'data.updated'] },
			respond: [destination],
		});
		await expect(hooks.create.call(fake.ctx)).resolves.toBe(true);
		expect(fake.requests[0].method).toBe('POST');
		expect(fake.requests[0].url).toBe(`${BASE}/v3/webhook/destinations/`);
		expect(fake.requests[0].body).toEqual({
			label: 'n8n: KYC onboarding',
			url: WEBHOOK_URL,
			enabled: true,
			webhook_version: 'v3',
			subscribed_events: ['status.updated', 'data.updated'],
		});
		expect(fake.staticData.destinationId).toBe(destination.uuid);
		expect(fake.staticData.webhookSecret).toBe(destination.secret_shared_key);
	});

	it('refuses an address that is not HTTPS', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			webhookUrl: 'http://localhost:5678/webhook/x',
		});
		await expect(hooks.create.call(fake.ctx)).rejects.toThrow(/HTTPS/);
		expect(fake.requests).toHaveLength(0);
	});

	it('deletes the destination on deactivation and clears what it stored', async () => {
		const fake = fakeContext({
			params: {},
			respond: [undefined],
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET, seenEvents: { a: 1 } },
		});
		await expect(hooks.delete.call(fake.ctx)).resolves.toBe(true);
		expect(fake.requests[0].method).toBe('DELETE');
		expect(fake.requests[0].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(fake.staticData).toEqual({});
	});

	it('treats a destination already removed in Didit as deleted', async () => {
		const fake = fakeContext({
			params: {},
			respond: [httpError(404, { detail: 'Webhook destination not found.' })],
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
		});
		await expect(hooks.delete.call(fake.ctx)).resolves.toBe(true);
		expect(fake.staticData).toEqual({});
	});

	it('checkExists confirms a matching destination and recreates a changed one', async () => {
		const destination = {
			...fixture('webhook-destination-get'),
			url: WEBHOOK_URL,
			subscribed_events: ['status.updated'],
		};
		const same = fakeContext({
			params: { events: ['status.updated'] },
			respond: [destination],
			staticData: { destinationId: 'dest-1' },
		});
		await expect(hooks.checkExists.call(same.ctx)).resolves.toBe(true);
		expect(same.staticData.webhookSecret).toBe(destination.secret_shared_key);

		const changed = fakeContext({
			params: { events: ['status.updated', 'data.updated'] },
			respond: [destination, undefined],
			staticData: { destinationId: 'dest-1' },
		});
		await expect(hooks.checkExists.call(changed.ctx)).resolves.toBe(false);
		expect(changed.requests[1].method).toBe('DELETE');
		expect(changed.staticData.destinationId).toBeUndefined();

		const gone = fakeContext({
			params: { events: ['status.updated'] },
			respond: [httpError(404, {})],
			staticData: { destinationId: 'dest-1' },
		});
		await expect(hooks.checkExists.call(gone.ctx)).resolves.toBe(false);
		expect(new DiditTrigger().description.webhooks?.[0].httpMethod).toBe('POST');
	});

	it('checkExists is false when nothing was registered', async () => {
		const fake = fakeContext({ params: { events: ['status.updated'] } });
		await expect(hooks.checkExists.call(fake.ctx)).resolves.toBe(false);
		expect(fake.requests).toHaveLength(0);
	});
});

describe('Didit Trigger deliveries', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW * 1000);
	});
	afterEach(() => vi.useRealTimers());

	const trigger = new DiditTrigger();

	it('starts the workflow for a signed, selected event', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery(statusEvent),
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
		});
		const result = await trigger.webhook.call(fake.ctx);
		expect(result.workflowData?.[0][0].json).toEqual(statusEvent);
		expect(fake.requests).toHaveLength(0);
	});

	it('runs a replayed delivery (same event_id) only once', async () => {
		const staticData: IDataObject = { destinationId: 'dest-1', webhookSecret: SECRET };
		const first = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery(statusEvent),
			staticData,
		});
		expect((await trigger.webhook.call(first.ctx)).workflowData).toBeDefined();

		// Didit re-signs a retry with a fresh timestamp but keeps event_id.
		const replay = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery({ ...statusEvent, timestamp: NOW + 60 }, SECRET, NOW + 60),
			staticData,
		});
		vi.setSystemTime((NOW + 60) * 1000);
		const result = await trigger.webhook.call(replay.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(result.noWebhookResponse).toBe(true);
		expect(replay.ctx.response).toEqual({
			status: 200,
			body: { message: 'Duplicate event; already processed' },
		});
	});

	it('answers 401 and does not run for a bad signature', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery(statusEvent, 'forged-secret'),
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET, secretCheckedAt: NOW },
		});
		const result = await trigger.webhook.call(fake.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(fake.ctx.response.status).toBe(401);
		expect(fake.requests).toHaveLength(0);
	});

	it('picks up a secret rotated in the Business Console once, then verifies', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery(statusEvent, 'rotated-secret'),
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
			respond: [{ uuid: 'dest-1', secret_shared_key: 'rotated-secret' }],
		});
		const result = await trigger.webhook.call(fake.ctx);
		expect(fake.requests[0].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(fake.staticData.webhookSecret).toBe('rotated-secret');
		expect(result.workflowData).toBeDefined();
	});

	it('ignores signed events the trigger did not select', async () => {
		const fake = fakeContext({
			params: { events: ['transaction.status.updated'] },
			request: signedDelivery(statusEvent),
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
		});
		const result = await trigger.webhook.call(fake.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(fake.ctx.response.status).toBe(200);
	});

	it('delivers an ongoing monitoring data update and a transaction alert', async () => {
		const monitoring = {
			event_id: 'evt-2',
			webhook_type: 'data.updated',
			timestamp: NOW,
			session_id: 's',
			status: 'Approved',
			trigger: 'ongoing_monitoring',
		};
		const alert = {
			event_id: 'evt-3',
			webhook_type: 'transaction.status.updated',
			timestamp: NOW,
			transaction_id: 't',
			status: 'IN_REVIEW',
		};
		for (const event of [monitoring, alert]) {
			const fake = fakeContext({
				params: { events: ['data.updated', 'transaction.status.updated'] },
				request: signedDelivery(event),
				staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
			});
			const result = await trigger.webhook.call(fake.ctx);
			expect(result.workflowData?.[0][0].json).toEqual(event);
		}
	});
});
