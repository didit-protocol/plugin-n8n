import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { diditApiRequest } from '../Didit/GenericFunctions';
import { verifyDiditSignature } from './signature';
import { eventLedger, registrationKey, signingKeys } from './state';

/**
 * What the workflow keeps: the destination and the address it was registered for. Never the signing
 * key: workflow data is exported in plain text, so the key stays in n8n's memory (see state.ts).
 */
interface TriggerStaticData extends IDataObject {
	destinationId?: string;
	destinationUrl?: string;
}

/** Fields that earlier builds kept in workflow data. Removed whenever the trigger runs a hook. */
const LEGACY_FIELDS = ['webhookSecret', 'secretCheckedAt', 'seenEvents'];

function staticDataOf(context: IHookFunctions | IWebhookFunctions): TriggerStaticData {
	const staticData = context.getWorkflowStaticData('node') as TriggerStaticData;
	for (const field of LEGACY_FIELDS) delete staticData[field];
	return staticData;
}

function destinationPath(id: string): string {
	return `/v3/webhook/destinations/${encodeURIComponent(id)}/`;
}

function isNotFound(error: unknown): boolean {
	const e = error as JsonObject;
	return String(e?.httpCode ?? '') === '404';
}

/**
 * Where this trigger keeps its signing key and event records in n8n's memory: scoped to the workflow,
 * this node, its credential and the destination, so no other trigger can use or suppress them.
 */
function stateKey(context: IHookFunctions | IWebhookFunctions, destinationId: string): string {
	const node = context.getNode();
	return registrationKey({
		workflowId: context.getWorkflow().id,
		nodeId: node.id,
		credentialId: node.credentials?.diditApi?.id,
		destinationId,
	});
}

/** Forgets a destination locally. Never deletes it in Didit. */
function forget(context: IHookFunctions, staticData: TriggerStaticData): void {
	if (staticData.destinationId) {
		const key = stateKey(context, staticData.destinationId);
		signingKeys.forget(key);
		eventLedger.clear(`${key}#`);
	}
	delete staticData.destinationId;
	delete staticData.destinationUrl;
}

function rememberKey(
	context: IHookFunctions,
	destinationId: string,
	destination: IDataObject,
): void {
	if (typeof destination.secret_shared_key === 'string' && destination.secret_shared_key) {
		signingKeys.set(
			stateKey(context, destinationId),
			destination.secret_shared_key,
			Math.floor(Date.now() / 1000),
		);
	}
}

/** The destination as Didit holds it now, or undefined when it no longer exists. */
async function readDestination(
	context: IHookFunctions,
	id: string,
): Promise<IDataObject | undefined> {
	try {
		return (await diditApiRequest.call(context, 'GET', destinationPath(id))) as IDataObject;
	} catch (error) {
		if (isNotFound(error)) return undefined;
		throw new NodeApiError(context.getNode(), error as JsonObject);
	}
}

async function deleteDestination(context: IHookFunctions, id: string): Promise<void> {
	try {
		await diditApiRequest.call(context, 'DELETE', destinationPath(id));
	} catch (error) {
		if (isNotFound(error)) return; // already removed in Didit
		throw new NodeApiError(context.getNode(), error as JsonObject);
	}
}

function respond(
	context: IWebhookFunctions,
	status: number,
	message: string,
): IWebhookResponseData {
	const res = context.getResponseObject();
	res.status(status).json({ message });
	return { noWebhookResponse: true };
}

/**
 * n8n answers this delivery only after it has created the execution (or with an error when it could
 * not). Mark the event processed on a successful answer; otherwise release it so Didit's retry runs.
 */
function settleWhenAnswered(context: IWebhookFunctions, eventKey: string): void {
	const res = context.getResponseObject();
	let settled = false;
	const settle = (ok: boolean) => {
		if (settled) return;
		settled = true;
		if (ok) eventLedger.complete(eventKey, Math.floor(Date.now() / 1000));
		else eventLedger.release(eventKey);
	};
	res.once('finish', () => settle(res.statusCode < 300));
	res.once('close', () => settle(res.writableFinished && res.statusCode < 300));
}

