import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';

import {
	apiRequest,
	apiRequestAllItems,
	fieldsToQuery,
	filtersToQuery,
	idFromValue,
	pickFields,
	referenceId,
	safeApiPath,
	type FilterCollection,
} from './GenericFunctions';
import { filterProperty, filtersFromParameter } from './filters';

type Operation =
	| 'getAll'
	| 'get'
	| 'create'
	| 'update'
	| 'delete'
	| 'acceptApplication'
	| 'removeMemberFromGroup'
	| 'set';

const OPERATION_LABELS: Record<Operation, string> = {
	getAll: 'Get Many',
	get: 'Get',
	create: 'Create',
	update: 'Update',
	delete: 'Delete',
	acceptApplication: 'Accept Application',
	removeMemberFromGroup: 'Remove Member From Group',
	set: 'Set',
};

// `simpleFields`: the at most 10 fields the 'Simplify' option returns, most useful first.
const RESOURCES: Record<
	string,
	{
		name: string;
		plural: string;
		endpoint: string;
		operations: Operation[];
		simpleFields: string[];
	}
> = {
	member: {
		name: 'Member',
		plural: 'members',
		endpoint: 'member',
		operations: ['getAll', 'get', 'create', 'update', 'acceptApplication'],
		simpleFields: [
			'id',
			'membership_number',
			'email_or_user_name',
			'contact_details',
			'join_date',
			'resignation_date',
			'is_application',
			'member_groups',
			'created_at',
			'updated_at',
		],
	},
	contactDetails: {
		name: 'Contact Detail',
		plural: 'contact details',
		endpoint: 'contact-details',
		operations: ['getAll', 'get', 'create', 'update'],
		simpleFields: [
			'id',
			'first_name',
			'family_name',
			'company_name',
			'primary_email',
			'mobile_phone',
			'street',
			'zip',
			'city',
			'country',
		],
	},
	memberGroup: {
		name: 'Member Group',
		plural: 'member groups',
		endpoint: 'member-group',
		operations: ['getAll', 'get'],
		simpleFields: ['id', 'name', 'short', 'color', 'payment_amount', 'order_sequence'],
	},
	memberGroupAssignment: {
		name: 'Member Group Assignment',
		plural: 'member group assignments',
		endpoint: 'member-group-assignment',
		operations: ['getAll', 'create', 'update', 'delete', 'removeMemberFromGroup'],
		simpleFields: [],
	},
	customField: {
		name: 'Custom Field',
		plural: 'custom fields',
		endpoint: 'custom-field',
		operations: ['getAll'],
		simpleFields: ['id', 'name', 'kind', 'settings_type', 'select_options', 'description'],
	},
	memberCustomField: {
		name: 'Member Custom Field',
		plural: 'member custom field values',
		endpoint: 'member-custom-field-assignment',
		operations: ['getAll', 'set'],
		simpleFields: ['id', 'user_object', 'custom_field', 'value', 'selected_options', 'updated_at'],
	},
	task: {
		name: 'Task',
		plural: 'tasks',
		endpoint: 'task',
		operations: ['getAll', 'create'],
		simpleFields: [
			'id',
			'name',
			'description',
			'due',
			'state',
			'members',
			'assigned_member_groups',
			'public',
			'created_at',
			'updated_at',
		],
	},
	event: {
		name: 'Event',
		plural: 'events',
		endpoint: 'event',
		operations: ['getAll', 'get'],
		simpleFields: [
			'id',
			'name',
			'start',
			'end',
			'all_day',
			'location_name',
			'max_participators',
			'canceled',
			'is_public',
			'calendar',
		],
	},
	participation: {
		name: 'Participation',
		plural: 'participations',
		endpoint: 'participation',
		operations: ['getAll', 'create'],
		simpleFields: [
			'id',
			'participation_event',
			'participation_address',
			'state',
			'is_companion',
			'companion_name',
			'companion_email',
			'created_at',
			'updated_at',
		],
	},
	invoice: {
		name: 'Invoice',
		plural: 'invoices',
		endpoint: 'invoice',
		operations: ['getAll', 'get', 'create'],
		simpleFields: [
			'id',
			'inv_number',
			'date',
			'kind',
			'receiver',
			'total_price',
			'is_draft',
			'related_address',
			'status_label',
			'description',
		],
	},
	booking: {
		name: 'Booking',
		plural: 'bookings',
		endpoint: 'booking',
		operations: ['getAll', 'create'],
		simpleFields: [
			'id',
			'date',
			'amount',
			'receiver',
			'description',
			'billing_account',
			'booking_project',
			'related_invoice',
			'bank_account',
			'sphere',
		],
	},
};

