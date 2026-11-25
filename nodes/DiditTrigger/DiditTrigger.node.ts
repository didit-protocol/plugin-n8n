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
import { isDuplicateEvent, verifyDiditSignature, type SeenEvents } from './signature';

/** Never re-read the destination secret more than once a minute, so bad deliveries cannot flood the API. */
const SECRET_REFRESH_INTERVAL_SECONDS = 60;

interface TriggerStaticData extends IDataObject {
	destinationId?: string;
	webhookSecret?: string;
	secretCheckedAt?: number;
	seenEvents?: SeenEvents;
}

function isNotFound(error: unknown): boolean {
	const e = error as JsonObject;
	return String(e?.httpCode ?? '') === '404';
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
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
				if (!staticData.destinationId) return false;
				try {
					const destination = (await diditApiRequest.call(
						this,
						'GET',
						`/v3/webhook/destinations/${encodeURIComponent(staticData.destinationId)}/`,
					)) as IDataObject;
					const events = [...(this.getNodeParameter('events') as string[])].sort();
					const subscribed = [...((destination.subscribed_events as string[]) ?? [])].sort();
					const same =
						destination.url === this.getNodeWebhookUrl('default') &&
						JSON.stringify(events) === JSON.stringify(subscribed);
					if (
						same &&
						typeof destination.secret_shared_key === 'string' &&
						destination.secret_shared_key
					) {
						staticData.webhookSecret = destination.secret_shared_key;
					}
					if (!same) {
						await diditApiRequest.call(
							this,
							'DELETE',
							`/v3/webhook/destinations/${encodeURIComponent(staticData.destinationId)}/`,
						);
						delete staticData.destinationId;
						delete staticData.webhookSecret;
					}
					return same;
				} catch (error) {
					if (isNotFound(error)) {
						delete staticData.destinationId;
						delete staticData.webhookSecret;
						return false;
					}
					// Hands back an error the request helper already wrapped unchanged.
					throw new NodeApiError(this.getNode(), error as JsonObject);
				}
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
				if (!destination.uuid || !destination.secret_shared_key) {
					throw new NodeOperationError(
						this.getNode(),
						'Didit did not return the webhook destination and its secret',
					);
				}
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
				staticData.destinationId = String(destination.uuid);
				staticData.webhookSecret = String(destination.secret_shared_key);
				staticData.seenEvents = {};
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
				if (staticData.destinationId) {
					try {
						await diditApiRequest.call(
							this,
							'DELETE',
							`/v3/webhook/destinations/${encodeURIComponent(staticData.destinationId)}/`,
						);
					} catch (error) {
						if (!isNotFound(error)) return false;
					}
				}
				delete staticData.destinationId;
				delete staticData.webhookSecret;
				delete staticData.secretCheckedAt;
				delete staticData.seenEvents;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const staticData = this.getWorkflowStaticData('node') as TriggerStaticData;
		const req = this.getRequestObject();
		const body = this.getBodyData() as IDataObject;
		const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
		const now = Math.floor(Date.now() / 1000);

		const verify = (secret: string | undefined) =>
			verifyDiditSignature({ headers: req.headers, rawBody, body, secret: secret ?? '', now });

		let result = verify(staticData.webhookSecret);
		// The secret may have been rotated in the Business Console: read the current one once and retry.
		if (
			!result.valid &&
			(result.reason === 'mismatch' || result.reason === 'missing-secret') &&
			staticData.destinationId &&
			now - (staticData.secretCheckedAt ?? 0) >= SECRET_REFRESH_INTERVAL_SECONDS
		) {
			staticData.secretCheckedAt = now;
			try {
				const destination = (await diditApiRequest.call(
					this,
					'GET',
					`/v3/webhook/destinations/${encodeURIComponent(staticData.destinationId)}/`,
				)) as IDataObject;
				if (typeof destination.secret_shared_key === 'string' && destination.secret_shared_key) {
					staticData.webhookSecret = destination.secret_shared_key;
					result = verify(staticData.webhookSecret);
				}
			} catch {
				// Keep the original verification result.
			}
		}
		if (!result.valid) {
			return respond(this, 401, `Signature check failed: ${result.reason}`);
		}

		const events = this.getNodeParameter('events') as string[];
		const type = String(body.webhook_type ?? '');
		if (!events.includes(type)) {
			return respond(this, 200, 'Event not selected in this trigger; ignored');
		}

		staticData.seenEvents = staticData.seenEvents ?? {};
		const eventId = body.event_id ? String(body.event_id) : undefined;
		if (isDuplicateEvent(staticData.seenEvents, eventId, now)) {
			return respond(this, 200, 'Duplicate event; already processed');
		}

		return { workflowData: [this.helpers.returnJsonArray([body])] };
	}
}
