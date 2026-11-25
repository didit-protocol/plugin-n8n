import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class DiditApi implements ICredentialType {
	name = 'diditApi';

	displayName = 'Didit API';

	icon: Icon = { light: 'file:didit.svg', dark: 'file:didit.dark.svg' };

	documentationUrl = 'https://docs.didit.me';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'API key of your Didit application, from Developers > API keys in the Didit Business Console',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://verification.didit.me',
			description: 'Leave the default unless Didit gave you another API address',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'x-api-key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/$/, "")}}',
			url: '/v3/workflows/',
			qs: { limit: 1 },
		},
	};
}