// Fields the API requires on create, as node parameter name → API field.
const CREATE_FIELDS: Record<string, Record<string, string>> = {
	member: { contactDetailId: 'contact_details', emailOrUserName: 'email_or_user_name' },
	contactDetails: { firstName: 'first_name', familyName: 'family_name' },
	memberGroupAssignment: { memberId: 'user_object', memberGroupId: 'member_group' },
	participation: { eventId: 'participation_event', contactDetailId: 'participation_address' },
	task: { taskName: 'name' },
	booking: { receiver: 'receiver', date: 'date', amount: 'amount' },
	invoice: {
		receiver: 'receiver',
		relatedAddressId: 'related_address',
		date: 'date',
		description: 'description',
		kind: 'kind',
	},
};

// References the API expects as numeric IDs.
const ID_FIELDS = new Set([
	'contact_details',
	'user_object',
	'member_group',
	'related_address',
	'participation_event',
	'participation_address',
]);

const OPERATION_DESCRIPTIONS: Record<Operation, (name: string, plural: string) => string> = {
	getAll: (_name, plural) => `Retrieve a list of ${plural}`,
	get: (name) => `Retrieve a ${name}`,
	create: (name) => `Create a new ${name}`,
	update: (name) => `Update a ${name}`,
	delete: (name) => `Delete a ${name}`,
	acceptApplication: () => 'Accept a membership application, as in the member profile',
	removeMemberFromGroup: () =>
		'Remove a member from a group by member and group. Does nothing if the member is not in it.',
	set: () => "Set a member's value of a custom field, creating or changing it",
};

const OPERATION_ACTIONS: Partial<Record<Operation, string>> = {
	acceptApplication: 'Accept a membership application',
	removeMemberFromGroup: 'Remove a member from a group',
	set: 'Set a custom field of a member',
};

const SIMPLIFIABLE = Object.keys(RESOURCES).filter(
	(resource) => RESOURCES[resource].simpleFields.length > 0,
);

const filtersProperty = (
	displayName: string,
	name: string,
	show: INodeProperties['displayOptions'],
): INodeProperties => ({
	displayName,
	name,
	type: 'fixedCollection',
	typeOptions: { multipleValues: true },
	placeholder: 'Add Filter',
	default: {},
	description:
		"Any other query parameter of the API, e.g. 'updated_at__gt' or 'ordering'. See the easyVerein API documentation.",
	displayOptions: show,
	options: [
		{
			name: 'filter',
			displayName: 'Filter',
			values: [
				{ displayName: 'Name', name: 'name', type: 'string', default: '' },
				{ displayName: 'Value', name: 'value', type: 'string', default: '' },
			],
		},
	],
});

const jsonProperty = (
	displayName: string,
	name: string,
	show: INodeProperties['displayOptions'],
): INodeProperties => ({
	displayName,
	name,
	type: 'json',
	default: '{}',
	description: 'Fields with their names from the easyVerein API documentation (API v3.0)',
	displayOptions: show,
});

const filterProperties = Object.keys(RESOURCES).map((resource) => filterProperty(resource));

const operationProperties: INodeProperties[] = Object.entries(RESOURCES).map(
	([resource, { name, plural, operations }]) => ({
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options: operations.map((operation) => ({
			name: OPERATION_LABELS[operation],
			value: operation,
			description: OPERATION_DESCRIPTIONS[operation](name.toLowerCase(), plural),
			action:
				OPERATION_ACTIONS[operation] ??
				(operation === 'getAll'
					? `Get many ${plural}`
					: `${OPERATION_LABELS[operation]} ${name.toLowerCase()}`),
		})),
		default: 'getAll',
	}),
);

