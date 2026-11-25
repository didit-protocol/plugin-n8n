import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField } from './shared';

const ITEMS = ['Face', 'Document', 'Phone', 'Email'];

export const blocklistOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['blocklist'] } },
		options: [
			{
				name: 'Add',
				value: 'add',
				description:
					'Block the face, document, phone or email of a session in future verifications',
				action: 'Add session items to the blocklist',
			},
			{
				name: 'Remove',
				value: 'remove',
				description: 'Lift the block on items of a session',
				action: 'Remove session items from the blocklist',
			},
		],
		default: 'add',
	},
];

export const blocklistFields: INodeProperties[] = [
	{
		displayName: 'Session ID',
		name: 'sessionId',
		type: 'string',
		required: true,
		default: '',
		description: 'UUID of a person verification session of your application',
		displayOptions: { show: { resource: ['blocklist'] } },
	},
	{
		displayName: 'Items',
		name: 'items',
		type: 'multiOptions',
		required: true,
		default: ['face'],
		options: ITEMS.map((item) => ({ name: item, value: item.toLowerCase() })),
		displayOptions: { show: { resource: ['blocklist'] } },
	},
];

export const listOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['list'] } },
		options: [
			{
				name: 'Add Entry',
				value: 'addEntry',
				description: 'Add a value, or a value taken from a session, to one of your lists',
				action: 'Add an entry to a list',
			},
			{
				name: 'Remove Entry',
				value: 'removeEntry',
				description: 'Delete an entry from a list',
				action: 'Remove an entry from a list',
			},
		],
		default: 'addEntry',
	},
];

export const listFields: INodeProperties[] = [
	{
		displayName: 'List Name or ID',
		name: 'listId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getLists' },
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: { resource: ['list'] } },
	},
	{
		displayName: 'Entry ID',
		name: 'entryId',
		type: 'string',
		required: true,
		default: '',
		description: 'UUID of the list entry',
		displayOptions: { show: { resource: ['list'], operation: ['removeEntry'] } },
	},
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		default: 'value',
		options: [
			{
				name: 'Value',
				value: 'value',
				description: 'A value such as an email, phone number or IP address',
			},
			{
				name: 'Session',
				value: 'session',
				description: 'Take the value from a verification session',
			},
		],
		displayOptions: { show: { resource: ['list'], operation: ['addEntry'] } },
	},
	{
		displayName: 'Value',
		name: 'value',
		type: 'string',
		required: true,
		default: '',
		description: 'Value to list. It must match the list’s entry type.',
		displayOptions: { show: { resource: ['list'], operation: ['addEntry'], source: ['value'] } },
	},
	{
		displayName: 'Session ID',
		name: 'referenceSessionId',
		type: 'string',
		required: true,
		default: '',
		description: 'UUID of the verification session to take the value from',
		displayOptions: { show: { resource: ['list'], operation: ['addEntry'], source: ['session'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['list'], operation: ['addEntry'] } },
		options: [
			{
				displayName: 'Comment',
				name: 'comment',
				type: 'string',
				default: '',
				description: 'Note such as the reason for listing',
			},
			{
				displayName: 'Display Label',
				name: 'display_label',
				type: 'string',
				default: '',
			},
			idempotencyKeyField(),
		],
	},
];
