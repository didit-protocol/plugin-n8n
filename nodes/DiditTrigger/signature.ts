import { createHmac, timingSafeEqual } from 'crypto';

/** Didit rejects nothing older than this; neither do we (docs: abs(now - X-Timestamp) <= 300). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

type Headers = Record<string, string | string[] | undefined>;

export interface VerifyInput {
	headers: Headers;
	/** The exact bytes received, when the host kept them. */
	rawBody?: Buffer | string;
	/** The parsed JSON body. */
	body: unknown;
	secret: string;
	/** Unix seconds; defaults to now. */
	now?: number;
	toleranceSeconds?: number;
}

export type VerifyResult =
	| { valid: true; method: 'v2' | 'v2-previous' | 'raw' | 'raw-previous' }
	| {
			valid: false;
			reason:
				| 'missing-secret'
				| 'missing-timestamp'
				| 'stale-timestamp'
				| 'missing-signature'
				| 'mismatch';
	  };

/** Whole-valued floats are serialised by Didit as integers (100.0 -> 100). JSON.parse already does this in JS. */
function shortenFloats(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(shortenFloats);
	if (value !== null && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, shortenFloats(item)]),
		);
	}
	if (typeof value === 'number' && Number.isFinite(value) && value % 1 === 0)
		return Math.trunc(value);
	return value;
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value !== null && typeof value === 'object') {
		const sorted: Record<string, unknown> = {};
		for (const key of Object.keys(value).sort())
			sorted[key] = sortKeys((value as Record<string, unknown>)[key]);
		return sorted;
	}
	return value;
}

/** Didit's X-Signature-V2 canonical form: recursively sorted keys, compact separators, Unicode unescaped. */
export function canonicalJson(body: unknown): string {
	return JSON.stringify(sortKeys(shortenFloats(body)));
}

export function hmacHex(secret: string, payload: string | Buffer): string {
	return createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqualHex(expected: string, received: string): boolean {
	const a = Buffer.from(expected, 'utf8');
	const b = Buffer.from(received.trim().toLowerCase(), 'utf8');
	return a.length === b.length && timingSafeEqual(a, b);
}

function header(headers: Headers, name: string): string | undefined {
	const value = headers[name] ?? headers[name.toLowerCase()];
	if (Array.isArray(value)) return value[0];
	return value === undefined || value === '' ? undefined : String(value);
}

/**
 * Verifies a Didit webhook delivery. Tries X-Signature-V2 (canonical JSON) first, then X-Signature over
 * the raw bytes, each with its -Previous header (sent for 24 hours after a secret rotation).
 * The deprecated X-Signature-Simple is never accepted: it does not cover the payload.
 */
export function verifyDiditSignature(input: VerifyInput): VerifyResult {
	const { headers, rawBody, body, secret } = input;
	if (!secret) return { valid: false, reason: 'missing-secret' };

	const timestamp = header(headers, 'x-timestamp');
	if (!timestamp || !/^\d+$/.test(timestamp)) return { valid: false, reason: 'missing-timestamp' };
	const now = input.now ?? Math.floor(Date.now() / 1000);
	const tolerance = input.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
	if (Math.abs(now - Number(timestamp)) > tolerance)
		return { valid: false, reason: 'stale-timestamp' };

	const v2 = header(headers, 'x-signature-v2');
	const v2Previous = header(headers, 'x-signature-v2-previous');
	const raw = header(headers, 'x-signature');
	const rawPrevious = header(headers, 'x-signature-previous');
	if (!v2 && !v2Previous && !raw && !rawPrevious)
		return { valid: false, reason: 'missing-signature' };

	if ((v2 || v2Previous) && body !== undefined && body !== null && typeof body === 'object') {
		const expected = hmacHex(secret, canonicalJson(body));
		if (v2 && safeEqualHex(expected, v2)) return { valid: true, method: 'v2' };
		if (v2Previous && safeEqualHex(expected, v2Previous))
			return { valid: true, method: 'v2-previous' };
	}
	if ((raw || rawPrevious) && rawBody !== undefined && rawBody.length > 0) {
		const expected = hmacHex(secret, rawBody);
		if (raw && safeEqualHex(expected, raw)) return { valid: true, method: 'raw' };
		if (rawPrevious && safeEqualHex(expected, rawPrevious))
			return { valid: true, method: 'raw-previous' };
	}
	return { valid: false, reason: 'mismatch' };
}

/** Bounded memory of recently seen event IDs, so a retried or resent delivery runs the workflow once. */
export interface SeenEvents {
	[eventId: string]: number;
}

export const DEDUPE_WINDOW_SECONDS = 24 * 60 * 60;
export const DEDUPE_MAX_EVENTS = 1000;

/** Returns true when the event was already seen; otherwise records it. Mutates `seen`. */
export function isDuplicateEvent(
	seen: SeenEvents,
	eventId: string | undefined,
	now: number,
): boolean {
	for (const [id, at] of Object.entries(seen)) {
		if (now - at > DEDUPE_WINDOW_SECONDS) delete seen[id];
	}
	if (!eventId) return false;
	if (seen[eventId] !== undefined) return true;
	seen[eventId] = now;
	const ids = Object.keys(seen);
	if (ids.length > DEDUPE_MAX_EVENTS) {
		ids
			.sort((a, b) => seen[a] - seen[b])
			.slice(0, ids.length - DEDUPE_MAX_EVENTS)
			.forEach((id) => delete seen[id]);
	}
	return false;
}
