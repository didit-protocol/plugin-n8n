import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';

import {
	canonicalJson,
	compareCodePoints,
	EventLedger,
	parseLossless,
	verifyDiditSignature,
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

	// Produced independently with CPython 3.11:
	// json.dumps(shorten_floats(json.loads(raw)), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
	// and hmac.new(b"test-signing-key", canonical.encode(), hashlib.sha256).hexdigest().
	const tricky = String.raw`{"timestamp":1774970000,"__proto__":{"x":1},"10":"ten","2":"two","a":[1.0,0.5,1e-05,1.5e-07,123.456,1e21,-0.0],"\ufffd":"bmp","\ud83d\ude00":"astral","name":"Jos\u00e9 \u4e2d \"q\" \\ \n"}`;
	const pythonCanonical = JSON.parse(
		String.raw`"{\"10\":\"ten\",\"2\":\"two\",\"__proto__\":{\"x\":1},\"a\":[1,0.5,1e-05,1.5e-07,123.456,1000000000000000000000,0],\"name\":\"Jos\u00e9 \u4e2d \\\"q\\\" \\\\ \\n\",\"timestamp\":1774970000,\"\ufffd\":\"bmp\",\"\ud83d\ude00\":\"astral\"}"`,
	) as string;
	const pythonSignature = '0150fcb426095305a274ba2b441e908641d584e4e2298507324886372e1099cc';

	it('matches Python for __proto__, numeric keys, code point order and float formats', () => {
		const parsed = JSON.parse(tricky) as Record<string, unknown>;
		expect(Object.keys(parsed)).toContain('__proto__');
		expect(canonicalJson(parsed)).toBe(pythonCanonical);
		expect(hmac(SIGNING_KEY, canonicalJson(parsed))).toBe(pythonSignature);
	});

	it('accepts the Python-signed body and passes on every member it covers', () => {
		const parsed = JSON.parse(tricky) as Record<string, unknown>;
		const result = verifyDiditSignature({
			headers: { 'x-timestamp': String(NOW), 'x-signature-v2': pythonSignature },
			body: parsed,
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result.valid).toBe(true);
		if (result.valid) expect(Object.keys(result.payload)).toContain('__proto__');
	});

	it('orders keys by code point, not UTF-16 unit', () => {
		expect(['\u{1F600}', '\uFFFD', 'a'].sort(compareCodePoints)).toEqual([
			'a',
			'\uFFFD',
			'\u{1F600}',
		]);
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
		expect(result).toMatchObject({ valid: true, method: 'v2' });
	});

	it('accepts a valid raw X-Signature when V2 is absent', () => {
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature': hmac(SIGNING_KEY, rawBody) }),
			rawBody: Buffer.from(rawBody),
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toMatchObject({ valid: true, method: 'raw', payload: JSON.parse(rawBody) });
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
		expect(result).toMatchObject({ valid: true, method: 'v2-previous' });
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

	it('rejects an old signed body replayed with a fresh X-Timestamp', () => {
		// The body (and its signature) were captured at NOW; the attacker sends them an hour later with a
		// current, unsigned X-Timestamp.
		const later = NOW + 3600;
		const result = verifyDiditSignature({
			headers: { 'x-timestamp': String(later), 'x-signature-v2': hmac(SIGNING_KEY, canonical) },
			body: JSON.parse(rawBody),
			secret: SIGNING_KEY,
			now: later,
		});
		expect(result).toEqual({ valid: false, reason: 'timestamp-mismatch' });
	});

	it('rejects a signed body without a timestamp', () => {
		const rest = JSON.parse(rawBody) as Record<string, unknown>;
		delete rest.timestamp;
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature-v2': hmac(SIGNING_KEY, canonicalJson(rest)) }),
			body: rest,
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result).toEqual({ valid: false, reason: 'timestamp-mismatch' });
	});

	it('passes on the raw bytes it verified, not a different parsed body', () => {
		const result = verifyDiditSignature({
			headers: headers({ 'x-signature': hmac(SIGNING_KEY, rawBody) }),
			rawBody: Buffer.from(rawBody),
			body: { ...JSON.parse(rawBody), status: 'Declined', injected: true },
			secret: SIGNING_KEY,
			now: NOW,
		});
		expect(result.valid).toBe(true);
		if (result.valid) {
			expect(result.payload.status).toBe('Approved');
			expect(result.payload.injected).toBeUndefined();
		}
	});

	it('keeps whole numbers beyond 2^53 exact, and passes them on as their digits', () => {
		// Python signs the integer with every digit; JavaScript numbers would round it to ...992.
		const big =
			'{"event_id":"e","metadata":{"account_id":9007199254740993,"ids":[12345678901234567890]},' +
			`"status":"Approved","timestamp":${NOW},"webhook_type":"status.updated"}`;
		for (const signature of [
			{ 'x-signature-v2': hmac(SIGNING_KEY, big) },
			{ 'x-signature': hmac(SIGNING_KEY, big) },
		]) {
			const result = verifyDiditSignature({
				headers: headers(signature),
				rawBody: Buffer.from(big),
				body: JSON.parse(big),
				secret: SIGNING_KEY,
				now: NOW,
			});
			expect(result.valid).toBe(true);
			if (result.valid) {
				expect(result.payload.metadata).toEqual({
					account_id: '9007199254740993',
					ids: ['12345678901234567890'],
				});
				expect(result.payload.timestamp).toBe(NOW);
			}
		}
		expect(canonicalJson(parseLossless(big))).toBe(big);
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

describe('EventLedger', () => {
	it('records an event once it started, and frees it after the window', () => {
		const ledger = new EventLedger(100, 10);
		expect(ledger.claim('d#evt-1', NOW)).toBe('claimed');
		ledger.complete('d#evt-1', NOW);
		expect(ledger.claim('d#evt-1', NOW + 60)).toBe('duplicate');
		expect(ledger.claim('d#evt-1', NOW + 101)).toBe('claimed');
	});

	it('releases a claim whose handoff failed, and gives up a pending one after its timeout', () => {
		const ledger = new EventLedger(1000, 10, 120);
		expect(ledger.claim('d#evt-1', NOW)).toBe('claimed');
		expect(ledger.claim('d#evt-1', NOW + 1)).toBe('in-progress');
		ledger.release('d#evt-1');
		expect(ledger.claim('d#evt-1', NOW + 2)).toBe('claimed');
		expect(ledger.claim('d#evt-1', NOW + 123)).toBe('claimed');
		// Releasing never forgets an event that already started.
		ledger.complete('d#evt-1', NOW + 124);
		ledger.release('d#evt-1');
		expect(ledger.claim('d#evt-1', NOW + 125)).toBe('duplicate');
	});

	it('stays bounded, dropping the oldest records first', () => {
		const ledger = new EventLedger(1000, 10);
		for (let i = 0; i < 25; i++) {
			ledger.claim(`d#evt-${i}`, NOW + i);
			ledger.complete(`d#evt-${i}`, NOW + i);
		}
		expect(ledger.size).toBe(10);
		expect(ledger.claim('d#evt-24', NOW + 30)).toBe('duplicate');
		expect(ledger.claim('d#evt-0', NOW + 30)).toBe('claimed');
	});

	it('clears one registration only', () => {
		const ledger = new EventLedger();
		for (const key of ['a#1', 'b#1']) {
			ledger.claim(key, NOW);
			ledger.complete(key, NOW);
		}
		ledger.clear('a#');
		expect(ledger.claim('a#1', NOW)).toBe('claimed');
		expect(ledger.claim('b#1', NOW)).toBe('duplicate');
	});
});