const PROPERTIES: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Booking', value: 'booking' },
			{ name: 'Contact Detail', value: 'contactDetails' },
			{ name: 'Custom API Call', value: 'custom' },
			{ name: 'Custom Field', value: 'customField' },
			{ name: 'Event', value: 'event' },
			{ name: 'Invoice', value: 'invoice' },
			{ name: 'Member', value: 'member' },
			{ name: 'Member Custom Field', value: 'memberCustomField' },
			{ name: 'Member Group', value: 'memberGroup' },
			{ name: 'Member Group Assignment', value: 'memberGroupAssignment' },
			{ name: 'Participation', value: 'participation' },
			{ name: 'Task', value: 'task' },
		],
		default: 'member',
	},
	...operationProperties,
	{
		displayName: 'ID',
		name: 'id',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 123',
		description: 'ID of the record, or its API URL as returned in related fields',
		displayOptions: {
			show: {
				resource: Object.keys(RESOURCES),
				operation: ['get', 'update', 'delete', 'acceptApplication'],
			},
		},
	},
	{
		displayName: 'Contact Detail ID',
		name: 'contactDetailId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the contact detail the member belongs to, or its API URL',
		displayOptions: { show: { resource: ['member'], operation: ['create'] } },
	},
	{
		displayName: 'Email or Username',
		name: 'emailOrUserName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com',
		displayOptions: { show: { resource: ['member'], operation: ['create'] } },
	},
	{
		displayName: 'Member ID',
		name: 'memberId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the member, or its API URL',
		displayOptions: {
			show: {
				resource: ['memberGroupAssignment', 'memberCustomField'],
				operation: ['create', 'removeMemberFromGroup', 'set'],
			},
		},
	},
	{
		displayName: 'Member Group ID',
		name: 'memberGroupId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the member group, or its API URL',
		displayOptions: {
			show: { resource: ['memberGroupAssignment'], operation: ['create', 'removeMemberFromGroup'] },
		},
	},
	{
		displayName: 'Custom Field ID',
		name: 'customFieldId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the custom field, or its API URL. Custom Field > Get Many lists them.',
		displayOptions: { show: { resource: ['memberCustomField'], operation: ['set'] } },
	},
	{
		displayName: 'Value',
		name: 'value',
		type: 'string',
		default: '',
		placeholder: 'e.g. 2026-01-31',
		description: 'The value as text. Dates in the format YYYY-MM-DD, checkboxes as True or False.',
		displayOptions: { show: { resource: ['memberCustomField'], operation: ['set'] } },
	},
	{
		displayName: 'Event ID',
		name: 'eventId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the event, or its API URL',
		displayOptions: { show: { resource: ['participation'], operation: ['create'] } },
	},
	{
		displayName: 'Contact Detail ID',
		name: 'contactDetailId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the contact detail that registers, or its API URL',
		displayOptions: { show: { resource: ['participation'], operation: ['create'] } },
	},
	{
		displayName: 'Name',
		name: 'taskName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Call new member',
		displayOptions: { show: { resource: ['task'], operation: ['create'] } },
	},
	{
		displayName: 'First Name',
		name: 'firstName',
		type: 'string',
		default: '',
		placeholder: 'e.g. Nathan',
		description: "Required unless the contact is a company ('is_company' and 'company_name')",
		displayOptions: { show: { resource: ['contactDetails'], operation: ['create'] } },
	},
	{
		displayName: 'Family Name',
		name: 'familyName',
		type: 'string',
		default: '',
		placeholder: 'e.g. Smith',
		description: "Required unless the contact is a company ('is_company' and 'company_name')",
		displayOptions: { show: { resource: ['contactDetails'], operation: ['create'] } },
	},
	{
		displayName: 'Receiver',
		name: 'receiver',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Example Supplies Ltd.',
		description: 'Who the booking is with',
		displayOptions: { show: { resource: ['booking'], operation: ['create'] } },
	},
	{
		displayName: 'Date',
		name: 'date',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 2026-01-31',
		description: 'Date of the booking in the format YYYY-MM-DD',
		displayOptions: { show: { resource: ['booking'], operation: ['create'] } },
	},
	{
		displayName: 'Amount',
		name: 'amount',
		type: 'number',
		typeOptions: { numberPrecision: 2 },
		required: true,
		default: 0,
		description: 'Amount of the booking in euros, negative for expenses',
		displayOptions: { show: { resource: ['booking'], operation: ['create'] } },
	},
	{
		displayName: 'Receiver',
		name: 'receiver',
		type: 'string',
		default: '',
		placeholder: 'e.g. Nathan Smith',
		description:
			'Name and address of the invoice receiver. Required unless a contact detail is given.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	{
		displayName: 'Contact Detail ID',
		name: 'relatedAddressId',
		type: 'string',
		default: '',
		placeholder: 'e.g. 123',
		description:
			'ID of the contact detail the invoice is for, or its API URL. The receiver is taken from it if left empty.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	{
		displayName: 'Date',
		name: 'date',
		type: 'string',
		default: '',
		placeholder: 'e.g. 2026-01-31',
		description: 'Date of the invoice in the format YYYY-MM-DD. Today if left empty.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	{
		displayName: 'Description',
		name: 'description',
		type: 'string',
		default: '',
		placeholder: 'e.g. Membership fee 2026',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	{
		displayName: 'Items',
		name: 'invoiceItems',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'Add Item',
		default: {},
		description: 'The positions of the invoice. The total price is the sum of all items.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					{ displayName: 'Title', name: 'title', type: 'string', default: '' },
					{ displayName: 'Quantity', name: 'quantity', type: 'number', default: 1 },
					{
						displayName: 'Unit Price',
						name: 'unitPrice',
						type: 'number',
						typeOptions: { numberPrecision: 2 },
						default: 0,
					},
				],
			},
		],
	},
	{
		displayName: 'Kind',
		name: 'kind',
		type: 'options',
		options: [
			{ name: 'Expense', value: 'expense' },
			{ name: 'Membership Fee', value: 'membership' },
			{ name: 'Not Set', value: '' },
			{ name: 'Revenue', value: 'revenue' },
		],
		default: '',
		description:
			'Kind of the invoice. If not set here or in the JSON, easyVerein creates an expense.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	{
		displayName: 'Draft',
		name: 'isDraft',
		type: 'boolean',
		default: true,
		description:
			'Whether to keep the invoice as a draft that can still be edited. Turn off to finalize it.',
		displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
	},
	jsonProperty('Additional Fields (JSON)', 'additionalFields', {
		show: { resource: Object.keys(RESOURCES), operation: ['create'] },
	}),
	jsonProperty('Update Fields (JSON)', 'updateFields', {
		show: { resource: Object.keys(RESOURCES), operation: ['update'] },
	}),
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: Object.keys(RESOURCES), operation: ['getAll'] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: {
			show: { resource: Object.keys(RESOURCES), operation: ['getAll'], returnAll: [false] },
		},
	},
	...filterProperties,
	filtersProperty('Additional Filters', 'additionalFilters', {
		show: { resource: Object.keys(RESOURCES), operation: ['getAll'] },
	}),
	{
		displayName: 'Fields',
		name: 'fields',
		type: 'string',
		default: '',
		placeholder:
			'e.g. membership_number,email_or_user_name,contact_details{first_name,family_name}',
		description:
			'Comma-separated fields to return. Related records can be expanded in curly braces. If set, Simplify is ignored.',
		displayOptions: {
			show: { resource: Object.keys(RESOURCES), operation: ['get', 'getAll'] },
		},
	},
	{
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		description:
			'Whether to return a simplified version of the response instead of the raw data. Ignored if Fields is set.',
		displayOptions: { show: { resource: SIMPLIFIABLE, operation: ['get', 'getAll'] } },
	},
	{
		displayName: 'Method',
		name: 'customMethod',
		type: 'options',
		options: ['GET', 'POST', 'PATCH', 'DELETE'].map((value) => ({ name: value, value })),
		default: 'GET',
		displayOptions: { show: { resource: ['custom'] } },
	},
	{
		displayName: 'Path',
		name: 'customPath',
		type: 'string',
		default: '',
		placeholder: 'e.g. member-group',
		description: "Path below /api/v3.0/, e.g. 'member-group' or 'member/123'",
		displayOptions: { show: { resource: ['custom'] } },
	},
	filtersProperty('Query Parameters', 'customQuery', { show: { resource: ['custom'] } }),
	jsonProperty('Body (JSON)', 'customBody', {
		show: { resource: ['custom'], customMethod: ['POST', 'PATCH'] },
	}),
];

