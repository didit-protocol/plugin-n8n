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
 * A whole number too large for a JavaScript number (beyond 2^53), kept as the digits Didit sent. It is
 * signed with those digits and passed on to the workflow as a string, so an identifier is never rounded.
 */
export class JsonInteger {
	constructor(readonly digits: string) {}
}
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
	if (value instanceof JsonInteger) {
		out.push(value.digits);
	} else if (value === null || value === undefined) {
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

type Reviver = (key: string, value: unknown, context?: { source?: string }) => unknown;

/** Keeps whole numbers beyond 2^53 exact, using the JSON source text JSON.parse gives the reviver. */
const keepLargeIntegers: Reviver = (_key, value, context) => {
	if (typeof value !== 'number' || Number.isSafeInteger(value)) return value;
	const source = context?.source;
	if (source !== undefined && /^-?\d+$/.test(source)) return new JsonInteger(source);
	if (source === undefined && Number.isInteger(value)) {
		// A runtime without JSON.parse source text cannot keep the digits: refuse rather than round.
		throw new Error('Unsupported number precision in webhook body');
	}
	return value;
};

/** Parses the received bytes, keeping large whole numbers exact. Undefined when they are not an object. */
export function parseLossless(rawBody: Buffer | string): Record<string, unknown> | undefined {
	try {
		const parsed: unknown = JSON.parse(rawBody.toString(), keepLargeIntegers as never);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** The data the workflow receives: large whole numbers as their exact digits, in a string. */
export function toWorkflowData(value: unknown): unknown {
	if (value instanceof JsonInteger) return value.digits;
	if (Array.isArray(value)) return value.map(toWorkflowData);
	if (isRecord(value)) {
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(value)) {
			Object.defineProperty(out, key, {
				value: toWorkflowData(value[key]),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return out;
	}
	return value;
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

	// Read from the received bytes when the host kept them, so large whole numbers keep every digit.
	const hasRaw = rawBody !== undefined && rawBody.length > 0;
	const received = hasRaw ? parseLossless(rawBody) : undefined;
	const signed = received ?? (isRecord(body) ? body : undefined);

	let match:
		| { method: 'v2' | 'v2-previous' | 'raw' | 'raw-previous'; payload: Record<string, unknown> }
		| undefined;
	if ((v2 || v2Previous) && signed) {
		let canonical: string | undefined;
		try {
			canonical = canonicalJson(signed);
		} catch {
			canonical = undefined;
		}
		if (canonical !== undefined) {
			const expected = hmacHex(secret, canonical);
			if (v2 && safeEqualHex(expected, v2)) match = { method: 'v2', payload: signed };
			else if (v2Previous && safeEqualHex(expected, v2Previous))
				match = { method: 'v2-previous', payload: signed };
		}
	}
	if (!match && (raw || rawPrevious) && hasRaw) {
		const expected = hmacHex(secret, rawBody);
		const method =
			raw && safeEqualHex(expected, raw)
				? 'raw'
				: rawPrevious && safeEqualHex(expected, rawPrevious)
					? 'raw-previous'
					: undefined;
		// The raw signature covers the bytes: pass on what those bytes say, not another parser's copy.
		if (method && received) match = { method, payload: received };
	}
	if (!match) return { valid: false, reason: 'mismatch' };

	const signedTimestamp = match.payload.timestamp;
	if (typeof signedTimestamp !== 'number' || signedTimestamp !== Number(timestamp))
		return { valid: false, reason: 'timestamp-mismatch' };
	return {
		valid: true,
		method: match.method,
		payload: toWorkflowData(match.payload) as Record<string, unknown>,
	};
}

export const DEDUPE_WINDOW_SECONDS = 24 * 60 * 60;
/** Shared by every Didit Trigger in one n8n process: beyond it the oldest records are dropped. */
export const DEDUPE_MAX_EVENTS = 10000;
/** A claim whose handoff to n8n never reported back is given up after this long. */
export const PENDING_CLAIM_SECONDS = 120;

/**
 * - claimed: this delivery may start the workflow; report back with complete() or release().
 * - duplicate: the event already started the workflow here.
 * - in-progress: another delivery of the event is being handed to n8n right now.
 */
export type ClaimResult = 'claimed' | 'duplicate' | 'in-progress';

interface Claim {
	at: number;
	done: boolean;
}

/**
 * Recently seen event IDs, kept in this n8n process's memory. A claim is a synchronous check-and-set,
 * so two overlapping deliveries of one event cannot both start the workflow here. An event counts as
 * processed only once n8n has started its execution (complete()); a failed handoff releases the claim
 * so Didit's retry runs. Workflow static data cannot do this: n8n saves it only after a successful
 * execution.
 */
export class EventLedger {
	private readonly claims = new Map<string, Claim>();

	constructor(
		private readonly windowSeconds = DEDUPE_WINDOW_SECONDS,
		private readonly maxEvents = DEDUPE_MAX_EVENTS,
		private readonly pendingSeconds = PENDING_CLAIM_SECONDS,
	) {}

	claim(key: string, now: number): ClaimResult {
		const existing = this.claims.get(key);
		if (existing?.done && now - existing.at <= this.windowSeconds) return 'duplicate';
		if (existing && !existing.done && now - existing.at <= this.pendingSeconds)
			return 'in-progress';
		this.record(key, { at: now, done: false }, now);
		return 'claimed';
	}

	/** n8n started the execution: later deliveries of the event are duplicates. */
	complete(key: string, now: number): void {
		const existing = this.claims.get(key);
		if (existing && !existing.done) this.record(key, { at: now, done: true }, now);
	}

	/** The handoff failed: forget the claim so a retry can start the workflow. */
	release(key: string): void {
		if (this.claims.get(key)?.done === false) this.claims.delete(key);
	}

	private record(key: string, claim: Claim, now: number): void {
		this.claims.delete(key);
		this.claims.set(key, claim);
		// Map keeps insertion order, so the oldest records come first.
		for (const [id, { at }] of this.claims) {
			if (this.claims.size <= this.maxEvents && now - at <= this.windowSeconds) break;
			this.claims.delete(id);
		}
	}

	clear(prefix?: string): void {
		if (prefix === undefined) return this.claims.clear();
		for (const id of [...this.claims.keys()]) if (id.startsWith(prefix)) this.claims.delete(id);
	}

	get size(): number {
		return this.claims.size;
	}
}
