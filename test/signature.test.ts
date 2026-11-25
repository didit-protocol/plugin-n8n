import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';

import {
	canonicalJson,
	DEDUPE_MAX_EVENTS,
	DEDUPE_WINDOW_SECONDS,
	isDuplicateEvent,
	verifyDiditSignature,
	type SeenEvents,
} from '../nodes/DiditTrigger/signature';

const SIGNING_KEY = 'test-signing-key';
const NOW = 1774970000;

// Body as Didit sends it: Python json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=True).
const body = {
	event_id: '9c0c8b8a-1111-4222-9333-444444444444',
	webhook_type: 'status.updated',
	timestamp: NOW,
	session_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
	status: 'Approved',
	vendor_data: 'user_42',
	decision: {
		id_verifications: [{ full_name: 'José Müller', age: 34, score: 97.5 }],
		amount: 100.0,
	},
	metadata: { tier: 'premium' },
};
const rawBody =
	'{"decision":{"amount":100,"id_verifications":[{"age":34,"full_name":"Jos\\u00e9 M\\u00fcller","score":97.5}]},' +
	'"event_id":"9c0c8b8a-1111-4222-9333-444444444444","metadata":{"tier":"premium"},' +
	'"session_id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","status":"Approved","timestamp":1774970000,' +
	'"vendor_data":"user_42","webhook_type":"status.updated"}';
// The V2 canonical form Didit signs: same, but with Unicode unescaped.
const canonical = rawBody.replace('Jos\\u00e9 M\\u00fcller', 'José Müller');

const hmac = (secret: string, data: string) =>
	createHmac('sha256', secret).update(data).digest('hex');

describe('canonical JSON', () => {
	it('matches Didit’s V2 form: sorted keys, compact, Unicode unescaped, whole floats as integers', () => {
		expect(canonicalJson(JSON.parse(rawBody))).toBe(canonical);
		expect(canonicalJson(body)).toBe(canonical);
	});
});

describe('verifyDiditSignature', () => {
	const headers = (extra: Record<string, string>) => ({ 'x-timestamp': String(NOW), ...extra });

	it('accepts a valid X-Signature-V2', () => {
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature-v2': hmac(SIGNING_KEY, canonical) }),
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toEqual({ valid: true, method: 'v2' });
	});

	it('accepts a valid raw X-Signature when V2 is absent', () => {
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature': hmac(SIGNING_KEY, rawBody) }),
			rawBody: Buffer.from(rawBody),
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toEqual({ valid: true, method: 'raw' });
	});

	it('accepts the -Previous header during a secret rotation', () => {
		const result = verifyDiditSignature({
			headers: headers({
				'x-signature-v2': hmac('the-new-secret', canonical),
				'x-signature-v2-previous': hmac(SIGNING_KEY, canonical),
			}),
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toEqual({ valid: true, method: 'v2-previous' });
	});

	it('rejects a tampered body', () => {
		const tampered = { ...JSON.parse(rawBody), status: 'Declined' };
		const result = verifyDiditSignature({
			headers: headers({
				'x-signature-v2': hmac(SIGNING_KEY, canonical),
				'x-signature': hmac(SIGNING_KEY, rawBody),
			}),
			rawBody: Buffer.from(JSON.stringify(tampered)),
			body: tampered,
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toEqual({ valid: false, reason: 'mismatch' });
	});

	it('rejects the wrong secret', () => {
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature-v2': hmac('another-secret', canonical) }),
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result.valid).toBe(false);
	});

	it('rejects a delivery older than 5 minutes and accepts one inside the window', () => {
		const signed = { 'x-signature-v2': hmac(SIGNING_KEY, canonical) };
		expect(
			verifyDiditSignature({
				headers: headers(signed),
				body: JSON.parse(rawBody),
				secret: SIGNING_KEY,
				now: NOW + 301,
			}),
		).toEqual({ valid: false, reason: 'stale-timestamp' });
		expect(
			verifyDiditSignature({
				headers: headers(signed),
				body: JSON.parse(rawBody),
				secret: SIGNING_KEY,
				now: NOW + 300,
			}).valid,
		).toBe(true);
	});

	it('rejects missing headers and never accepts the deprecated X-Signature-Simple', () => {
		const parsed = JSON.parse(rawBody);
		expect(
			verifyDiditSignature({ headers: {}, body: parsed, secret: SIGNING_KEY, now: NOW }),
		).toEqual({
			valid: false,
			reason: 'missing-timestamp',
		});
		const simple = hmac(SIGNING_KEY, `${NOW}:${body.session_id}:Approved:status.updated`);
		expect(
			verifyDiditSignature({
				headers: headers({ 'x-signature-simple': simple }),
				body: parsed,
				secret: SIGNING_KEY,
				now: NOW,
			}),
		).toEqual({ valid: false, reason: 'missing-signature' });
		expect(
			verifyDiditSignature({
				headers: headers({ 'x-signature-v2': hmac(SIGNING_KEY, canonical) }),
				body: parsed,
				secret: '',
				now: NOW,
			}),
		).toEqual({ valid: false, reason: 'missing-secret' });
	});
});

describe('isDuplicateEvent', () => {
	it('flags a replayed event_id and forgets it after the window', () => {
		const seen: SeenEvents = {};
		expect(isDuplicateEvent(seen, 'evt-1', NOW)).toBe(false);
		expect(isDuplicateEvent(seen, 'evt-1', NOW + 60)).toBe(true);
		expect(isDuplicateEvent(seen, 'evt-1', NOW + DEDUPE_WINDOW_SECONDS + 1)).toBe(false);
	});

	it('stays bounded', () => {
		const seen: SeenEvents = {};
		for (let i = 0; i < DEDUPE_MAX_EVENTS + 50; i++) isDuplicateEvent(seen, `evt-${i}`, NOW + i);
		expect(Object.keys(seen)).toHaveLength(DEDUPE_MAX_EVENTS);
		expect(seen['evt-0']).toBeUndefined();
	});
});
