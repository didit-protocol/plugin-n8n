import type { INodeProperties } from 'n8n-workflow';

import {
	idempotencyKeyField,
	LANGUAGE_OPTIONS,
	metadataField,
	SESSION_STATUS_OPTIONS,
	vendorDataField,
} from './shared';

const show = (operation: string[]) => ({ show: { resource: ['session'], operation } });

export const sessionOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['session'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Create a verification session from one of your Didit workflows',
				action: 'Create a verification session',
			},
			{
				name: 'Delete',
				value: 'delete',
				description:
					'Delete a session with its data, images and results. Deleting a business session also deletes the verifications it created for its key people and corporate owners.',
				action: 'Delete a session',
			},
			{
				name: 'Generate PDF',
				value: 'generatePdf',
				description: 'Download the PDF report of a session',
				action: 'Generate a session PDF report',
			},
			{
				name: 'Get Decision',
				value: 'getDecision',
				description: 'Get the status and every check result of a session',
				action: 'Get the decision of a session',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'List sessions with filters',
				action: 'Get many sessions',
			},
			{
				name: 'Update Status',
				value: 'updateStatus',
				description: 'Approve, decline or ask the user to resubmit',
				action: 'Update the status of a session',
			},
		],
		default: 'create',
	},
];

export const sessionFields: INodeProperties[] = [
	// create
	{
		displayName: 'Workflow Name or ID',
		name: 'workflowId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getWorkflows' },
		required: true,
		default: '',
		description:
			'The Didit workflow that defines which checks the session runs. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: show(['create']),
	},
	vendorDataField('session', ['create']),
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(['create']),
		options: [
			{
				displayName: 'Callback Method',
				name: 'callback_method',
				type: 'options',
				default: 'initiator',
				options: [
					{ name: 'Both', value: 'both' },
					{ name: 'Completer', value: 'completer' },
					{ name: 'Initiator', value: 'initiator' },
				],
				description:
					'Which device follows the callback URL: the one that opened the link, the one that finished, or both',
			},
			{
				displayName: 'Callback URL',
				name: 'callback',
				type: 'string',
				default: '',
				description: 'Where the user is sent after finishing the verification',
			},
			{
				displayName: 'Contact Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@email.com',
				default: '',
				description: 'Email of the user, used by email verification and to prefill the flow',
			},
			{
				displayName: 'Contact Phone',
				name: 'phone',
				type: 'string',
				default: '',
				description:
					'Phone number in E.164 format (for example +14155552671), used by phone verification',
			},
			{
				displayName: 'Expected Date of Birth',
				name: 'date_of_birth',
				type: 'string',
				default: '',
				placeholder: '1990-05-15',
				description: 'Date of birth (YYYY-MM-DD) to cross-check with the document',
			},
			{
				displayName: 'Expected First Name',
				name: 'first_name',
				type: 'string',
				default: '',
				description: 'First name to cross-check with the document',
			},
			{
				displayName: 'Expected Last Name',
				name: 'last_name',
				type: 'string',
				default: '',
				description: 'Last name to cross-check with the document',
			},
			{
				displayName: 'Expected Nationality',
				name: 'nationality',
				type: 'string',
				default: '',
				placeholder: 'USA',
				description: 'ISO 3166-1 alpha-3 country code to cross-check with the document',
			},
			idempotencyKeyField(),
			{
				displayName: 'Language',
				name: 'language',
				type: 'options',
				options: LANGUAGE_OPTIONS,
				default: 'en',
				description: 'Language of the verification flow',
			},
			metadataField(),
			{
				displayName: 'Sandbox Scenario',
				name: 'sandbox_scenario',
				type: 'string',
				default: '',
				description:
					'Sandbox applications only: scenario slug that sets the outcome of the session',
			},
			{
				displayName: 'Send Notification Email',
				name: 'send_notification_emails',
				type: 'boolean',
				default: false,
				description: 'Whether Didit emails the verification link to the contact email',
			},
			{
				displayName: 'Session Expiration (Seconds)',
				name: 'session_expiration_time',
				type: 'number',
				typeOptions: { minValue: 3600, maxValue: 2419200, numberPrecision: 0 },
				default: 604800,
				description:
					'How long the verification link stays valid, overriding the workflow setting: from 3600 (1 hour) to 2419200 (28 days)',
			},
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Comma-separated tag names added to the session (up to 10)',
			},
		],
	},

	// shared session ID
	{
		displayName: 'Session ID',
		name: 'sessionId',
		type: 'string',
		required: true,
		default: '',
		description: 'UUID of the session (session_id)',
		displayOptions: show(['getDecision', 'updateStatus', 'delete', 'generatePdf']),
	},

	// getDecision
	{
		displayName: 'Include',
		name: 'include',
		type: 'multiOptions',
		default: [],
		options: [
			{ name: 'Events', value: 'events' },
			{ name: 'Resubmissions', value: 'resubmissions' },
		],
		description: 'Extra sections to add to the decision',
		displayOptions: show(['getDecision']),
	},

	// getAll
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show(['getAll']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['session'], operation: ['getAll'], returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show(['getAll']),
		options: [
			{
				displayName: 'Created From',
				name: 'date_from',
				type: 'string',
				default: '',
				placeholder: '2026-01-31',
				description: 'Only sessions created on or after this date (YYYY-MM-DD, UTC)',
			},
			{
				displayName: 'Created To',
				name: 'date_to',
				type: 'string',
				default: '',
				placeholder: '2026-12-31',
				description: 'Only sessions created up to this date (YYYY-MM-DD, UTC)',
			},
			{
				displayName: 'Session Kind',
				name: 'session_kind',
				type: 'options',
				default: 'user',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Business (KYB)', value: 'business' },
					{ name: 'User (KYC)', value: 'user' },
				],
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'multiOptions',
				default: [],
				options: SESSION_STATUS_OPTIONS,
			},
			{
				displayName: 'Vendor Data',
				name: 'vendor_data',
				type: 'string',
				default: '',
				description: 'Exact vendor data sent when the session was created',
			},
			{
				displayName: 'Workflow IDs',
				name: 'workflow_id',
				type: 'string',
				default: '',
				description: 'Comma-separated workflow UUIDs',
			},
		],
	},

	// updateStatus
	{
		displayName: 'New Status',
		name: 'newStatus',
		type: 'options',
		required: true,
		default: 'Approved',
		options: [
			{ name: 'Approved', value: 'Approved' },
			{ name: 'Declined', value: 'Declined' },
			{ name: 'Resubmitted', value: 'Resubmitted' },
		],
		description: 'Resubmitted asks the user to redo the steps that need it',
		displayOptions: show(['updateStatus']),
	},
	{
		displayName: 'Update Fields',
		name: 'updateOptions',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(['updateStatus']),
		options: [
			{
				displayName: 'Comment',
				name: 'comment',
				type: 'string',
				default: '',
				description: 'Reason for the change, kept in the session review trail',
			},
			{
				displayName: 'Email Address',
				name: 'email_address',
				type: 'string',
				placeholder: 'name@email.com',
				default: '',
				description: 'Recipient of the notification email',
			},
			{
				displayName: 'Email Language',
				name: 'email_language',
				type: 'options',
				options: LANGUAGE_OPTIONS,
				default: 'en',
			},
			{
				displayName: 'Notify User by Email',
				name: 'send_email',
				type: 'boolean',
				default: false,
				description: 'Whether to email the user about the change (needs an email address)',
			},
			{
				displayName: 'Steps to Resubmit (JSON)',
				name: 'nodes_to_resubmit',
				type: 'json',
				default: '[]',
				description:
					'Only for Resubmitted: array of {"node_id": "...", "feature": "..."} objects naming the workflow steps to redo',
			},
		],
	},

	// delete
	{
		displayName:
			'Deleting a business (KYB) session also deletes every KYC and KYB verification that session created for its key people and corporate owners, whatever you choose below',
		name: 'businessDeleteNotice',
		type: 'notice',
		default: '',
		displayOptions: show(['delete']),
	},
	{
		displayName: 'Erase All Face Data of This User',
		name: 'privacyErasure',
		type: 'boolean',
		default: false,
		description:
			'Whether to also erase every face template Didit holds for the person behind this session (a privacy erasure request). The session itself, its images and its results are always deleted.',
		displayOptions: show(['delete']),
	},

	// generatePdf
	{
		displayName: 'Put Output File in Field',
		name: 'binaryPropertyName',
		type: 'string',
		required: true,
		default: 'data',
		hint: 'The name of the output binary field to put the PDF in',
		displayOptions: show(['generatePdf']),
	},
	{
		displayName: 'Report Language',
		name: 'reportLanguage',
		type: 'options',
		default: 'en',
		options: [
			'ar',
			'ca',
			'de',
			'en',
			'es',
			'fr',
			'hi',
			'id',
			'it',
			'ja',
			'ko',
			'pt-BR',
			'pt-PT',
			'ru',
			'sw',
			'zh',
		].map((code) => ({ name: code, value: code })),
		displayOptions: show(['generatePdf']),
	},
];
