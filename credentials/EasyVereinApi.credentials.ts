import type {
	IAuthenticateGeneric,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestHelper,
	INodeProperties,
} from 'n8n-workflow';

const REFRESH_URL = 'https://easyverein.com/api/v3.0/refresh-token/';

export class EasyVereinApi implements ICredentialType {
	name = 'easyVereinApi';

	displayName = 'easyVerein API';

	icon = { light: 'file:easyverein.svg', dark: 'file:easyverein.dark.svg' } as const;

	documentationUrl = 'https://github.com/SD-Software-Design-GmbH/easyverein-n8n#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				'Create the key in easyVerein under Settings → API for an admin group with only the permissions this workflow needs. The node renews it automatically before it expires.',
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
		{
			// The key currently in use; it replaces the entered key once easyVerein renewed it.
			displayName: 'Current Key',
			name: 'token',
			type: 'hidden',
			typeOptions: { expirable: true, password: true },
			default: '',
		},
	];

	// n8n runs this when `token` is empty or a request failed with a renewal status and stores the
	// result. `refresh-token` returns the same key while it is younger than 15 days, else a new
	// one (and deletes the old). The entered key is the fallback, e.g. after it was replaced.
	async preAuthentication(this: IHttpRequestHelper, credentials: ICredentialDataDecryptedObject) {
		for (const key of new Set([credentials.token, credentials.apiKey])) {
			if (!key) continue;
			try {
				const response = (await this.helpers.httpRequest({
					method: 'GET',
					url: REFRESH_URL,
					headers: { Authorization: `Bearer ${String(key)}` },
					json: true,
				})) as { Bearer?: string };
				if (response.Bearer) return { token: response.Bearer };
			} catch {
				// This key expired or was deleted, try the next one.
			}
		}
		throw new Error(
			'easyVerein rejected the API key. Create a new key in easyVerein under Settings → API and enter it in the credential.',
		);
	}

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.token}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://easyverein.com/api/v3.0',
			url: '/organization?limit=1',
		},
	};
}
