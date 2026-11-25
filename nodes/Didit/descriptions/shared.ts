import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

export const LANGUAGE_OPTIONS: INodePropertyOptions[] = [
	'ar',
	'bg',
	'bn',
	'bs',
	'ca',
	'cnr',
	'cs',
	'da',
	'de',
	'el',
	'en',
	'es',
	'et',
	'fa',
	'fi',
	'fr',
	'he',
	'hi',
	'hr',
	'hu',
	'hy',
	'id',
	'it',
	'ja',
	'ka',
	'kk',
	'ko',
	'ky',
	'lt',
	'lv',
	'mk',
	'mn',
	'ms',
	'nl',
	'no',
	'pl',
	'pt',
	'pt-BR',
	'ro',
	'ru',
	'sk',
	'sl',
	'so',
	'sq',
	'sr',
	'sv',
	'th',
	'tr',
	'uk',
	'uz',
	'vi',
	'zh',
	'zh-CN',
	'zh-TW',
].map((code) => ({ name: code, value: code }));

export const SESSION_STATUS_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Abandoned', value: 'Abandoned' },
	{ name: 'Approved', value: 'Approved' },
	{ name: 'Awaiting User', value: 'Awaiting User' },
	{ name: 'Declined', value: 'Declined' },
	{ name: 'Expired', value: 'Expired' },
	{ name: 'In Progress', value: 'In Progress' },
	{ name: 'In Review', value: 'In Review' },
	{ name: 'KYC Expired', value: 'Kyc Expired' },
	{ name: 'Not Started', value: 'Not Started' },
	{ name: 'Resubmitted', value: 'Resubmitted' },
];

export const NO_ACTION_DECLINE: INodePropertyOptions[] = [
	{ name: 'Decline', value: 'DECLINE' },
	{ name: 'No Action', value: 'NO_ACTION' },
];

export function vendorDataField(resource: string, operation: string[]): INodeProperties {
	return {
		displayName: 'Vendor Data',
		name: 'vendorData',
		type: 'string',
		default: '',
		description:
			'Your own identifier for the person or business, such as a user ID. Didit returns it in results and webhooks.',
		displayOptions: { show: { resource: [resource], operation } },
	};
}

export function metadataField(): INodeProperties {
	return {
		displayName: 'Metadata (JSON)',
		name: 'metadata',
		type: 'json',
		default: '{}',
		description:
			'Free-form JSON object stored with the request and returned in results and webhooks',
	};
}

export function idempotencyKeyField(): INodeProperties {
	return {
		displayName: 'Idempotency Key',
		name: 'idempotencyKey',
		type: 'string',
		default: '',
		description:
			'Optional key that makes a retried request safe: Didit returns the first result instead of acting twice',
	};
}
