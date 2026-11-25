import {
	NodeApiError,
	NodeConnectionTypes,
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
	filtersToQuery,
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

const RESOURCES: Record<
	string,
	{ name: string; plural: string; endpoint: string; operations: Operation[] }
> = {
	member: {
		name: 'Member',
		plural: 'members',
		endpoint: 'member',
		operations: ['getAll', 'get', 'create', 'update'],
	},
	contactDetails: {
		name: 'Contact Details',
		plural: 'contact details',
		endpoint: 'contact-details',
		operations: ['getAll', 'get', 'create', 'update'],
	},
	memberGroupAssignment: {
		name: 'Member Group Assignment',
		plural: 'member group assignments',
		endpoint: 'member-group-assignment',
		operations: ['create', 'delete'],
	},
	event: { name: 'Event', plural: 'events', endpoint: 'event', operations: ['getAll', 'get'] },
	participation: {
		name: 'Participation',
		plural: 'participations',
		endpoint: 'participation',
		operations: ['getAll'],
	},
	invoice: {
		name: 'Invoice',
		plural: 'invoices',
		endpoint: 'invoice',
		operations: ['getAll', 'get', 'create'],
	},
	booking: {
		name: 'Booking',
		plural: 'bookings',
		endpoint: 'booking',
		operations: ['getAll', 'create'],
	},
};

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
		'Query parameters of the API, e.g. "search" or "updated_at__gt". See the easyVerein API documentation.',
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

const bodyProperty = (name: string, show: INodeProperties['displayOptions']): INodeProperties => ({
	displayName: 'Body (JSON)',
	name,
	type: 'json',
	default: '{}',
	description: 'Fields as in the API documentation of API v3.0 (snake_case)',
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
			action:
				operation === 'getAll'
					? `Get many ${plural}`
					: `${OPERATION_LABELS[operation]} a ${name.toLowerCase()}`,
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
		displayOptions: {
			show: { resource: Object.keys(RESOURCES), operation: ['get', 'update', 'delete'] },
		},
	},
	bodyProperty('body', {
		show: { resource: Object.keys(RESOURCES), operation: ['create', 'update'] },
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
		displayName: 'Method',
		name: 'customMethod',
		type: 'options',
		options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((value) => ({ name: value, value })),
		default: 'GET',
		displayOptions: { show: { resource: ['custom'] } },
	},
	{
		displayName: 'Path',
		name: 'customPath',
		type: 'string',
		default: '',
		placeholder: 'member-group',
		description: 'Path below /api/v3.0/, e.g. "member-group" or "member/123"',
		displayOptions: { show: { resource: ['custom'] } },
	},
	filtersProperty('customQuery', { show: { resource: ['custom'] } }),
	bodyProperty('customBody', {
		show: { resource: ['custom'], customMethod: ['POST', 'PATCH', 'PUT'] },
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
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}
		return [returnData];
	}
}

async function run(this: IExecuteFunctions, i: number): Promise<IDataObject | IDataObject[]> {
	const resource = this.getNodeParameter('resource', i) as string;

	if (resource === 'custom') {
		const method = this.getNodeParameter('customMethod', i) as IHttpRequestMethods;
		const path = (this.getNodeParameter('customPath', i) as string).replace(/^\/+/, '');
		const qs = filtersToQuery(this.getNodeParameter('customQuery', i) as FilterCollection);
		const body =
			method === 'GET' || method === 'DELETE'
				? undefined
				: (this.getNodeParameter('customBody', i, {}, { ensureType: 'json' }) as IDataObject);
		return (await apiRequest.call(this, method, path, qs, body)) as IDataObject;
	}

	const { endpoint } = RESOURCES[resource];
	const operation = this.getNodeParameter('operation', i) as Operation;
	const itemPath = () =>
		`${endpoint}/${encodeURIComponent(this.getNodeParameter('id', i) as string)}`;
	const body = () => this.getNodeParameter('body', i, {}, { ensureType: 'json' }) as IDataObject;

	switch (operation) {
		case 'getAll': {
			const qs = filtersToQuery(this.getNodeParameter('filters', i) as FilterCollection);
			const max = this.getNodeParameter('returnAll', i)
				? Infinity
				: (this.getNodeParameter('limit', i) as number);
			return await apiRequestAllItems.call(this, endpoint, qs, max);
		}
		case 'get':
			return (await apiRequest.call(this, 'GET', itemPath())) as IDataObject;
		case 'create':
			return (await apiRequest.call(this, 'POST', endpoint, {}, body())) as IDataObject;
		case 'update':
			return (await apiRequest.call(this, 'PATCH', itemPath(), {}, body())) as IDataObject;
		case 'delete':
			await apiRequest.call(this, 'DELETE', itemPath());
			return { success: true };
	}
}