export class EasyVerein implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'easyVerein',
		name: 'easyVerein',
		icon: { light: 'file:easyverein.svg', dark: 'file:easyverein.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] || "custom call"}}: {{$parameter["resource"]}}',
		description: 'Work with members, events, invoices and more in easyVerein',
		defaults: { name: 'easyVerein' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'easyVereinApi', required: true }],
		properties: PROPERTIES,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const data = await run.call(this, i);
				returnData.push(
					...this.helpers.constructExecutionMetaData(this.helpers.returnJsonArray(data), {
						itemData: { item: i },
					}),
				);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: error.message }, pairedItem: { item: i } });
					continue;
				}
				// Re-wrapping an n8n error returns the original without the options, so set the index on it.
				if (error instanceof NodeApiError || error instanceof NodeOperationError) {
					error.context.itemIndex = i;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}
		return [returnData];
	}
}

/** A JSON parameter as object; empty input counts as no fields. */
export function jsonParameter(this: IExecuteFunctions, name: string, i: number): IDataObject {
	const raw = this.getNodeParameter(name, i, '{}') as string | IDataObject;
	if (typeof raw !== 'string') return raw;
	if (!raw.trim()) return {};
	try {
		return JSON.parse(raw) as IDataObject;
	} catch {
		throw new NodeOperationError(this.getNode(), `The JSON in '${name}' is not valid`, {
			itemIndex: i,
			description: 'Fix the JSON or clear the field',
		});
	}
}

