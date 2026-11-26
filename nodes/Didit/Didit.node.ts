import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { resourceHandlers } from './actions';
import {
	amlFields,
	amlOperations,
	bankFields,
	bankOperations,
	blocklistFields,
	blocklistOperations,
	emailFields,
	emailOperations,
	kybFields,
	kybOperations,
	listFields,
	listOperations,
	phoneFields,
	phoneOperations,
	sessionFields,
	sessionOperations,
	transactionFields,
	transactionOperations,
} from './descriptions';
import { getLists, getWorkflows } from './GenericFunctions';

export class Didit implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Didit',
		name: 'didit',
		icon: { light: 'file:didit.svg', dark: 'file:didit.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Verify identities with Didit: KYC sessions, AML screening, KYB, phone and email codes, transaction monitoring, lists and Bank Link',
		defaults: { name: 'Didit' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'diditApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'AML Screening', value: 'aml' },
					{ name: 'Bank', value: 'bank' },
					{ name: 'Blocklist', value: 'blocklist' },
					{ name: 'Email Verification', value: 'email' },
					{ name: 'KYB Registry', value: 'kyb' },
					{ name: 'List', value: 'list' },
					{ name: 'Phone Verification', value: 'phone' },
					{ name: 'Session', value: 'session' },
					{ name: 'Transaction', value: 'transaction' },
				],
				default: 'session',
			},
			...sessionOperations,
			...sessionFields,
			...amlOperations,
			...amlFields,
			...phoneOperations,
			...phoneFields,
			...emailOperations,
			...emailFields,
			...kybOperations,
			...kybFields,
			...transactionOperations,
			...transactionFields,
			...blocklistOperations,
			...blocklistFields,
			...listOperations,
			...listFields,
			...bankOperations,
			...bankFields,
		],
	};

	methods = {
		loadOptions: { getWorkflows, getLists },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const handler = resourceHandlers[resource];
				if (!handler) {
					throw new NodeOperationError(this.getNode(), `Unknown resource: ${resource}`, {
						itemIndex: i,
					});
				}
				const result = await handler(this, operation, i);
				if (result && typeof result === 'object' && 'binary' in result && 'json' in result) {
					returnData.push({ ...(result as INodeExecutionData), pairedItem: { item: i } });
				} else {
					const rows = Array.isArray(result) ? result : [(result ?? {}) as IDataObject];
					const items = this.helpers.constructExecutionMetaData(
						this.helpers.returnJsonArray(rows),
						{
							itemData: { item: i },
						},
					);
					// One at a time: spreading a large list into push() can exceed the argument limit.
					for (const item of items) returnData.push(item);
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Both constructors hand back an error that is already of their own type unchanged.
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
