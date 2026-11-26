import { EventLedger } from './signature';

/** A cached signing key is trusted for at most this long, even while signatures keep matching. */
export const KEY_TTL_SECONDS = 10 * 60;
/** At most one key lookup per registration in this interval, however many deliveries fail. */
export const MIN_REFRESH_INTERVAL_SECONDS = 60;

export class RefreshNotAllowedError extends Error {
	constructor() {
		super('Signing key lookup is rate-limited');
	}
}

/**
 * The key under which one trigger registration keeps its signing key and event records: the workflow,
 * the trigger node, the credential and the Didit destination. Two triggers never share them, even when
 * different credentials or API addresses return the same destination ID.
 */
export function registrationKey(parts: {
	workflowId?: string | number;
	nodeId?: string;
	credentialId?: string | null;
	destinationId: string;
}): string {
	return [parts.workflowId ?? '', parts.nodeId ?? '', parts.credentialId ?? '', parts.destinationId]
		.map((part) => encodeURIComponent(String(part)))
		.join('|');
}

interface KeyEntry {
	secret?: string;
	fetchedAt: number;
	attemptedAt: number;
	/** The last lookup failed (Didit unreachable, an error, no key): the cached key may be outdated. */
	lookupFailed?: boolean;
	inflight?: Promise<string>;
}

/**
 * Webhook signing keys, held only in this n8n process's memory (never in workflow data, which n8n
 * exports in plain text). Shared by every delivery, so the refresh cooldown and the in-flight guard
 * hold across executions, including rejected ones.
 */
export class SigningKeyCache {
	private readonly entries = new Map<string, KeyEntry>();

	constructor(
		private readonly ttlSeconds = KEY_TTL_SECONDS,
		private readonly minRefreshIntervalSeconds = MIN_REFRESH_INTERVAL_SECONDS,
	) {}

	/** The cached key, when it is younger than the TTL. */
	fresh(id: string, now: number): string | undefined {
		const entry = this.entries.get(id);
		if (!entry?.secret || now - entry.fetchedAt >= this.ttlSeconds) return undefined;
		return entry.secret;
	}

	/** Whether a lookup may run now (or is already running and can be joined). */
	mayRefresh(id: string, now: number): boolean {
		const entry = this.entries.get(id);
		return (
			!entry ||
			entry.inflight !== undefined ||
			now - entry.attemptedAt >= this.minRefreshIntervalSeconds
		);
	}

	/** Whether the most recent lookup for this registration failed. */
	lastLookupFailed(id: string): boolean {
		return this.entries.get(id)?.lookupFailed === true;
	}

	/** Runs one shared lookup; concurrent callers join it. Throws RefreshNotAllowedError in the cooldown. */
	async refresh(id: string, now: number, fetchKey: () => Promise<string>): Promise<string> {
		const entry = this.entries.get(id) ?? { fetchedAt: 0, attemptedAt: -Infinity };
		this.entries.set(id, entry);
		if (entry.inflight) return await entry.inflight;
		if (now - entry.attemptedAt < this.minRefreshIntervalSeconds)
			throw new RefreshNotAllowedError();
		entry.attemptedAt = now;
		entry.inflight = (async () => {
			let secret = '';
			try {
				secret = await fetchKey();
			} finally {
				// Didit unreachable, an error, or no key: remember it until a lookup succeeds.
				if (!secret) entry.lookupFailed = true;
			}
			if (!secret) throw new Error('Didit returned no signing key');
			this.set(id, secret, now);
			return secret;
		})();
		try {
			return await entry.inflight;
		} finally {
			entry.inflight = undefined;
		}
	}

	set(id: string, secret: string, now: number): void {
		const entry = this.entries.get(id) ?? { fetchedAt: now, attemptedAt: now };
		entry.secret = secret;
		entry.fetchedAt = now;
		entry.lookupFailed = false;
		this.entries.set(id, entry);
	}

	forget(id: string): void {
		this.entries.delete(id);
	}

	clear(): void {
		this.entries.clear();
	}
}

export const signingKeys = new SigningKeyCache();
export const eventLedger = new EventLedger();
