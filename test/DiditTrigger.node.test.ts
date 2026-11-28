import { createHmac } from 'crypto';
import type { IDataObject } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DiditTrigger } from '../nodes/DiditTrigger/DiditTrigger.node';
import { canonicalJson } from '../nodes/DiditTrigger/signature';
import { eventLedger, registrationKey, signingKeys } from '../nodes/DiditTrigger/state';
import { NODE, fakeContext, fixture, httpError } from './helpers';

const BASE = 'https://verification.didit.me';
const WEBHOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';
const OTHER_URL = 'https://n8n-production.example.com/webhook/abc/webhook';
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

const registered = () => ({ destinationId: 'dest-1', destinationUrl: WEBHOOK_URL });
/** Where the fake trigger (workflow wf-1, node node-1, credential cred-1) keeps its state. */
const keyOf = (destinationId = 'dest-1') =>
	registrationKey({ workflowId: 'wf-1', nodeId: 'node-1', credentialId: 'cred-1', destinationId });
const KEY = keyOf();

beforeEach(() => {
	signingKeys.clear();
	eventLedger.clear();
	vi.useFakeTimers();
	vi.setSystemTime(NOW * 1000);
});
afterEach(() => vi.useRealTimers());

describe('Didit Trigger webhook lifecycle', () => {
	const hooks = new DiditTrigger().webhookMethods.default;
	const destination = (extra: IDataObject = {}) => ({
		...fixture('webhook-destination-get'),
		url: WEBHOOK_URL,
		subscribed_events: ['status.updated'],
		...extra,
	});

	it('creates a destination on activation and keeps its key out of workflow data', async () => {
		const created = fixture('webhook-destination-create');
		const fake = fakeContext({
			params: { events: ['status.updated', 'data.updated'] },
			respond: [created],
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
		expect(fake.staticData).toEqual({ destinationId: created.uuid, destinationUrl: WEBHOOK_URL });
		expect(JSON.stringify(fake.staticData)).not.toContain(String(created.secret_shared_key));
		expect(signingKeys.fresh(keyOf(String(created.uuid)), NOW)).toBe(created.secret_shared_key);
	});

	it('refuses an address that is not HTTPS', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			webhookUrl: 'http://localhost:5678/webhook/x',
		});
		await expect(hooks.create.call(fake.ctx)).rejects.toThrow(/HTTPS/);
		expect(fake.requests).toHaveLength(0);
	});

	it('deletes its own destination on deactivation and clears what it stored', async () => {
		const fake = fakeContext({
			params: {},
			respond: [destination(), undefined],
			staticData: { ...registered(), webhookSecret: SECRET, seenEvents: { a: 1 } },
		});
		await expect(hooks.delete.call(fake.ctx)).resolves.toBe(true);
		expect(fake.requests.map((r) => r.method)).toEqual(['GET', 'DELETE']);
		expect(fake.requests[1].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(fake.staticData).toEqual({});
	});

	it('treats a destination already removed in Didit as deleted', async () => {
		for (const respond of [
			[httpError(404, { detail: 'Webhook destination not found.' })],
			[destination(), httpError(404, { detail: 'Webhook destination not found.' })],
		]) {
			const fake = fakeContext({ params: {}, respond, staticData: registered() });
			await expect(hooks.delete.call(fake.ctx)).resolves.toBe(true);
			expect(fake.staticData).toEqual({});
		}
	});

	it('reports a failed deletion and keeps the ID to retry', async () => {
		const fake = fakeContext({
			params: {},
			respond: [destination(), httpError(503, { detail: 'Service unavailable' })],
			staticData: registered(),
		});
		await expect(hooks.delete.call(fake.ctx)).rejects.toThrow();
		expect(fake.staticData).toEqual(registered());

		// The address check itself failing also keeps the ID, and deletes nothing.
		const lookup = fakeContext({
			params: {},
			respond: [httpError(503, {})],
			staticData: registered(),
		});
		await expect(hooks.delete.call(lookup.ctx)).rejects.toThrow();
		expect(lookup.requests.map((r) => r.method)).toEqual(['GET']);
		expect(lookup.staticData).toEqual(registered());
	});

	it('never deletes a destination registered for another address', async () => {
		const copied = fakeContext({
			params: {},
			staticData: { destinationId: 'dest-1', destinationUrl: OTHER_URL },
		});
		await expect(hooks.delete.call(copied.ctx)).resolves.toBe(true);
		expect(copied.requests).toHaveLength(0);
		expect(copied.staticData).toEqual({});

		// Registered by an earlier build that did not record the address: looked up, not deleted.
		const legacy = fakeContext({
			params: {},
			respond: [destination({ url: OTHER_URL })],
			staticData: { destinationId: 'dest-1', webhookSecret: SECRET },
		});
		await expect(hooks.delete.call(legacy.ctx)).resolves.toBe(true);
		expect(legacy.requests.map((r) => r.method)).toEqual(['GET']);
		expect(legacy.staticData).toEqual({});
	});

	it('checkExists confirms an enabled V3 destination and removes legacy secrets', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			respond: [destination()],
			staticData: {
				destinationId: 'dest-1',
				webhookSecret: SECRET,
				secretCheckedAt: NOW,
				seenEvents: {},
			},
		});
		await expect(hooks.checkExists.call(fake.ctx)).resolves.toBe(true);
		expect(fake.staticData).toEqual(registered());
		expect(signingKeys.fresh(KEY, NOW)).toBe(destination().secret_shared_key);
	});

	it.each([
		['other events', { subscribed_events: ['status.updated', 'data.updated'] }],
		['a disabled destination', { enabled: false }],
		['a V2 destination', { webhook_version: 'v2' }],
	])('checkExists corrects %s in place, keeping its history', async (_title, extra) => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			respond: [destination(extra), destination()],
			staticData: registered(),
		});
		await expect(hooks.checkExists.call(fake.ctx)).resolves.toBe(true);
		expect(fake.requests.map((r) => r.method)).toEqual(['GET', 'PATCH']);
		expect(fake.requests[1].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(fake.requests[1].body).toEqual({
			enabled: true,
			webhook_version: 'v3',
			subscribed_events: ['status.updated'],
		});
		expect(fake.staticData).toEqual(registered());
		expect(signingKeys.fresh(KEY, NOW)).toBe(destination().secret_shared_key);
	});

	it('checkExists reports a failed correction and keeps the destination', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			respond: [destination({ enabled: false }), httpError(503, {})],
			staticData: registered(),
		});
		await expect(hooks.checkExists.call(fake.ctx)).rejects.toThrow();
		expect(fake.requests.map((r) => r.method)).toEqual(['GET', 'PATCH']);
		expect(fake.staticData).toEqual(registered());
	});

	it('never deletes a destination moved to another instance, even with a matching local address', async () => {
		const fake = fakeContext({
			params: {},
			respond: [destination({ url: OTHER_URL })],
			staticData: registered(),
		});
		await expect(hooks.delete.call(fake.ctx)).resolves.toBe(true);
		expect(fake.requests.map((r) => r.method)).toEqual(['GET']);
		expect(fake.staticData).toEqual({});
	});

	it('checkExists leaves a destination for another address alone', async () => {
		const fromDidit = fakeContext({
			params: { events: ['status.updated'] },
			respond: [destination({ url: OTHER_URL })],
			staticData: { destinationId: 'dest-1' },
		});
		await expect(hooks.checkExists.call(fromDidit.ctx)).resolves.toBe(false);
		expect(fromDidit.requests.map((r) => r.method)).toEqual(['GET']);
		expect(fromDidit.staticData).toEqual({});

		const recorded = fakeContext({
			params: { events: ['status.updated'] },
			staticData: { destinationId: 'dest-1', destinationUrl: OTHER_URL },
		});
		await expect(hooks.checkExists.call(recorded.ctx)).resolves.toBe(false);
		expect(recorded.requests).toHaveLength(0);
	});

	it('checkExists is false when the destination is gone or was never registered', async () => {
		const gone = fakeContext({
			params: { events: ['status.updated'] },
			respond: [httpError(404, {})],
			staticData: registered(),
		});
		await expect(hooks.checkExists.call(gone.ctx)).resolves.toBe(false);
		expect(gone.staticData).toEqual({});

		const none = fakeContext({ params: { events: ['status.updated'] } });
		await expect(hooks.checkExists.call(none.ctx)).resolves.toBe(false);
		expect(none.requests).toHaveLength(0);
		expect(new DiditTrigger().description.webhooks?.[0].httpMethod).toBe('POST');
	});
});

