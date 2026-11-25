import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField, LANGUAGE_OPTIONS } from './shared';

export const bankOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['bank'] } },
		options: [
			{
				name: 'Create Bank Link',
				value: 'createLink',
				description: 'Create a link where a person connects their bank account',
				action: 'Create a bank link',
			},
			{
				name: 'Get Account',
				value: 'getAccount',
				description: 'Get a connected bank account',
				action: 'Get a bank account',
			},
			{
				name: 'Get Balances',
				value: 'getBalances',
				description: 'Get the balances of a connected bank account',
				action: 'Get bank account balances',
			},
		],
		default: 'createLink',
	},
];

export const bankFields: INodeProperties[] = [
	{
		displayName: 'Account ID',
		name: 'accountId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { resource: ['bank'], operation: ['getAccount', 'getBalances'] } },
	},
	{
		displayName: 'Access',
		name: 'access',
		type: 'options',
		default: 'one_time',
		options: [
			{ name: 'One Time', value: 'one_time', description: 'Read the data once' },
			{
				name: 'Ongoing',
				value: 'ongoing',
				description: 'Keep access open to read the data again later',
			},
		],
		displayOptions: { show: { resource: ['bank'], operation: ['createLink'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['bank'], operation: ['createLink'] } },
		options: [
			{
				displayName: 'Country',
				name: 'country',
				type: 'string',
				default: '',
				placeholder: 'ES',
				description: 'Country of the bank. Without it the person picks one.',
			},
			{
				displayName: 'Data to Read',
				name: 'data',
				type: 'multiOptions',
				default: [],
				options: [
					{ name: 'Balances', value: 'balances' },
					{ name: 'Transactions', value: 'transactions' },
				],
				description: 'Accounts are always read; add balances or transactions',
			},
			{
				displayName: 'End User Reference',
				name: 'end_user_reference',
				type: 'string',
				default: '',
				description: 'Your own ID for the person or company connecting the account',
			},
			{
				displayName: 'Expires In (Seconds)',
				name: 'expires_in',
				type: 'number',
				typeOptions: { minValue: 300, maxValue: 86400 },
				default: 3600,
			},
			{
				displayName: 'History Days',
				name: 'history_days',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 365 },
				default: 90,
				description: 'Up to how many days of transaction history to request',
			},
			idempotencyKeyField(),
			{
				displayName: 'Language',
				name: 'language',
				type: 'options',
				options: LANGUAGE_OPTIONS,
				default: 'en',
			},
			{
				displayName: 'Redirect URL',
				name: 'redirect_url',
				type: 'string',
				default: '',
				description: 'Where the browser goes at the end',
			},
			{
				displayName: 'Segment',
				name: 'segment',
				type: 'options',
				default: 'any',
				options: [
					{ name: 'Any', value: 'any' },
					{ name: 'Business', value: 'business' },
					{ name: 'Personal', value: 'personal' },
				],
			},
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Your own reference, returned on the link and the connection',
			},
		],
	},
];
