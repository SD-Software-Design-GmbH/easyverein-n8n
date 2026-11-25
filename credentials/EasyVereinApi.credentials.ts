import type {
	IAuthenticateGeneric,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestHelper,
	INodeProperties,
} from 'n8n-workflow';

import { apiBaseUrl } from '../nodes/EasyVerein/GenericFunctions';

export class EasyVereinApi implements ICredentialType {
	name = 'easyVereinApi';

	displayName = 'easyVerein API';

	icon = { light: 'file:easyverein.svg', dark: 'file:easyverein.dark.svg' } as const;

	documentationUrl = 'https://github.com/SD-Software-Design-GmbH/n8n-nodes-easyverein#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				'Use a dedicated API user without two-factor authentication and with only the permissions this workflow needs.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'Host',
			name: 'host',
			type: 'string',
			default: 'https://easyverein.com',
		},
		{
			displayName: 'Username',
			name: 'username',
			type: 'string',
			default: '',
			description: 'Format: ORGANIZATIONSHORT_username',
		},
		{
			displayName: 'Password',
			name: 'password',
			type: 'string',
			typeOptions: { password: true },
			default: '',
		},
		{
			displayName: 'Session Token',
			name: 'token',
			type: 'hidden',
			typeOptions: { expirable: true, password: true },
			default: '',
		},
	];

	// n8n calls this when the token is empty or a request failed with 401, then stores the result.
	async preAuthentication(this: IHttpRequestHelper, credentials: ICredentialDataDecryptedObject) {
		let response: { token?: string };
		try {
			response = (await this.helpers.httpRequest({
				method: 'POST',
				url: `${apiBaseUrl(credentials.host)}/get-token/`,
				body: { username: credentials.username, password: credentials.password },
				json: true,
			})) as { token?: string };
		} catch (error) {
			const { response: errorResponse, httpCode } = error as {
				response?: { status?: number };
				httpCode?: string;
			};
			const status = errorResponse?.status ?? Number(httpCode);
			if (status === 403 || status === 429) {
				// easyVerein bans the IP from logging in for 30 minutes after 5 logins within 10 seconds.
				throw new Error(
					'easyVerein paused logins from this IP address for up to 30 minutes after too many logins in a short time. Wait, then run the workflow again.',
				);
			}
			throw error;
		}

		if (!response.token) {
			throw new Error(
				'easyVerein requires two-factor authentication for this user. Use an API user without it.',
			);
		}
		return { token: response.token };
	}

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.token}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.host}}',
			url: '/api/v3.0/organization?limit=1',
		},
	};
}