describe('Didit Trigger deliveries', () => {
	const trigger = new DiditTrigger();
	const deliver = (
		request: ReturnType<typeof signedDelivery>,
		respond: unknown[] = [],
		events = ['status.updated'],
	) => fakeContext({ params: { events }, request, staticData: registered(), respond });

	it('looks the key up once, then starts the workflow from cache', async () => {
		const first = deliver(signedDelivery(statusEvent), [{ secret_shared_key: SECRET }]);
		const result = await trigger.webhook.call(first.ctx);
		expect(result.workflowData?.[0][0].json).toEqual(statusEvent);
		expect(first.requests[0].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(first.staticData).toEqual(registered());

		const second = deliver(signedDelivery({ ...statusEvent, event_id: 'evt-2' }));
		expect((await trigger.webhook.call(second.ctx)).workflowData).toBeDefined();
		expect(second.requests).toHaveLength(0);
	});

	it('runs a replayed delivery (same event_id) only once, across executions', async () => {
		signingKeys.set(KEY, SECRET, NOW);
		const first = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(first.ctx)).workflowData).toBeDefined();
		first.ctx.res.finish(200); // n8n started the execution and answered

		// Didit re-signs a retry with a fresh timestamp but keeps event_id.
		vi.setSystemTime((NOW + 60) * 1000);
		const replay = deliver(
			signedDelivery({ ...statusEvent, timestamp: NOW + 60 }, SECRET, NOW + 60),
		);
		const result = await trigger.webhook.call(replay.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(replay.ctx.response).toEqual({
			status: 200,
			body: { message: 'Duplicate event; already processed' },
		});
	});

	it('lets Didit retry an event n8n failed to start, and marks it processed only once it starts', async () => {
		signingKeys.set(KEY, SECRET, NOW);
		const failed = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(failed.ctx)).workflowData).toBeDefined();
		failed.ctx.res.finish(500); // n8n could not create the execution

		const dropped = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(dropped.ctx)).workflowData).toBeDefined();
		dropped.ctx.res.abort(); // the connection closed before n8n answered

		const retry = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(retry.ctx)).workflowData).toBeDefined();
		retry.ctx.res.finish(200);

		const again = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(again.ctx)).workflowData).toBeUndefined();
		expect(again.ctx.response.status).toBe(200);
	});

	it('asks Didit to retry a copy that arrives while the first is still being handed over', async () => {
		signingKeys.set(KEY, SECRET, NOW);
		const first = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(first.ctx)).workflowData).toBeDefined();

		const overlap = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(overlap.ctx)).workflowData).toBeUndefined();
		expect(overlap.ctx.response.status).toBe(503);

		// A handoff that never reported back is given up after two minutes.
		vi.setSystemTime((NOW + 121) * 1000);
		const later = deliver(
			signedDelivery({ ...statusEvent, timestamp: NOW + 121 }, SECRET, NOW + 121),
		);
		expect((await trigger.webhook.call(later.ctx)).workflowData).toBeDefined();
	});

	it('keeps signing keys and event records apart for triggers sharing a destination ID', async () => {
		const otherNode = { ...NODE, credentials: { diditApi: { id: 'cred-2', name: 'Other' } } };
		signingKeys.set(KEY, SECRET, NOW);
		signingKeys.set(
			registrationKey({
				workflowId: 'wf-1',
				nodeId: 'node-1',
				credentialId: 'cred-2',
				destinationId: 'dest-1',
			}),
			'other-secret',
			NOW,
		);
		const other = (body: IDataObject, secret: string) =>
			fakeContext({
				params: { events: ['status.updated'] },
				request: signedDelivery(body, secret),
				staticData: registered(),
				node: otherNode,
			});

		// This trigger's key does not authenticate deliveries for the other registration.
		const forged = other(statusEvent, SECRET);
		expect((await trigger.webhook.call(forged.ctx)).workflowData).toBeUndefined();
		expect(forged.ctx.response.status).toBe(401);

		// The same event_id processed by one trigger does not suppress it in the other.
		const mine = deliver(signedDelivery(statusEvent));
		expect((await trigger.webhook.call(mine.ctx)).workflowData).toBeDefined();
		mine.ctx.res.finish(200);
		const theirs = other(statusEvent, 'other-secret');
		expect((await trigger.webhook.call(theirs.ctx)).workflowData).toBeDefined();
	});

	it('starts the workflow once for two overlapping deliveries of one event', async () => {
		let release: (value: unknown) => void = () => {};
		const lookup = new Promise((resolve) => (release = resolve));
		const a = deliver(signedDelivery(statusEvent), [lookup]);
		const b = deliver(signedDelivery(statusEvent), [lookup]);
		const pending = Promise.all([trigger.webhook.call(a.ctx), trigger.webhook.call(b.ctx)]);
		release({ secret_shared_key: SECRET });
		const results = await pending;
		expect(results.filter((r) => r.workflowData)).toHaveLength(1);
		expect(a.requests.length + b.requests.length).toBe(1);
	});

	it('rejects an old signed body replayed with a fresh X-Timestamp', async () => {
		signingKeys.set(KEY, SECRET, NOW);
		const old = signedDelivery({ ...statusEvent, timestamp: NOW - 3600 }, SECRET, NOW - 3600);
		const fake = deliver({ ...old, headers: { ...old.headers, 'x-timestamp': String(NOW) } });
		const result = await trigger.webhook.call(fake.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(fake.ctx.response).toEqual({
			status: 401,
			body: { message: 'Signature check failed: timestamp-mismatch' },
		});
	});

	it('answers 401 to bad signatures and looks the key up at most once a minute', async () => {
		signingKeys.set(KEY, SECRET, NOW - 120);
		const first = deliver(signedDelivery(statusEvent, 'forged-secret'), [
			{ secret_shared_key: SECRET },
		]);
		expect((await trigger.webhook.call(first.ctx)).workflowData).toBeUndefined();
		expect(first.ctx.response.status).toBe(401);
		expect(first.requests).toHaveLength(1);

		// A separate execution, with its own workflow data: the cooldown still holds.
		const second = deliver(signedDelivery({ ...statusEvent, event_id: 'x' }, 'forged-secret'), [
			{ secret_shared_key: SECRET },
		]);
		expect((await trigger.webhook.call(second.ctx)).workflowData).toBeUndefined();
		expect(second.ctx.response.status).toBe(401);
		expect(second.requests).toHaveLength(0);
	});

	it('picks up a key rotated in the Business Console, then verifies', async () => {
		signingKeys.set(KEY, SECRET, NOW - 120);
		const fake = deliver(signedDelivery(statusEvent, 'rotated-secret'), [
			{ uuid: 'dest-1', secret_shared_key: 'rotated-secret' },
		]);
		const result = await trigger.webhook.call(fake.ctx);
		expect(fake.requests[0].url).toBe(`${BASE}/v3/webhook/destinations/dest-1/`);
		expect(result.workflowData).toBeDefined();
		expect(signingKeys.fresh(KEY, NOW)).toBe('rotated-secret');
	});

	it('stops trusting a cached key after its lifetime, even while it keeps matching', async () => {
		signingKeys.set(KEY, 'withdrawn-secret', NOW - 601);
		const fake = deliver(signedDelivery(statusEvent, 'withdrawn-secret'), [
			{ secret_shared_key: 'current-secret' },
		]);
		const result = await trigger.webhook.call(fake.ctx);
		expect(fake.requests).toHaveLength(1);
		expect(result.workflowData).toBeUndefined();
		expect(fake.ctx.response.status).toBe(401);
	});

	it('answers 503 (retried by Didit) when the key cannot be looked up', async () => {
		const cold = deliver(signedDelivery(statusEvent), [httpError(503, {})]);
		expect((await trigger.webhook.call(cold.ctx)).workflowData).toBeUndefined();
		expect(cold.ctx.response.status).toBe(503);

		// Within the cooldown no new lookup runs, and the delivery is still asked to retry.
		const again = deliver(signedDelivery(statusEvent), [{ secret_shared_key: SECRET }]);
		expect((await trigger.webhook.call(again.ctx)).workflowData).toBeUndefined();
		expect(again.ctx.response.status).toBe(503);
		expect(again.requests).toHaveLength(0);

		// A stale cached key whose refresh fails: 503 as well, not 401.
		signingKeys.clear();
		signingKeys.set(KEY, SECRET, NOW - 120);
		const rotated = deliver(signedDelivery(statusEvent, 'rotated-secret'), [
			Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
		]);
		expect((await trigger.webhook.call(rotated.ctx)).workflowData).toBeUndefined();
		expect(rotated.ctx.response.status).toBe(503);

		// The next mismatching delivery inside the cooldown still sees that cached key: since the last
		// lookup failed, it is asked to retry (503), never refused for good (401).
		const next = deliver(signedDelivery({ ...statusEvent, event_id: 'evt-9' }, 'rotated-secret'));
		expect((await trigger.webhook.call(next.ctx)).workflowData).toBeUndefined();
		expect(next.ctx.response.status).toBe(503);
		expect(next.requests).toHaveLength(0);

		// After the cooldown a successful lookup that still finds a bad signature answers 401.
		vi.setSystemTime((NOW + 61) * 1000);
		const forged = deliver(
			signedDelivery({ ...statusEvent, timestamp: NOW + 61 }, 'forged-secret', NOW + 61),
			[{ secret_shared_key: 'rotated-secret' }],
		);
		expect((await trigger.webhook.call(forged.ctx)).workflowData).toBeUndefined();
		expect(forged.ctx.response.status).toBe(401);
	});

	it('answers 503 when the trigger has no destination yet', async () => {
		const fake = fakeContext({
			params: { events: ['status.updated'] },
			request: signedDelivery(statusEvent),
		});
		expect((await trigger.webhook.call(fake.ctx)).workflowData).toBeUndefined();
		expect(fake.ctx.response.status).toBe(503);
		expect(fake.requests).toHaveLength(0);
	});

	it('ignores signed events the trigger did not select', async () => {
		signingKeys.set(KEY, SECRET, NOW);
		const fake = deliver(signedDelivery(statusEvent), [], ['transaction.status.updated']);
		const result = await trigger.webhook.call(fake.ctx);
		expect(result.workflowData).toBeUndefined();
		expect(fake.ctx.response.status).toBe(200);
	});

	it('delivers an ongoing monitoring data update and a transaction alert', async () => {
		signingKeys.set(KEY, SECRET, NOW);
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
			const fake = deliver(
				signedDelivery(event),
				[],
				['data.updated', 'transaction.status.updated'],
			);
			const result = await trigger.webhook.call(fake.ctx);
			expect(result.workflowData?.[0][0].json).toEqual(event);
		}
	});
});
