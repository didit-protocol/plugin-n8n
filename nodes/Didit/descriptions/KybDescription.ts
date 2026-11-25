import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField, metadataField } from './shared';

export const kybOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['kyb'] } },
		options: [
			{
				name: 'Search Company',
				value: 'search',
				description: 'Search a country’s company registry by name or registration number',
				action: 'Search a company in a registry',
			},
			{
				name: 'Select Company',
				value: 'select',
				description:
					'Fetch the registry record of a search result and create a business verification',
				action: 'Select a registry search result',
			},
		],
		default: 'search',
	},
];

export const kybFields: INodeProperties[] = [
	{
		displayName: 'Country Code',
		name: 'countryCode',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'GB',
		description:
			'ISO 3166-1 alpha-2 code of the country whose company registry to search. For the United States add the state as an ISO 3166-2 subdivision, such as US-CA or US-DE: a bare US is rejected.',
		displayOptions: { show: { resource: ['kyb'], operation: ['search'] } },
	},
	{
		displayName: 'Search By',
		name: 'searchBy',
		type: 'options',
		default: 'name',
		options: [
			{ name: 'Company Name', value: 'name' },
			{ name: 'Registration Number', value: 'registration_number' },
		],
		displayOptions: { show: { resource: ['kyb'], operation: ['search'] } },
	},
	{
		displayName: 'Search Value',
		name: 'searchValue',
		type: 'string',
		required: true,
		default: '',
		description: 'Company name or registration number to look for',
		displayOptions: { show: { resource: ['kyb'], operation: ['search'] } },
	},
	{
		displayName: 'Registry Result ID',
		name: 'kybResponseId',
		type: 'string',
		required: true,
		default: '',
		description:
			'The kyb_response_id of a company returned by Search Company. It is short-lived: select soon after searching.',
		displayOptions: { show: { resource: ['kyb'], operation: ['select'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['kyb'] } },
		options: [
			idempotencyKeyField(),
			metadataField(),
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Your own identifier for the company',
			},
		],
	},
];
