import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class EasyVereinApi implements ICredentialType {
	name = 'easyVereinApi';

	displayName = 'easyVerein API';

	icon = { light: 'file:easyverein.svg', dark: 'file:easyverein.dark.svg' } as const;

	documentationUrl = 'https://github.com/SD-Software-Design-GmbH/easyverein-n8n#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				"Create the key in easyVerein under Settings → API for an admin group with only the permissions this workflow needs, and tick 'Schlüssel läuft nicht ab' so it never expires",
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://easyverein.com/api/v3.0',
			url: '/organization?limit=1',
		},
	};
}
