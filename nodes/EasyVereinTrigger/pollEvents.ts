import { NodeOperationError, type IDataObject, type IPollFunctions } from 'n8n-workflow';

import { apiRequestAllItems } from '../EasyVerein/GenericFunctions';

// Every poll re-reads this window before the cursor, so rows committed late with an older
// timestamp (e.g. long imports) are still reported; `seen` keeps them from being reported twice.
const OVERLAP_MS = 10 * 60 * 1000;

export type PollState = { event?: string; cursor?: string; seen?: string[] };

export const EVENTS: Record<
	string,
	{ name: string; path: string; field: 'created_at' | 'updated_at'; qs: IDataObject }
> = {
	newMember: {
		name: 'New Member',
		path: 'member',
		field: 'created_at',
		qs: { is_application: false },
	},
	memberUpdated: { name: 'Member Updated', path: 'member', field: 'updated_at', qs: {} },
	newApplication: {
		name: 'New Membership Application',
		path: 'member',
		field: 'created_at',
		qs: { is_application: true },
	},
	newEventRegistration: {
		name: 'New Event Registration',
		path: 'participation',
		field: 'created_at',
		qs: {},
	},
};

/** Picks the items not reported yet and moves the cursor to the newest timestamp. */
export function nextPollState(
	fetched: IDataObject[],
	field: string,
	cursor: string,
	seen: string[],
): { items: IDataObject[]; cursor: string; seen: string[] } {
	const keyOf = (item: IDataObject) => `${item.id}@${item[field]}`;
	const timeOf = (item: IDataObject) => Date.parse(item[field] as string);
	const known = new Set(seen);

	const newest = fetched.reduce(
		(latest, item) => (timeOf(item) > Date.parse(latest) ? (item[field] as string) : latest),
		cursor,
	);
	const windowStart = Date.parse(newest) - OVERLAP_MS;
	return {
		items: fetched.filter((item) => !known.has(keyOf(item))),
		cursor: newest,
		seen: fetched.filter((item) => timeOf(item) >= windowStart).map(keyOf),
	};
}

export async function fetchSince(
	this: IPollFunctions,
	event: string,
	cursor: string,
	seen: string[] = [],
): Promise<{ items: IDataObject[]; cursor: string; seen: string[] }> {
	const { path, field, qs } = EVENTS[event];
	const fetched = await apiRequestAllItems.call(this, path, {
		...qs,
		[`${field}__gte`]: new Date(Date.parse(cursor) - OVERLAP_MS).toISOString(),
		ordering: `${field},id`,
	});
	if (fetched.some((item) => typeof item[field] !== 'string')) {
		throw new NodeOperationError(
			this.getNode(),
			`The easyVerein response has no '${field}' field`,
			{
				description: `Make sure the API user is allowed to read '${path}' entries.`,
			},
		);
	}
	return nextPollState(fetched, field, cursor, seen);
}

/** State on activation: everything that exists now counts as already reported. */
export async function initialPollState(this: IPollFunctions, event: string): Promise<PollState> {
	const { path, field, qs } = EVENTS[event];
	const [latest] = await apiRequestAllItems.call(
		this,
		path,
		{ ...qs, ordering: `-${field},-id` },
		1,
	);
	const start =
		typeof latest?.[field] === 'string' ? (latest[field] as string) : new Date(0).toISOString();
	const { cursor, seen } = await fetchSince.call(this, event, start);
	return { event, cursor, seen };
}
