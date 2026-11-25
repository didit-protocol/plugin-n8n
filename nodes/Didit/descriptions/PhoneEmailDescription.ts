import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField, LANGUAGE_OPTIONS, metadataField, NO_ACTION_DECLINE } from './shared';

function operations(resource: 'phone' | 'email', noun: string): INodeProperties {
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options: [
			{
				name: 'Check Code',
				value: 'checkCode',
				description: `Check the code the user received by ${noun}`,
				action: `Check ${noun === 'email' ? 'an' : 'a'} ${noun} verification code`,
			},
			{
				name: 'Send Code',
				value: 'sendCode',
				description: `Send a one-time verification code by ${noun}`,
				action: `Send ${noun === 'email' ? 'an' : 'a'} ${noun} verification code`,
			},
		],
		default: 'sendCode',
	};
}

function action(name: string, displayName: string, description: string): INodeProperties {
	return {
		displayName,
		name,
		type: 'options',
		options: NO_ACTION_DECLINE,
		default: 'NO_ACTION',
		description,
	};
}

export const phoneOperations: INodeProperties[] = [operations('phone', 'phone')];
export const emailOperations: INodeProperties[] = [operations('email', 'email')];

export const phoneFields: INodeProperties[] = [
	{
		displayName: 'Phone Number',
		name: 'phoneNumber',
		type: 'string',
		required: true,
		default: '',
		placeholder: '+14155552671',
		description: 'Phone number in E.164 format',
		displayOptions: { show: { resource: ['phone'] } },
	},
	{
		displayName: 'Code',
		name: 'code',
		type: 'string',
		required: true,
		default: '',
		description: 'The code the user received',
		displayOptions: { show: { resource: ['phone'], operation: ['checkCode'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['phone'], operation: ['sendCode'] } },
		options: [
			{
				displayName: 'Code Length',
				name: 'code_size',
				type: 'number',
				typeOptions: { minValue: 4, maxValue: 10 },
				default: 6,
			},
			idempotencyKeyField(),
			{
				displayName: 'Locale',
				name: 'locale',
				type: 'string',
				default: '',
				placeholder: 'en-US',
				description: 'BCP-47 locale of the message',
			},
			metadataField(),
			{
				displayName: 'Preferred Channel',
				name: 'preferred_channel',
				type: 'options',
				default: 'sms',
				options: [
					{ name: 'RCS', value: 'rcs' },
					{ name: 'SMS', value: 'sms' },
					{ name: 'Telegram', value: 'telegram' },
					{ name: 'Viber', value: 'viber' },
					{ name: 'Voice', value: 'voice' },
					{ name: 'WhatsApp', value: 'whatsapp' },
					{ name: 'Zalo', value: 'zalo' },
				],
				description:
					'Channel to try first. Didit falls back to another channel when it is unavailable.',
			},
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Your own identifier for the user',
			},
		],
	},
	{
		displayName: 'Options',
		name: 'checkOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['phone'], operation: ['checkCode'] } },
		options: [
			action(
				'disposable_number_action',
				'Disposable Number',
				'What to do when the number is a temporary line',
			),
			action(
				'duplicated_phone_number_action',
				'Duplicated Number',
				'What to do when another user already verified this number',
			),
			action(
				'voip_number_action',
				'Virtual Number',
				'What to do when the number is a virtual (VoIP) line',
			),
		],
	},
];

export const emailFields: INodeProperties[] = [
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { resource: ['email'] } },
	},
	{
		displayName: 'Code',
		name: 'code',
		type: 'string',
		required: true,
		default: '',
		description: 'The code the user received',
		displayOptions: { show: { resource: ['email'], operation: ['checkCode'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['email'], operation: ['sendCode'] } },
		options: [
			{
				displayName: 'Alphanumeric Code',
				name: 'alphanumeric_code',
				type: 'boolean',
				default: false,
				description: 'Whether the code uses letters and digits instead of digits only',
			},
			{
				displayName: 'Code Length',
				name: 'code_size',
				type: 'number',
				typeOptions: { minValue: 4, maxValue: 8 },
				default: 6,
			},
			idempotencyKeyField(),
			{
				displayName: 'Language',
				name: 'locale',
				type: 'options',
				options: LANGUAGE_OPTIONS,
				default: 'en',
				description: 'Language of the email',
			},
			metadataField(),
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Your own identifier for the user',
			},
		],
	},
	{
		displayName: 'Options',
		name: 'checkOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['email'], operation: ['checkCode'] } },
		options: [
			action(
				'breached_email_action',
				'Breached Email',
				'What to do when the address appears in known data breaches',
			),
			action(
				'disposable_email_action',
				'Disposable Email',
				'What to do when the address belongs to a temporary mail service',
			),
			action(
				'duplicated_email_action',
				'Duplicated Email',
				'What to do when another user already verified this address',
			),
		],
	},
];
