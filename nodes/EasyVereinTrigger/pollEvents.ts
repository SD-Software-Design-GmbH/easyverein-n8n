import { NodeOperationError, type IDataObject, type IPollFunctions } from 'n8n-workflow';

import { apiRequestAllItems } from '../EasyVerein/GenericFunctions';

// Every poll re-reads this window before the cursor, so rows committed late with an older
// timestamp (e.g. long imports) are still reported; `seen` keeps them from being reported twice.
const OVERLAP_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REMEMBERED = 20000;

export type PollState = { event?: string; cursor?: string; seen?: string[] };

type EventSpec = {
	name: string;
	description: string;
	path: string;
	field: string;
	qs: IDataObject;
	dateOnly?: boolean;
	overlapMs?: number;
	keyField?: string;
	untilToday?: boolean;
	rememberAll?: boolean;
};

export const EVENTS: Record<string, EventSpec> = {
	newMember: {
		name: 'New Member',
		description: 'A member was created, without applications',
		path: 'member',
		field: 'created_at',
		qs: { is_application: false, application_was_accepted_at__isnull: true },
	},
	memberUpdated: {
		name: 'Member Updated',
		description:
			'A field of the member changed. Changes to contact details or groups do not count.',
		path: 'member',
		field: 'updated_at',
		qs: {},
	},
	newApplication: {
		name: 'New Membership Application',
		description: 'A membership application came in',
		path: 'member',
		field: 'created_at',
		qs: { is_application: true },
	},
	applicationAccepted: {
		name: 'Membership Application Accepted',
		description: 'An application was accepted. Works with dates, so polling once a day is enough.',
		path: 'member',
		field: 'application_was_accepted_at',
		qs: { application_was_accepted_at__isnull: false },
		dateOnly: true,
		overlapMs: DAY_MS,
	},
	resignationEntered: {
		name: 'Resignation Entered',
		description: 'A leaving date was entered or changed for a member',
		path: 'member',
		field: 'updated_at',
		qs: { resignation_date__isnull: false },
		keyField: 'resignation_date',
		rememberAll: true,
	},
	memberLeft: {
		name: 'Member Left',
		description:
			'The leaving date of a member was reached. Works with dates, so polling once a day is enough.',
		path: 'member',
		field: 'resignation_date',
		qs: {},
		dateOnly: true,
		overlapMs: 7 * DAY_MS,
		untilToday: true,
	},
	newEventRegistration: {
		name: 'New Event Registration',
		description: 'Someone registered for an event',
		path: 'participation',
		field: 'created_at',
		qs: {},
	},
	recordUpdated: {
		name: 'Record Updated',
		description: 'A record of the chosen kind was created or changed',
		path: '',
		field: 'updated_at',
		qs: {},
	},
};

export const UPDATABLE_RESOURCES: Record<string, string> = {
	'contact-details': 'Contact Detail',
	event: 'Event',
	invoice: 'Invoice',
	booking: 'Booking',
	'member-custom-field-assignment': 'Member Custom Field',
	'member-group-assignment': 'Member Group Assignment',
	participation: 'Participation',
};

export function eventSpec(this: IPollFunctions, event: string): EventSpec & { key: string } {
	const spec = EVENTS[event];
	if (event !== 'recordUpdated') return { ...spec, key: event };
	const path = this.getNodeParameter('resource') as string;
	return { ...spec, path, key: `${event}:${path}` };
}

function dateIn(timezone: string, time = Date.now()): string {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: timezone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	}).format(time);
}

export function eventQuery(this: IPollFunctions, spec: EventSpec): IDataObject {
	return spec.untilToday
		? { ...spec.qs, [`${spec.field}__lte`]: dateIn(this.getTimezone()) }
		: { ...spec.qs };
}

/** Picks the items not reported yet and moves the cursor to the newest timestamp. */
export function nextPollState(
	fetched: IDataObject[],
	field: string,
	cursor: string,
	seen: string[],
	options: { overlapMs?: number; keyField?: string; rememberAll?: boolean } = {},
): { items: IDataObject[]; cursor: string; seen: string[] } {
	const keyOf = (item: IDataObject) => `${item.id}@${item[options.keyField ?? field]}`;
	const timeOf = (item: IDataObject) => Date.parse(item[field] as string);
	const known = new Set(seen);

	const newest = fetched.reduce(
		(latest, item) => (timeOf(item) > Date.parse(latest) ? (item[field] as string) : latest),
		cursor,
	);
	const items = fetched.filter((item) => !known.has(keyOf(item)));
	if (options.rememberAll) {
		return {
			items,
			cursor: newest,
			seen: [...new Set([...seen, ...fetched.map(keyOf)])].slice(-MAX_REMEMBERED),
		};
	}
	const windowStart = Date.parse(newest) - (options.overlapMs ?? OVERLAP_MS);
	return {
		items,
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
	const spec = eventSpec.call(this, event);
	const { path, field } = spec;
	const from = Date.parse(cursor) - (spec.overlapMs ?? OVERLAP_MS);
	const since = new Date(from).toISOString();
	const fetched = await apiRequestAllItems.call(this, path, {
		...eventQuery.call(this, spec),
		[`${field}__gte`]: spec.dateOnly ? since.slice(0, 10) : since,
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
	const lowerBound = Date.parse(spec.dateOnly ? since.slice(0, 10) : since);
	return nextPollState(
		fetched.filter(
			(item) =>
				Date.parse(item[field] as string) >= lowerBound &&
				(!spec.keyField || item[spec.keyField] != null),
		),
		field,
		cursor,
		seen,
		spec,
	);
}

export async function latestItem(
	this: IPollFunctions,
	event: string,
): Promise<IDataObject | undefined> {
	const spec = eventSpec.call(this, event);
	const [latest] = await apiRequestAllItems.call(
		this,
		spec.path,
		{ ...eventQuery.call(this, spec), ordering: `-${spec.field},-id` },
		1,
	);
	return latest;
}

/** State on activation: everything that exists now counts as already reported. */
export async function initialPollState(this: IPollFunctions, event: string): Promise<PollState> {
	const spec = eventSpec.call(this, event);
	const latest = await latestItem.call(this, event);
	const start =
		typeof latest?.[spec.field] === 'string'
			? (latest[spec.field] as string)
			: new Date(0).toISOString();
	if (spec.rememberAll) {
		const existing = await apiRequestAllItems.call(this, spec.path, {
			...eventQuery.call(this, spec),
			query: `{id,${spec.field},${spec.keyField ?? spec.field}}`,
		});
		return {
			event: spec.key,
			cursor: start,
			seen: nextPollState(existing, spec.field, start, [], spec).seen,
		};
	}
	const { cursor, seen } = await fetchSince.call(this, event, start);
	return { event: spec.key, cursor, seen };
}