/** The positions of an invoice for the API, and the sum they add up to. */
export function invoiceItemsFromParameter(items: IDataObject): {
	invoice_items: IDataObject[];
	total_price: number;
} {
	const rows = (items.item ?? []) as Array<{ title: string; quantity: number; unitPrice: number }>;
	const invoice_items = rows.map((row) => ({
		title: row.title,
		quantity: row.quantity,
		unit_price: row.unitPrice,
	}));
	const sum = rows.reduce((total, row) => total + row.quantity * row.unitPrice, 0);
	return { invoice_items, total_price: Math.round(sum * 100) / 100 };
}

/** The create body: the JSON fields plus the dedicated parameters that are filled. */
export function createBody(this: IExecuteFunctions, resource: string, i: number): IDataObject {
	const body = { ...jsonParameter.call(this, 'additionalFields', i) };
	for (const [parameter, field] of Object.entries(CREATE_FIELDS[resource] ?? {})) {
		const raw = this.getNodeParameter(parameter, i) as string | number;
		if (typeof raw === 'number') {
			body[field] = raw;
			continue;
		}
		const text = raw.trim();
		if (text) body[field] = ID_FIELDS.has(field) ? referenceId(text) : text;
	}
	if (resource === 'invoice') {
		const { invoice_items, total_price } = invoiceItemsFromParameter(
			this.getNodeParameter('invoiceItems', i, {}) as IDataObject,
		);
		body.is_draft = this.getNodeParameter('isDraft', i) as boolean;
		if (invoice_items.length) body.invoice_items = invoice_items;
		if (body.total_price === undefined && invoice_items.length) body.total_price = total_price;
	}
	return body;
}

