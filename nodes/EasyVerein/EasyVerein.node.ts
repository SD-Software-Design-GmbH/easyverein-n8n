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
	safeApiPath,
	type FilterCollection,
} from './GenericFunctions';

type Operation = 'getAll' | 'get' | 'create' | 'update' | 'delete';

const OPERATION_LABELS: Record<Operation, string> = {
	getAll: 'Get Many',
	get: 'Get',
	create: 'Create',
	update: 'Update',
	delete: 'Delete',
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
		operations: ['getAll', 'get', 'create', 'update'],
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
	memberGroupAssignment: {
		name: 'Member Group Assignment',
		plural: 'member group assignments',
		endpoint: 'member-group-assignment',
		operations: ['getAll', 'create', 'delete'],
		simpleFields: [],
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
		operations: ['getAll'],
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
};

// References the API expects as numeric IDs.
const ID_FIELDS = new Set(['contact_details', 'user_object', 'member_group']);

const OPERATION_DESCRIPTIONS: Record<Operation, (name: string, plural: string) => string> = {
	getAll: (_name, plural) => `Retrieve a list of ${plural}`,
	get: (name) => `Retrieve a ${name}`,
	create: (name) => `Create a new ${name}`,
	update: (name) => `Update a ${name}`,
	delete: (name) => `Delete a ${name}`,
};

const SIMPLIFIABLE = Object.keys(RESOURCES).filter(
	(resource) => RESOURCES[resource].simpleFields.length > 0,
);

const filtersProperty = (
	name: string,
	show: INodeProperties['displayOptions'],
): INodeProperties => ({
	displayName: 'Filters',
	name,
	type: 'fixedCollection',
	typeOptions: { multipleValues: true },
	placeholder: 'Add Filter',
	default: {},
	description:
		"Query parameters of the API, e.g. 'search' or 'updated_at__gt'. See the easyVerein API documentation.",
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
				operation === 'getAll'
					? `Get many ${plural}`
					: `${OPERATION_LABELS[operation]} ${name.toLowerCase()}`,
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
			{ name: 'Event', value: 'event' },
			{ name: 'Invoice', value: 'invoice' },
			{ name: 'Member', value: 'member' },
			{ name: 'Member Group Assignment', value: 'memberGroupAssignment' },
			{ name: 'Participation', value: 'participation' },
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
			show: { resource: Object.keys(RESOURCES), operation: ['get', 'update', 'delete'] },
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
		displayOptions: { show: { resource: ['memberGroupAssignment'], operation: ['create'] } },
	},
	{
		displayName: 'Member Group ID',
		name: 'memberGroupId',
		type: 'string',
		required: true,
		default: '',
		description: 'ID of the member group, or its API URL',
		displayOptions: { show: { resource: ['memberGroupAssignment'], operation: ['create'] } },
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
	filtersProperty('filters', {
		show: { resource: Object.keys(RESOURCES), operation: ['getAll'] },
	}),
	{
		displayName: 'Fields',
		name: 'fields',
		type: 'string',
		default: '',
		placeholder: 'e.g. membership_number,email_or_user_name,contact_details{first_name,family_name}',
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
	filtersProperty('customQuery', { show: { resource: ['custom'] } }),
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

/** The create body: the JSON fields plus the dedicated required-field parameters that are filled. */
export function createBody(this: IExecuteFunctions, resource: string, i: number): IDataObject {
	const body = {
		...(this.getNodeParameter('additionalFields', i, {}, { ensureType: 'json' }) as IDataObject),
	};
	for (const [parameter, field] of Object.entries(CREATE_FIELDS[resource] ?? {})) {
		const raw = (this.getNodeParameter(parameter, i) as string).trim();
		const value = ID_FIELDS.has(field) ? idFromValue(raw) : raw;
		if (value) body[field] = ID_FIELDS.has(field) && /^\d+$/.test(value) ? Number(value) : value;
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
				: (this.getNodeParameter('customBody', i, {}, { ensureType: 'json' }) as IDataObject);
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
				...filtersToQuery(this.getNodeParameter('filters', i) as FilterCollection),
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
			return (await apiRequest.call(
				this,
				'POST',
				endpoint,
				{},
				createBody.call(this, resource, i),
			)) as IDataObject;
		case 'update': {
			const body = this.getNodeParameter(
				'updateFields',
				i,
				{},
				{ ensureType: 'json' },
			) as IDataObject;
			return (await apiRequest.call(this, 'PATCH', itemPath(), {}, body)) as IDataObject;
		}
		case 'delete':
			await apiRequest.call(this, 'DELETE', itemPath());
			return { deleted: true };
	}
}
