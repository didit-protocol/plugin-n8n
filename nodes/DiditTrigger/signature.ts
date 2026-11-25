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
	| {
			valid: true;
			method: 'v2' | 'v2-previous' | 'raw' | 'raw-previous';
			/** The payload the matching signature covers: pass on only this. */
			payload: Record<string, unknown>;
	  }
	| {
			valid: false;
			reason:
				| 'missing-secret'
				| 'missing-timestamp'
				| 'stale-timestamp'
				| 'missing-signature'
				| 'mismatch'
				| 'timestamp-mismatch';
	  };

/**
 * Orders strings by Unicode code point, as Python's `sort_keys=True` does. JavaScript's default sort
 * compares UTF-16 code units, which puts characters above U+FFFF before U+E000..U+FFFF.
 */
export function compareCodePoints(a: string, b: string): number {
	const length = Math.min(a.length, b.length);
	for (let i = 0; i < length; i++) {
		let x = a.charCodeAt(i);
		let y = b.charCodeAt(i);
		if (x === y) continue;
		if (x >= 0xd800) x += x <= 0xdfff ? 0x2000 : -0x800;
		if (y >= 0xd800) y += y <= 0xdfff ? 0x2000 : -0x800;
		return x - y;
	}
	return a.length - b.length;
}

/**
 * Writes a number as Python's json.dumps does after Didit's float normalisation: whole values as integers
 * (every digit, never an exponent), others in Python's shortest repr (exponent below 1e-4, two-digit
 * minimum exponent, as in 1e-05).
 */
function pythonNumber(value: number): string {
	if (!Number.isFinite(value)) throw new Error('Non-finite number in webhook body');
	if (Number.isInteger(value)) return BigInt(value).toString();
	const [mantissa, exponentText] = value.toExponential().split('e');
	const exponent = Number(exponentText);
	if (exponent >= -4) return String(value);
	const digits = String(Math.abs(exponent)).padStart(2, '0');
	return `${mantissa}e-${digits}`;
}

function writeCanonical(value: unknown, out: string[]): void {
	if (value === null || value === undefined) {
		out.push('null');
	} else if (typeof value === 'string') {
		out.push(JSON.stringify(value));
	} else if (typeof value === 'number') {
		out.push(pythonNumber(value));
	} else if (typeof value === 'boolean') {
		out.push(value ? 'true' : 'false');
	} else if (Array.isArray(value)) {
		out.push('[');
		value.forEach((item, index) => {
			if (index) out.push(',');
			writeCanonical(item, out);
		});
		out.push(']');
	} else if (typeof value === 'object') {
		// Own keys straight from the parsed object: a member named "__proto__" or "123" keeps its name
		// and its place in code point order, instead of going through a new object literal.
		const record = value as Record<string, unknown>;
		const keys = Object.keys(record).sort(compareCodePoints);
		out.push('{');
		keys.forEach((key, index) => {
			if (index) out.push(',');
			out.push(JSON.stringify(key), ':');
			writeCanonical(record[key], out);
		});
		out.push('}');
	} else {
		throw new Error(`Unsupported value in webhook body: ${typeof value}`);
	}
}

/**
 * Didit's X-Signature-V2 canonical form: Python `json.dumps(shorten_floats(body), sort_keys=True,
 * separators=(",", ":"), ensure_ascii=False)`.
 */
export function canonicalJson(body: unknown): string {
	const out: string[] = [];
	writeCanonical(body, out);
	return out.join('');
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

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseRaw(rawBody: Buffer | string): Record<string, unknown> | undefined {
	try {
		const parsed: unknown = JSON.parse(rawBody.toString());
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Verifies a Didit webhook delivery. Tries X-Signature-V2 (canonical JSON) first, then X-Signature over
 * the raw bytes, each with its -Previous header (sent for 24 hours after a secret rotation).
 * The deprecated X-Signature-Simple is never accepted: it does not cover the payload.
 *
 * X-Timestamp itself is not signed. Didit puts the same value in the signed body as `timestamp` and
 * refreshes it on every retry, so a delivery is accepted only when the signed `timestamp` equals the
 * header and both are inside the tolerance window: an old signed body cannot be replayed with a new header.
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

	let match:
		| { method: 'v2' | 'v2-previous' | 'raw' | 'raw-previous'; payload: Record<string, unknown> }
		| undefined;
	if ((v2 || v2Previous) && isRecord(body)) {
		let canonical: string | undefined;
		try {
			canonical = canonicalJson(body);
		} catch {
			canonical = undefined;
		}
		if (canonical !== undefined) {
			const expected = hmacHex(secret, canonical);
			if (v2 && safeEqualHex(expected, v2)) match = { method: 'v2', payload: body };
			else if (v2Previous && safeEqualHex(expected, v2Previous))
				match = { method: 'v2-previous', payload: body };
		}
	}
	if (!match && (raw || rawPrevious) && rawBody !== undefined && rawBody.length > 0) {
		const expected = hmacHex(secret, rawBody);
		const method =
			raw && safeEqualHex(expected, raw)
				? 'raw'
				: rawPrevious && safeEqualHex(expected, rawPrevious)
					? 'raw-previous'
					: undefined;
		// The raw signature covers the bytes: pass on what those bytes say, not another parser's copy.
		const payload = method ? parseRaw(rawBody) : undefined;
		if (method && payload) match = { method, payload };
	}
	if (!match) return { valid: false, reason: 'mismatch' };

	const signedTimestamp = match.payload.timestamp;
	if (typeof signedTimestamp !== 'number' || signedTimestamp !== Number(timestamp))
		return { valid: false, reason: 'timestamp-mismatch' };
	return { valid: true, ...match };
}

export const DEDUPE_WINDOW_SECONDS = 24 * 60 * 60;
export const DEDUPE_MAX_EVENTS = 10000;

/**
 * Recently claimed event IDs, kept in this n8n process's memory. A claim is a synchronous
 * check-and-set, so two overlapping deliveries of one event cannot both start the workflow here.
 * Workflow static data cannot do this: n8n saves it only after a successful execution.
 */
export class EventLedger {
	private readonly claimed = new Map<string, number>();

	constructor(
		private readonly windowSeconds = DEDUPE_WINDOW_SECONDS,
		private readonly maxEvents = DEDUPE_MAX_EVENTS,
	) {}

	/** Returns true when this call claimed the event, false when it was already claimed. */
	claim(key: string, now: number): boolean {
		const at = this.claimed.get(key);
		if (at !== undefined && now - at <= this.windowSeconds) return false;
		this.claimed.delete(key);
		this.claimed.set(key, now);
		// Map keeps insertion order, so the oldest claims come first.
		for (const [id, claimedAt] of this.claimed) {
			if (this.claimed.size <= this.maxEvents && now - claimedAt <= this.windowSeconds) break;
			this.claimed.delete(id);
		}
		return true;
	}

	clear(prefix?: string): void {
		if (prefix === undefined) return this.claimed.clear();
		for (const id of [...this.claimed.keys()]) if (id.startsWith(prefix)) this.claimed.delete(id);
	}

	get size(): number {
		return this.claimed.size;
	}
}