async function run(this: IExecuteFunctions, i: number): Promise<IDataObject | IDataObject[]> {
	const resource = this.getNodeParameter('resource', i) as string;

	if (resource === 'custom') {
		const method = this.getNodeParameter('customMethod', i) as IHttpRequestMethods;
		const path = safeApiPath(this.getNodeParameter('customPath', i) as string);
		if (path === undefined) {
			throw new NodeOperationError(this.getNode(), "The 'Path' leaves /api/v3.0/", {
				itemIndex: i,
				description: "Remove '..' from the 'Path' parameter",
			});
		}
		const qs = filtersToQuery(this.getNodeParameter('customQuery', i) as FilterCollection);
		const body =
			method === 'GET' || method === 'DELETE'
				? undefined
				: jsonParameter.call(this, 'customBody', i);
		// An empty answer (e.g. 204 on DELETE) becomes an empty item.
		return ((await apiRequest.call(this, method, path, qs, body)) as IDataObject) || {};
	}

	const { endpoint, simpleFields } = RESOURCES[resource];
	const operation = this.getNodeParameter('operation', i) as Operation;
	const itemPath = () =>
		`${endpoint}/${encodeURIComponent(idFromValue(this.getNodeParameter('id', i) as string))}`;
	const selectedFields =
		operation === 'get' || operation === 'getAll'
			? fieldsToQuery(this.getNodeParameter('fields', i, '') as string)
			: {};
	const simplify = (item: IDataObject) =>
		simpleFields.length && !selectedFields.query && this.getNodeParameter('simplify', i)
			? pickFields(item, simpleFields)
			: item;

	switch (operation) {
		case 'getAll': {
			const qs = {
				...filtersFromParameter(resource, this.getNodeParameter('filters', i, {}) as IDataObject),
				...filtersToQuery(this.getNodeParameter('additionalFilters', i) as FilterCollection),
				...selectedFields,
			};
			const max = this.getNodeParameter('returnAll', i)
				? Infinity
				: (this.getNodeParameter('limit', i) as number);
			return (await apiRequestAllItems.call(this, endpoint, qs, max)).map(simplify);
		}
		case 'get':
			return simplify(
				(await apiRequest.call(this, 'GET', itemPath(), selectedFields)) as IDataObject,
			);
		case 'create':
			// Invoices are created together with their items by this action.
			return (await apiRequest.call(
				this,
				'POST',
				resource === 'invoice' ? `${endpoint}/create-invoice` : endpoint,
				{},
				createBody.call(this, resource, i),
			)) as IDataObject;
		case 'update': {
			const body = jsonParameter.call(this, 'updateFields', i);
			return (await apiRequest.call(this, 'PATCH', itemPath(), {}, body)) as IDataObject;
		}
		case 'delete':
			await apiRequest.call(this, 'DELETE', itemPath());
			return { deleted: true };
		case 'acceptApplication':
			return (await apiRequest.call(
				this,
				'PATCH',
				itemPath(),
				{},
				{
					is_application: false,
				},
			)) as IDataObject;
		case 'removeMemberFromGroup':
			return await removeMemberFromGroup.call(
				this,
				this.getNodeParameter('memberId', i) as string,
				this.getNodeParameter('memberGroupId', i) as string,
			);
		case 'set':
			return await setMemberCustomField.call(
				this,
				this.getNodeParameter('memberId', i) as string,
				this.getNodeParameter('customFieldId', i) as string,
				String(this.getNodeParameter('value', i)),
			);
	}
}

function requiredIds(this: IExecuteFunctions, ids: Record<string, string | number>): string[] {
	const missing = Object.keys(ids).filter((name) => !String(ids[name]).trim());
	if (missing.length) {
		throw new NodeOperationError(this.getNode(), `'${missing.join("' and '")}' is empty`, {
			description: 'Check the expression or the previous node that should provide it',
		});
	}
	return Object.values(ids).map((value) => String(referenceId(value)));
}

export async function removeMemberFromGroup(
	this: IExecuteFunctions,
	member: string | number,
	group: string | number,
): Promise<IDataObject> {
	const [memberId, groupId] = requiredIds.call(this, {
		'Member ID': member,
		'Member Group ID': group,
	});
	const assignments = await apiRequestAllItems.call(this, 'member-group-assignment', {
		user_object: memberId,
		member_group: groupId,
		query: '{id,user_object,member_group}',
	});
	const matching = assignments.filter(
		(assignment) =>
			idFromValue(String(assignment.user_object)) === memberId &&
			idFromValue(String(assignment.member_group)) === groupId,
	);
	for (const assignment of matching) {
		await apiRequest.call(this, 'DELETE', `member-group-assignment/${assignment.id}`);
	}
	return matching.length ? { id: matching[0].id, deleted: true } : { deleted: false };
}

export async function setMemberCustomField(
	this: IExecuteFunctions,
	member: string | number,
	customField: string | number,
	value: string,
): Promise<IDataObject> {
	const [memberId, customFieldId] = requiredIds
		.call(this, { 'Member ID': member, 'Custom Field ID': customField })
		.map((id) => referenceId(id));
	const values = await apiRequestAllItems.call(this, 'member-custom-field-assignment', {
		user_object: memberId,
		custom_field: customFieldId,
		query: '{id,user_object,custom_field}',
	});
	const existing = values.find(
		(entry) =>
			idFromValue(String(entry.user_object)) === String(memberId) &&
			idFromValue(String(entry.custom_field)) === String(customFieldId),
	);
	if (existing) {
		return (await apiRequest.call(
			this,
			'PATCH',
			`member-custom-field-assignment/${existing.id}`,
			{},
			{ value },
		)) as IDataObject;
	}
	return (await apiRequest.call(
		this,
		'POST',
		'member-custom-field-assignment',
		{},
		{ user_object: memberId, custom_field: customFieldId, value },
	)) as IDataObject;
}
