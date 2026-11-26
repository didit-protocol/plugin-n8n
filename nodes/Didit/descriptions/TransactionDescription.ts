import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField } from './shared';

export const transactionOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['transaction'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Submit a transaction to transaction monitoring',
				action: 'Create a transaction',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Get a transaction with its status and rule results',
				action: 'Get a transaction',
			},
		],
		default: 'create',
	},
];

const create = { show: { resource: ['transaction'], operation: ['create'] } };

export const transactionFields: INodeProperties[] = [
	{
		displayName: 'Transaction ID',
		name: 'transactionUuid',
		type: 'string',
		required: true,
		default: '',
		description:
			'Didit UUID of the transaction (the uuid returned by Create), not your own transaction ID',
		displayOptions: { show: { resource: ['transaction'], operation: ['get'] } },
	},
	{
		displayName: 'Your Transaction ID',
		name: 'transactionId',
		type: 'string',
		required: true,
		default: '',
		description: 'Your unique identifier for this transaction (max 128 characters)',
		displayOptions: create,
	},
	{
		displayName: 'Category',
		name: 'category',
		type: 'options',
		default: 'finance',
		options: [
			{ name: 'Audit Trail Event', value: 'audit_trail_event' },
			{ name: 'Finance', value: 'finance' },
			{ name: 'Gambling Bet', value: 'gambling_bet' },
			{ name: 'Gambling Bonus Change', value: 'gambling_bonus_change' },
			{ name: 'Gambling Limit Change', value: 'gambling_limit_change' },
			{ name: 'KYC', value: 'kyc' },
			{ name: 'Travel Rule', value: 'travel_rule' },
			{ name: 'User Event', value: 'user_event' },
		],
		displayOptions: create,
	},
	{
		displayName: 'Direction',
		name: 'direction',
		type: 'options',
		default: 'inbound',
		options: [
			{ name: 'Inbound', value: 'inbound' },
			{ name: 'Outbound', value: 'outbound' },
		],
		description: 'Direction of the money relative to the subject',
		displayOptions: create,
	},
	{
		displayName: 'Amount',
		name: 'amount',
		type: 'string',
		required: true,
		default: '',
		placeholder: '0.000125',
		description:
			'Amount as a decimal number with up to 18 decimal places, sent exactly as written. Never negative: Direction carries the sign.',
		displayOptions: create,
	},
	{
		displayName: 'Currency',
		name: 'currency',
		type: 'string',
		required: true,
		default: 'EUR',
		description: 'ISO 4217 currency code or crypto asset symbol',
		displayOptions: create,
	},
	{
		displayName: 'Currency Kind',
		name: 'currencyKind',
		type: 'options',
		default: 'fiat',
		options: [
			{ name: 'Fiat Money', value: 'fiat' },
			{
				name: 'Crypto Asset',
				value: 'crypto',
				description:
					'Marks the transaction as crypto, so the wallet screening set up for your application runs',
			},
		],
		description: 'Whether Currency is a fiat currency or a crypto asset',
		displayOptions: create,
	},
	{
		displayName: 'Network',
		name: 'cryptoChain',
		type: 'string',
		default: '',
		placeholder: 'ETH',
		description:
			'Blockchain network of the asset, such as BTC, ETH, SOL, TRON, BASE, ARB or OP. Always set it for tokens that exist on several networks, such as USDT or USDC.',
		displayOptions: {
			show: { resource: ['transaction'], operation: ['create'], currencyKind: ['crypto'] },
		},
	},
	{
		displayName: 'Subject Vendor Data',
		name: 'subjectVendorData',
		type: 'string',
		required: true,
		default: '',
		description: 'Your identifier for the person or business making the transaction',
		displayOptions: create,
	},
	{
		displayName: 'Subject Full Name',
		name: 'subjectFullName',
		type: 'string',
		required: true,
		default: '',
		displayOptions: create,
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: create,
		options: [
			{
				displayName: 'Action Type',
				name: 'action_type',
				type: 'string',
				default: '',
				placeholder: 'deposit',
				description: 'Sub-type of the transaction, such as deposit, withdrawal or transfer',
			},
			{
				displayName: 'Counterparty (JSON)',
				name: 'counterparty',
				type: 'json',
				default: '{}',
				description: 'Counterparty object as described in the Didit API reference',
			},
			{
				displayName: 'Custom Properties (JSON)',
				name: 'custom_properties',
				type: 'json',
				default: '{}',
				description: 'Key-value pairs your transaction rules can use',
			},
			idempotencyKeyField(),
			{
				displayName: 'Payment Reference',
				name: 'payment_details',
				type: 'string',
				default: '',
				description: 'Free-text payment reference or memo',
			},
			{
				displayName: 'Subject Entity Type',
				name: 'entity_type',
				type: 'options',
				default: 'individual',
				options: [
					{ name: 'Individual', value: 'individual' },
					{ name: 'Company', value: 'company' },
				],
			},
			{
				displayName: 'Time Zone',
				name: 'time_zone',
				type: 'string',
				default: '',
				placeholder: 'Europe/Madrid',
			},
			{
				displayName: 'Transaction Time',
				name: 'transaction_at',
				type: 'dateTime',
				default: '',
				description: 'When the transaction happened. Defaults to now.',
			},
			{
				displayName: 'Travel Rule Details (JSON)',
				name: 'travel_rule_details',
				type: 'json',
				default: '{}',
				description:
					'For the Travel Rule category: the travel_rule_details object (status, originator_data, beneficiary_data and so on) as described in the Didit API reference. Status is required.',
			},
		],
	},
];
