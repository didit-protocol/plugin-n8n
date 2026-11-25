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
			description:
				'Leave the default unless Didit gave you another API address. It must start with https://: the key is never sent unencrypted.',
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
			// Always HTTPS: an http:// address is upgraded here and refused by the node, so the key never
			// travels in clear text.
			baseURL:
				'={{"https://" + String($credentials.baseUrl || "https://verification.didit.me").trim().replace(/^[a-z]+:\\/\\//i, "").replace(/\\/+$/, "")}}',
			url: '/v3/workflows/',
			qs: { limit: 1 },
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: 'Didit refused this API key: it is wrong, revoked or expired',
				},
			},
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message:
						'Didit accepted this API key, but the key cannot list workflows (a scoped key or an IP list). You can still save it and use it for the operations its access covers.',
				},
			},
		],
	};
}
