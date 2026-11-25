import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IPollFunctions,
} from 'n8n-workflow';

type Context = IExecuteFunctions | IPollFunctions;

const MAX_PAGE_SIZE = 100;

export type FilterCollection = { filter?: Array<{ name: string; value: string }> };

export function filtersToQuery(filters: FilterCollection): IDataObject {
	return Object.fromEntries((filters.filter ?? []).map(({ name, value }) => [name, value]));
}

export async function apiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	body?: IDataObject,
) {
	const { host } = await this.getCredentials('easyVereinApi');
	return await this.helpers.httpRequestWithAuthentication.call(this, 'easyVereinApi', {
		method,
		url: `${String(host).replace(/\/+$/, '')}/api/v3.0/${path}`,
		qs,
		body,
		json: true,
	});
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
