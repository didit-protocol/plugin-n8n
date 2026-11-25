import type { INodeProperties } from 'n8n-workflow';

import { idempotencyKeyField, metadataField } from './shared';

export const amlOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['aml'] } },
		options: [
			{
				name: 'Screen',
				value: 'screen',
				description: 'Screen a person or company against sanctions, PEP and watchlists',
				action: 'Screen a person or company',
			},
		],
		default: 'screen',
	},
];

const show = { show: { resource: ['aml'], operation: ['screen'] } };

export const amlFields: INodeProperties[] = [
	{
		displayName: 'Full Name',
		name: 'fullName',
		type: 'string',
		required: true,
		default: '',
		description: 'Full name of the person or company (at least 2 characters)',
		displayOptions: show,
	},
	{
		displayName: 'Entity Type',
		name: 'entityType',
		type: 'options',
		default: 'person',
		options: [
			{ name: 'Person', value: 'person' },
			{ name: 'Company', value: 'company' },
		],
		displayOptions: show,
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show,
		options: [
			{
				displayName: 'Date of Birth or Incorporation',
				name: 'date_of_birth',
				type: 'string',
				default: '',
				placeholder: '1990-05-15',
				description: 'YYYY-MM-DD. Improves match precision.',
			},
			{
				displayName: 'Document Number',
				name: 'document_number',
				type: 'string',
				default: '',
				description: 'Identity document number. An exact match confirms a hit.',
			},
			idempotencyKeyField(),
			{
				displayName: 'Include Adverse Media',
				name: 'include_adverse_media',
				type: 'boolean',
				default: false,
				description: 'Whether to also search news media for negative coverage (adds latency)',
			},
			{
				displayName: 'Keep Under Ongoing Monitoring',
				name: 'include_ongoing_monitoring',
				type: 'boolean',
				default: false,
				description:
					'Whether Didit keeps screening this profile and sends updates with the data updated webhook',
			},
			metadataField(),
			{
				displayName: 'Nationality',
				name: 'nationality',
				type: 'string',
				default: '',
				placeholder: 'ES',
				description: 'ISO 3166-1 alpha-2 country code. Improves match precision.',
			},
			{
				displayName: 'Sandbox Scenario',
				name: 'sandbox_scenario',
				type: 'string',
				default: '',
				description: 'Sandbox applications only: scenario slug that sets the outcome',
			},
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Your own identifier for the screened person or company',
			},
		],
	},
];
