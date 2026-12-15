import type { IDataObject, INodeProperties } from 'n8n-workflow';

import { idFromValue } from './GenericFunctions';

type FilterSpec = {
	/** The query parameter of the API. */
	param: string;
	label: string;
	kind: 'string' | 'boolean';
	help: string;
	example?: string;
	/** The value is the ID of a record and may be given as API URL. */
	isId?: boolean;
	untilEndOfDay?: boolean;
};

const search: FilterSpec = {
	param: 'search',
	label: 'Search',
	kind: 'string',
	help: 'Free text search',
	example: 'e.g. Smith',
};

const date = (param: string, label: string): FilterSpec => ({
	param,
	label,
	kind: 'string',
	help: 'Date in the format YYYY-MM-DD',
	example: 'e.g. 2026-01-31',
});

const id = (param: string, label: string, what: string): FilterSpec => ({
	param,
	label,
	kind: 'string',
	help: `ID of the ${what}, or its API URL`,
	example: 'e.g. 123',
	isId: true,
});

const flag = (param: string, label: string, help: string): FilterSpec => ({
	param,
	label,
	kind: 'boolean',
	help,
});

export const RESOURCE_FILTERS: Record<string, FilterSpec[]> = {
	member: [
		search,
		{
			param: 'membership_number',
			label: 'Membership Number',
			kind: 'string',
			help: 'Exact membership number',
		},
		{ param: 'email', label: 'Email', kind: 'string', help: 'Email address of the member' },
		id('member_groups', 'Member Group ID', 'member group'),
		date('join_date__gte', 'Joined On or After'),
		date('join_date__lte', 'Joined On or Before'),
		flag('is_application', 'Is Application', 'Whether to return membership applications'),
		flag('has_left', 'Has Left', 'Whether to return members who have left'),
	],
	contactDetails: [
		search,
		{ param: 'first_name', label: 'First Name', kind: 'string', help: 'First name' },
		{ param: 'family_name', label: 'Family Name', kind: 'string', help: 'Family name' },
		{
			param: 'company_name',
			label: 'Company Name',
			kind: 'string',
			help: 'Company name',
		},
		{
			param: 'primary_email',
			label: 'Email',
			kind: 'string',
			help: 'Primary email address',
		},
		flag('is_company', 'Is Company', 'Whether to return companies'),
	],
	memberGroup: [
		search,
		{ param: 'name', label: 'Name', kind: 'string', help: 'Exact name of the group' },
	],
	memberGroupAssignment: [
		id('user_object', 'Member ID', 'member'),
		id('member_group', 'Member Group ID', 'member group'),
		flag(
			'show_active_groups',
			'Active Only',
			'Whether to return only assignments that are active today',
		),
	],
	customField: [
		search,
		{ param: 'name', label: 'Name', kind: 'string', help: 'Exact name of the custom field' },
		{
			param: 'kind',
			label: 'Kind',
			kind: 'string',
			help: "What the field belongs to: 'e' members, 'j' contact details, 'h' events, 'i' inventory",
			example: 'e.g. e',
		},
	],
	memberCustomField: [
		id('user_object', 'Member ID', 'member'),
		id('custom_field', 'Custom Field ID', 'custom field'),
		{
			param: 'custom_field__name',
			label: 'Custom Field Name',
			kind: 'string',
			help: 'Exact name of the custom field',
		},
	],
	task: [
		search,
		{ param: 'name', label: 'Name', kind: 'string', help: 'Exact name of the task' },
		{
			param: 'state',
			label: 'State',
			kind: 'string',
			help: 'State of the task',
			example: 'e.g. offen',
		},
		date('due__gte', 'Due On or After'),
		date('due__lte', 'Due On or Before'),
	],
	event: [
		search,
		date('start__gte', 'Starts On or After'),
		{ ...date('start__lte', 'Starts On or Before'), untilEndOfDay: true },
		id('calendar', 'Calendar ID', 'calendar'),
		flag('canceled', 'Canceled', 'Whether to return canceled events'),
		flag('is_public', 'Public', 'Whether to return public events'),
	],
	participation: [
		id('participation_event', 'Event ID', 'event'),
		id('participation_address', 'Contact Detail ID', 'contact detail'),
		flag('is_companion', 'Is Companion', 'Whether to return companions'),
	],
	invoice: [
		search,
		date('date__gte', 'Dated On or After'),
		date('date__lte', 'Dated On or Before'),
		{ param: 'receiver', label: 'Receiver', kind: 'string', help: 'Exact receiver' },
		{ param: 'kind', label: 'Kind', kind: 'string', help: 'Kind of the invoice' },
		flag('is_draft', 'Is Draft', 'Whether to return drafts'),
		id('related_address', 'Contact Detail ID', 'contact detail'),
	],
	booking: [
		search,
		date('date__gt', 'Dated After'),
		date('date__lt', 'Dated Before'),
		{ param: 'receiver', label: 'Receiver', kind: 'string', help: 'Exact receiver' },
		id('related_invoice', 'Invoice ID', 'invoice'),
		flag('blocked', 'Blocked', 'Whether to return blocked bookings'),
	],
};

/** The 'Filters' collection of a resource with an input per common filter. */
export function filterProperty(resource: string): INodeProperties {
	return {
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: [resource], operation: ['getAll'] } },
		options: RESOURCE_FILTERS[resource].map((spec) => ({
			displayName: spec.label,
			name: spec.param,
			type: spec.kind,
			default: spec.kind === 'boolean' ? false : '',
			description: spec.help,
			...(spec.example ? { placeholder: spec.example } : {}),
		})),
	};
}

/** The query parameters for the filters the user set; empty values are left out. */
export function filtersFromParameter(resource: string, value: IDataObject): IDataObject {
	const query: IDataObject = {};
	for (const spec of RESOURCE_FILTERS[resource] ?? []) {
		const entry = value[spec.param];
		if (entry === undefined || entry === '') continue;
		if (spec.isId) query[spec.param] = idFromValue(String(entry));
		else if (spec.untilEndOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(entry)))
			query[spec.param] = `${entry}T23:59:59`;
		else query[spec.param] = entry;
	}
	return query;
}
