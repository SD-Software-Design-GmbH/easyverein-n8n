import {
	NodeApiError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type IPollFunctions,
	type JsonObject,
} from 'n8n-workflow';

type Context = IExecuteFunctions | IPollFunctions;

type HttpError = {
	httpCode?: string | null;
	response?: { status?: number; headers?: IDataObject };
	cause?: { response?: { headers?: IDataObject } };
};

export const API_BASE_URL = 'https://easyverein.com/api/v3.0';
const MAX_PAGE_SIZE = 100;
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_AFTER_SECONDS = 60;
const DEFAULT_RETRY_AFTER_SECONDS = 10;

export type FilterCollection = { filter?: Array<{ name: string; value: string }> };

export function filtersToQuery(filters: FilterCollection): IDataObject {
	return Object.fromEntries((filters.filter ?? []).map(({ name, value }) => [name, value]));
}

/** Tells the user how to fix a rejected API key (401); other errors stay as they are. */
export function explainRejectedKey(error: unknown): unknown {
	const { httpCode, response } = error as HttpError;
	if (httpCode !== '401' && response?.status !== 401) return error;
	return Object.assign(error as object, {
		message: 'easyVerein rejected the API key',
		description:
			"The key was deleted or has expired. Create a new key in easyVerein under Settings → API with 'Schlüssel läuft nicht ab' and enter it in the credential.",
	});
}

/** The custom call path below /api/v3.0/, or undefined when it tries to leave it with '..'. */
export function safeApiPath(path: string): string | undefined {
	const cleaned = path.trim().replace(/^\/+/, '');
	return cleaned.split(/[/?#]/).includes('..') ? undefined : cleaned;
}

export function pickFields(item: IDataObject, fields: string[]): IDataObject {
	return Object.fromEntries(
		fields.filter((field) => field in item).map((field) => [field, item[field]]),
	);
}

/** Milliseconds to wait before retrying, or undefined when the error is no rate limit (429). */
export function rateLimitWaitMs(error: unknown): number | undefined {
	const { httpCode, response, cause } = error as HttpError;
	if (httpCode !== '429' && response?.status !== 429) return undefined;

	const seconds = Number((response ?? cause?.response)?.headers?.['retry-after']);
	const wait =
		Number.isFinite(seconds) && seconds >= 0
			? Math.min(seconds, MAX_RETRY_AFTER_SECONDS)
			: DEFAULT_RETRY_AFTER_SECONDS;
	return wait * 1000;
}

export async function apiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	body?: IDataObject,
	retriesLeft = MAX_RATE_LIMIT_RETRIES,
): Promise<unknown> {
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, 'easyVereinApi', {
			method,
			url: `${API_BASE_URL}/${path}`,
			qs,
			body,
			json: true,
		});
	} catch (error) {
		const wait = retriesLeft > 0 ? rateLimitWaitMs(error) : undefined;
		if (wait === undefined) {
			throw new NodeApiError(this.getNode(), explainRejectedKey(error) as JsonObject);
		}
		await sleep(wait);
		return await apiRequest.call(this, method, path, qs, body, retriesLeft - 1);
	}
}

// Follows `page` (not the `next` link) so credentials are only ever sent to the configured host.
export async function apiRequestAllItems(
	this: Context,
	path: string,
	qs: IDataObject = {},
	max = Infinity,
): Promise<IDataObject[]> {
	const items: IDataObject[] = [];
	for (let page = 1; items.length < max; page++) {
		const response = (await apiRequest.call(this, 'GET', path, {
			...qs,
			limit: Math.min(max, MAX_PAGE_SIZE),
			page,
		})) as { results: IDataObject[]; next: string | null };
		items.push(...response.results);
		if (!response.next) break;
	}
	return items.slice(0, max);
}