export class DiditTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Didit Trigger',
		name: 'diditTrigger',
		icon: { light: 'file:didit.svg', dark: 'file:didit.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when Didit sends a verification, monitoring or transaction event',
		defaults: { name: 'Didit Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'diditApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Didit sends events only to public HTTPS addresses. Your n8n instance must be reachable over HTTPS for this trigger to receive them.',
				name: 'httpsNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['status.updated'],
				options: [
					{
						name: 'Business Data Updated',
						value: 'business.data.updated',
						description: 'Data of a business changed, including ongoing monitoring updates',
					},
					{
						name: 'Business Status Updated',
						value: 'business.status.updated',
						description: 'A business became active, flagged or blocked',
					},
					{
						name: 'Session Data Updated',
						value: 'data.updated',
						description:
							'Data of a session changed, for example after a review or an ongoing monitoring update',
					},
					{
						name: 'Session Status Updated',
						value: 'status.updated',
						description:
							'A verification session changed status (approved, declined, in review and so on)',
					},
					{
						name: 'Transaction Created',
						value: 'transaction.created',
						description:
							'A transaction was submitted to transaction monitoring (live applications only)',
					},
					{
						name: 'Transaction Status Updated',
						value: 'transaction.status.updated',
						description: 'A transaction alert: its status changed (live applications only)',
					},
					{
						name: 'User Data Updated',
						value: 'user.data.updated',
						description: 'Data of a user changed, including ongoing monitoring updates',
					},
					{
						name: 'User Status Updated',
						value: 'user.status.updated',
						description: 'A user became active, flagged or blocked',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const staticData = staticDataOf(this);
				const id = staticData.destinationId;
				if (!id) return false;
				const webhookUrl = this.getNodeWebhookUrl('default') as string;
				// Registered for another address (for example a copied database): not this instance's to
				// change or delete. Register a destination of our own instead.
				if (staticData.destinationUrl && staticData.destinationUrl !== webhookUrl) {
					forget(this, staticData);
					return false;
				}
				const destination = await readDestination(this, id);
				if (!destination || destination.url !== webhookUrl) {
					forget(this, staticData);
					return false;
				}
				const events = this.getNodeParameter('events') as string[];
				const subscribed = [...((destination.subscribed_events as string[]) ?? [])].sort();
				const ready =
					JSON.stringify([...events].sort()) === JSON.stringify(subscribed) &&
					destination.enabled === true &&
					destination.webhook_version === 'v3';
				let current = destination;
				if (!ready) {
					// Ours (same address) but paused, on another payload version or other events: correct it
					// in place. Deleting it would also delete its signing key and delivery history in Didit.
					try {
						current = (await diditApiRequest.call(this, 'PATCH', destinationPath(id), {
							enabled: true,
							webhook_version: 'v3',
							subscribed_events: events,
						})) as IDataObject;
					} catch (error) {
						if (isNotFound(error)) {
							forget(this, staticData);
							return false;
						}
						throw new NodeApiError(this.getNode(), error as JsonObject);
					}
				}
				staticData.destinationUrl = webhookUrl;
				rememberKey(this, id, current?.secret_shared_key ? current : destination);
				return true;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookUrl = this.getNodeWebhookUrl('default') as string;
				if (!webhookUrl.startsWith('https://')) {
					throw new NodeOperationError(
						this.getNode(),
						'Didit sends events only to HTTPS addresses. Set WEBHOOK_URL of your n8n instance to a public HTTPS address and activate the workflow again.',
					);
				}
				const events = this.getNodeParameter('events') as string[];
				if (!events.length) {
					throw new NodeOperationError(this.getNode(), 'Choose at least one event');
				}
				const workflow = this.getWorkflow();
				const destination = (await diditApiRequest.call(this, 'POST', '/v3/webhook/destinations/', {
					label: `n8n: ${workflow.name ?? workflow.id ?? 'workflow'}`.slice(0, 100),
					url: webhookUrl,
					enabled: true,
					webhook_version: 'v3',
					subscribed_events: events,
				})) as IDataObject;
				if (!destination.uuid) {
					throw new NodeOperationError(
						this.getNode(),
						'Didit did not return the webhook destination',
					);
				}
				const staticData = staticDataOf(this);
				staticData.destinationId = String(destination.uuid);
				staticData.destinationUrl = webhookUrl;
				rememberKey(this, staticData.destinationId, destination);
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = staticDataOf(this);
				const id = staticData.destinationId;
				const webhookUrl = this.getNodeWebhookUrl('default') as string;
				// Recorded for another address (for example a copied database): never this instance's.
				if (id && (!staticData.destinationUrl || staticData.destinationUrl === webhookUrl)) {
					// Always ask Didit where the destination points now: it may have been moved to another
					// instance since this one registered it. A failure is thrown, with the ID kept, so n8n
					// reports it and the next attempt retries.
					const destination = await readDestination(this, id);
					if (destination?.url === webhookUrl) await deleteDestination(this, id);
				}
				forget(this, staticData);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
		const id = staticData.destinationId;
		if (!id) {
			return respond(
				this,
				503,
				'This trigger has no Didit webhook destination yet; try again later',
			);
		}
		const req = this.getRequestObject();
		const body = this.getBodyData() as IDataObject;
		const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
		const now = Math.floor(Date.now() / 1000);

		const fetchKey = async () => {
			const destination = (await diditApiRequest.call(
				this,
				'GET',
				destinationPath(id),
			)) as IDataObject;
			return typeof destination.secret_shared_key === 'string' ? destination.secret_shared_key : '';
		};
		const key = stateKey(this, id);
		const verify = (secret: string) =>
			verifyDiditSignature({ headers: req.headers, rawBody, body, secret, now });
		// Didit retries 5xx but never 401: when the key cannot be looked up, ask for a retry.
		const unavailable = () =>
			respond(this, 503, 'Cannot check the signature right now; Didit will retry this delivery');

		let refreshed = false;
		let secret = signingKeys.fresh(key, now);
		if (!secret) {
			try {
				secret = await signingKeys.refresh(key, now, fetchKey);
				refreshed = true;
			} catch {
				return unavailable();
			}
		}
		let result = verify(secret);
		// The key may have been rotated in the Business Console since it was cached: look it up again,
		// at most once a minute per destination however many deliveries fail.
		if (!result.valid && result.reason === 'mismatch' && !refreshed) {
			if (signingKeys.mayRefresh(key, now)) {
				try {
					result = verify(await signingKeys.refresh(key, now, fetchKey));
				} catch {
					return unavailable();
				}
			} else if (signingKeys.lastLookupFailed(key)) {
				// The last lookup failed, so the cached key may be outdated: this mismatch proves nothing yet.
				return unavailable();
			}
		}
		if (!result.valid) {
			return respond(this, 401, `Signature check failed: ${result.reason}`);
		}

		const payload = result.payload as IDataObject;
		const events = this.getNodeParameter('events') as string[];
		const type = String(payload.webhook_type ?? '');
		if (!events.includes(type)) {
			return respond(this, 200, 'Event not selected in this trigger; ignored');
		}

		const eventId = payload.event_id ? String(payload.event_id) : undefined;
		if (eventId) {
			const eventKey = `${key}#${eventId}`;
			const claim = eventLedger.claim(eventKey, now);
			if (claim === 'duplicate') return respond(this, 200, 'Duplicate event; already processed');
			if (claim === 'in-progress') {
				return respond(this, 503, 'This event is being processed; Didit will retry this delivery');
			}
			settleWhenAnswered(this, eventKey);
		}

		return { workflowData: [this.helpers.returnJsonArray([payload])] };
	}
}
