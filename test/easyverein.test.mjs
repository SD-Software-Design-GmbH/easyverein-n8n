import assert from 'node:assert/strict';
import test from 'node:test';

import generic from '../dist/nodes/EasyVerein/GenericFunctions.js';
import pollEvents from '../dist/nodes/EasyVereinTrigger/pollEvents.js';
import actionNode from '../dist/nodes/EasyVerein/EasyVerein.node.js';
import filterModule from '../dist/nodes/EasyVerein/filters.js';
import credentials from '../dist/credentials/EasyVereinApi.credentials.js';

const {
	explainRejectedKey,
	apiRequest,
	apiRequestAllItems,
	fieldsToQuery,
	filtersToQuery,
	idFromValue,
	needsRenewal,
	pickFields,
	rateLimitWaitMs,
	safeApiPath,
} = generic;
const {
	EasyVerein,
	createBody,
	invoiceItemsFromParameter,
	jsonParameter,
	removeMemberFromGroup,
	setMemberCustomField,
} = actionNode;
const { RESOURCE_FILTERS, filtersFromParameter } = filterModule;
const { eventQuery, fetchSince, initialPollState, nextPollState } = pollEvents;

const T0 = '2026-11-25T10:00:00.000000+01:00';
const T1 = '2026-11-25T10:05:00.000000+01:00';
const T2 = '2026-11-25T10:20:00.000000+01:00';

/**
 * Fake n8n context; `respond(options)` returns the body or throws for each request,
 * `headers` are the response headers of every request.
 */
function fakeContext(respond, headers = {}) {
	const requests = [];
	const credentialOptions = [];
	return {
		requests,
		credentialOptions,
		getNode: () => ({ name: 'easyVerein' }),
		helpers: {
			httpRequestWithAuthentication: async (_name, options, additionalOptions) => {
				requests.push(options);
				credentialOptions.push(additionalOptions);
				const body = respond(options, requests.length);
				return options.returnFullResponse ? { body, headers } : body;
			},
		},
	};
}

const paged = (pages) => (options) => pages[options.qs.page - 1];

const pages = [
	{
		results: [
			{ id: 1, created_at: T0 },
			{ id: 2, created_at: T1 },
		],
		next: 'x',
	},
	{ results: [{ id: 3, created_at: T2 }], next: null },
];

test('apiRequestAllItems follows pages on easyverein.com', async () => {
	const context = fakeContext(paged(pages));

	const items = await apiRequestAllItems.call(context, 'member', { search: 'a' });

	assert.deepEqual(
		items.map((item) => item.id),
		[1, 2, 3],
	);
	assert.equal(context.requests[0].url, 'https://easyverein.com/api/v3.0/member');
	assert.deepEqual(
		context.requests.map((request) => request.qs.page),
		[1, 2],
	);
});

test('apiRequestAllItems stops at the limit', async () => {
	const context = fakeContext(paged(pages));

	const items = await apiRequestAllItems.call(context, 'member', {}, 2);

	assert.equal(items.length, 2);
	assert.equal(context.requests.length, 1);
});

test('filtersToQuery maps name/value pairs', () => {
	assert.deepEqual(filtersToQuery({ filter: [{ name: 'search', value: 'x' }] }), { search: 'x' });
	assert.deepEqual(filtersToQuery({}), {});
});

test('pickFields keeps only the listed fields that exist', () => {
	assert.deepEqual(pickFields({ id: 1, name: 'a', secret: 'b' }, ['id', 'name', 'missing']), {
		id: 1,
		name: 'a',
	});
});

test('rateLimitWaitMs reads Retry-After from n8n errors and plain responses', () => {
	const nodeApiError = {
		httpCode: '429',
		cause: { response: { headers: { 'retry-after': '3' } } },
	};

	assert.equal(rateLimitWaitMs(nodeApiError), 3000);
	assert.equal(
		rateLimitWaitMs({ response: { status: 429, headers: { 'retry-after': '999' } } }),
		60000,
	);
	assert.equal(rateLimitWaitMs({ httpCode: '429' }), 10000);
	assert.equal(rateLimitWaitMs({ httpCode: '500' }), undefined);
});

test('apiRequest retries after a 429 and gives up after three retries', async () => {
	const tooManyRequests = {
		httpCode: '429',
		cause: { response: { headers: { 'retry-after': '0' } } },
	};
	const flaky = fakeContext((_options, count) => {
		if (count === 1) throw tooManyRequests;
		return { ok: true };
	});
	const throttled = fakeContext(() => {
		throw tooManyRequests;
	});

	assert.deepEqual(await apiRequest.call(flaky, 'GET', 'member'), { ok: true });
	await assert.rejects(() => apiRequest.call(throttled, 'GET', 'member'));
	assert.equal(throttled.requests.length, 4);
});

test('nextPollState reports unseen items and remembers the overlap window', () => {
	const fetched = [
		{ id: 1, created_at: T0 },
		{ id: 2, created_at: T1 },
		{ id: 3, created_at: T2 },
	];

	const state = nextPollState(fetched, 'created_at', T0, [`1@${T0}`]);

	assert.deepEqual(
		state.items.map((item) => item.id),
		[2, 3],
	);
	assert.equal(state.cursor, T2);
	// T0 and T1 are more than 10 minutes older than T2, so only id 3 must be remembered.
	assert.deepEqual(state.seen, [`3@${T2}`]);
});

test('nextPollState keeps the cursor when only older items come back', () => {
	const state = nextPollState([{ id: 1, created_at: T0 }], 'created_at', T1, [`1@${T0}`]);

	assert.deepEqual(state.items, []);
	assert.equal(state.cursor, T1);
});

test('fetchSince re-reads a 10 minute window before the cursor', async () => {
	const context = fakeContext(() => ({ results: [{ id: 2, created_at: T1 }], next: null }));

	const result = await fetchSince.call(context, 'newMember', T1, [`2@${T1}`]);

	assert.equal(context.requests[0].qs.created_at__gte, '2026-11-25T08:55:00.000Z');
	assert.equal(context.requests[0].qs.ordering, 'created_at,id');
	assert.equal(context.requests[0].qs.is_application, false);
	assert.deepEqual(result.items, []);
});

test('fetchSince fails loudly when the timestamp field is missing', async () => {
	const context = fakeContext(() => ({ results: [{ id: 1 }], next: null }));

	await assert.rejects(() => fetchSince.call(context, 'newMember', T0), /created_at/);
});

test('initialPollState marks everything that exists as reported', async () => {
	const context = fakeContext(() => ({ results: [{ id: 3, updated_at: T2 }], next: null }));

	const state = await initialPollState.call(context, 'memberUpdated');

	assert.deepEqual(state, { event: 'memberUpdated', cursor: T2, seen: [`3@${T2}`] });
	assert.equal(context.requests[0].qs.ordering, '-updated_at,-id');
});

test('every operation dropdown defaults to an operation the resource offers', () => {
	const operationProperties = new EasyVerein().description.properties.filter(
		(property) => property.name === 'operation',
	);

	assert.ok(operationProperties.length > 0);
	for (const property of operationProperties) {
		const values = property.options.map((option) => option.value);
		assert.ok(values.includes(property.default), `${property.displayOptions.show.resource}`);
	}
});

test('safeApiPath keeps custom calls below /api/v3.0/', () => {
	assert.equal(safeApiPath('/member/12'), 'member/12');
	assert.equal(safeApiPath('../../admin'), undefined);
	assert.equal(safeApiPath('member/../../x'), undefined);
});

test('createBody merges JSON fields and sends reference IDs as numbers', () => {
	const parameters = {
		additionalFields: { join_date: '2026-01-01' },
		memberId: ' 12 ',
		memberGroupId: '7',
	};
	const context = { getNodeParameter: (name) => parameters[name] };

	assert.deepEqual(createBody.call(context, 'memberGroupAssignment', 0), {
		join_date: '2026-01-01',
		user_object: 12,
		member_group: 7,
	});
	assert.deepEqual(parameters.additionalFields, { join_date: '2026-01-01' });
});

test('explainRejectedKey tells how to replace a rejected API key', () => {
	const rejected = explainRejectedKey({ httpCode: '401', message: 'Authorization failed' });

	assert.equal(rejected.message, 'easyVerein rejected the API key');
	assert.match(rejected.description, /Settings → API/);
	assert.deepEqual(explainRejectedKey({ httpCode: '500', message: 'x' }), {
		httpCode: '500',
		message: 'x',
	});
});

test('needsRenewal reads the token_refresh_needed header', () => {
	assert.equal(needsRenewal({ token_refresh_needed: 'True' }), true);
	assert.equal(needsRenewal({ token_refresh_needed: 'False' }), false);
	assert.equal(needsRenewal(undefined), false);
});

test('apiRequest renews the key when easyVerein asks for it', async () => {
	const context = fakeContext(() => ({ ok: true }), { token_refresh_needed: 'True' });

	assert.deepEqual(await apiRequest.call(context, 'GET', 'member'), { ok: true });

	assert.equal(context.requests[1].method, 'POST');
	assert.equal(context.requests[1].url, 'https://easyverein.com/api/v3.0/refresh-token/');
	assert.deepEqual(context.credentialOptions[1].preAuthenticationRetryStatusCode, [401, 405]);
});

test('apiRequest does not renew a fresh key', async () => {
	const context = fakeContext(() => ({ ok: true }), { token_refresh_needed: 'False' });

	await apiRequest.call(context, 'GET', 'member');

	assert.equal(context.requests.length, 1);
});

/** Fake credential helper answering `refresh-token` per key; unknown keys get a 401. */
function fakeRefresh(answers) {
	const used = [];
	return {
		used,
		helpers: {
			httpRequest: async (options) => {
				const key = options.headers.Authorization.replace('Bearer ', '');
				used.push(key);
				if (!(key in answers)) throw { httpCode: '401' };
				return { Bearer: answers[key] };
			},
		},
	};
}

test('preAuthentication starts with the entered key', async () => {
	const helper = fakeRefresh({ entered: 'entered' });

	const result = await new credentials.EasyVereinApi().preAuthentication.call(helper, {
		apiKey: 'entered',
		token: '',
	});

	assert.deepEqual(result, { token: 'entered' });
});

test('preAuthentication renews the current key', async () => {
	const helper = fakeRefresh({ current: 'renewed' });

	const result = await new credentials.EasyVereinApi().preAuthentication.call(helper, {
		apiKey: 'entered',
		token: 'current',
	});

	assert.deepEqual(result, { token: 'renewed' });
	assert.deepEqual(helper.used, ['current']);
});

test('preAuthentication falls back to a newly entered key', async () => {
	const helper = fakeRefresh({ replacement: 'replacement' });

	const result = await new credentials.EasyVereinApi().preAuthentication.call(helper, {
		apiKey: 'replacement',
		token: 'expired',
	});

	assert.deepEqual(result, { token: 'replacement' });
	assert.deepEqual(helper.used, ['expired', 'replacement']);
});

test('preAuthentication explains a rejected key', async () => {
	const helper = fakeRefresh({});

	await assert.rejects(
		() =>
			new credentials.EasyVereinApi().preAuthentication.call(helper, {
				apiKey: 'dead',
				token: 'dead',
			}),
		/Settings → API/,
	);
	assert.deepEqual(helper.used, ['dead']);
});

test('idFromValue takes an ID or the last part of an API URL', () => {
	assert.equal(idFromValue('123'), '123');
	assert.equal(idFromValue(' 123 '), '123');
	assert.equal(idFromValue('https://easyverein.com/api/v3.0/contact-details/456'), '456');
	assert.equal(
		idFromValue('https://easyverein.com/api/v3.0/contact-details/456/?query=%7Bid%7D'),
		'456',
	);
});

test('idFromValue accepts a number mapped from a previous node', () => {
	assert.equal(idFromValue(42), '42');
});

test('fieldsToQuery wraps the field list for the API', () => {
	assert.deepEqual(fieldsToQuery(''), {});
	assert.deepEqual(fieldsToQuery('id,name'), { query: '{id,name}' });
	assert.deepEqual(fieldsToQuery('{id,contact_details{first_name}}'), {
		query: '{id,contact_details{first_name}}',
	});
});

test('createBody accepts the API URL of a related record', () => {
	const parameters = {
		additionalFields: {},
		contactDetailId: 'https://easyverein.com/api/v3.0/contact-details/77',
		emailOrUserName: 'a@example.com',
	};
	const context = { getNodeParameter: (name) => parameters[name] };

	assert.deepEqual(createBody.call(context, 'member', 0), {
		contact_details: 77,
		email_or_user_name: 'a@example.com',
	});
});

test('filtersFromParameter keeps set filters, drops empty ones and reads IDs from URLs', () => {
	const query = filtersFromParameter('memberGroupAssignment', {
		user_object: 'https://easyverein.com/api/v3.0/member/42',
		member_group: '',
		show_active_groups: false,
	});

	assert.deepEqual(query, { user_object: '42', show_active_groups: false });
	assert.deepEqual(filtersFromParameter('member', { unknown: 'x', search: 'Smith' }), {
		search: 'Smith',
	});
});

test('filtersFromParameter includes the whole last day for event starts', () => {
	assert.deepEqual(
		filtersFromParameter('event', { start__gte: '2026-12-01', start__lte: '2026-12-31' }),
		{ start__gte: '2026-12-01', start__lte: '2026-12-31T23:59:59' },
	);
	assert.deepEqual(filtersFromParameter('event', { start__lte: '2026-12-31T12:00:00' }), {
		start__lte: '2026-12-31T12:00:00',
	});
});

test('every resource with Get Many has typed filters', () => {
	const operations = new EasyVerein().description.properties.filter(
		(property) => property.name === 'operation',
	);
	const withGetAll = operations
		.filter((property) => property.options.some((option) => option.value === 'getAll'))
		.map((property) => property.displayOptions.show.resource[0]);

	for (const resource of withGetAll) {
		assert.ok(RESOURCE_FILTERS[resource]?.length > 0, resource);
	}
});

test('jsonParameter treats empty input as no fields and rejects broken JSON', () => {
	const context = (value) => ({
		getNodeParameter: () => value,
		getNode: () => ({ name: 'easyVerein' }),
	});

	assert.deepEqual(jsonParameter.call(context(''), 'additionalFields', 0), {});
	assert.deepEqual(jsonParameter.call(context('  '), 'additionalFields', 0), {});
	assert.deepEqual(jsonParameter.call(context('{"a":1}'), 'additionalFields', 0), { a: 1 });
	assert.deepEqual(jsonParameter.call(context({ a: 2 }), 'additionalFields', 0), { a: 2 });
	assert.throws(() => jsonParameter.call(context('{broken'), 'additionalFields', 0), /not valid/);
});

test('invoiceItemsFromParameter maps the items and adds them up', () => {
	const result = invoiceItemsFromParameter({
		item: [
			{ title: 'Fee', quantity: 2, unitPrice: 10.5 },
			{ title: 'Shirt', quantity: 1, unitPrice: 19.99 },
		],
	});

	assert.deepEqual(result.invoice_items, [
		{ title: 'Fee', quantity: 2, unit_price: 10.5 },
		{ title: 'Shirt', quantity: 1, unit_price: 19.99 },
	]);
	assert.equal(result.total_price, 40.99);
	assert.deepEqual(invoiceItemsFromParameter({}), { invoice_items: [], total_price: 0 });
});

test('createBody builds a booking from its required inputs', () => {
	const parameters = {
		additionalFields: '',
		receiver: ' Shop ',
		date: '2026-01-31',
		amount: -12.5,
	};
	const context = { getNodeParameter: (name) => parameters[name] };

	assert.deepEqual(createBody.call(context, 'booking', 0), {
		receiver: 'Shop',
		date: '2026-01-31',
		amount: -12.5,
	});
});

test('createBody builds an invoice with items, total and draft flag', () => {
	const parameters = {
		additionalFields: '{"inv_number":"R-1"}',
		receiver: '',
		relatedAddressId: 'https://easyverein.com/api/v3.0/contact-details/9',
		kind: 'revenue',
		date: '',
		description: 'Fee 2026',
		invoiceItems: { item: [{ title: 'Fee', quantity: 2, unitPrice: 30 }] },
		isDraft: true,
	};
	const context = { getNodeParameter: (name, _i, fallback) => parameters[name] ?? fallback };

	assert.deepEqual(createBody.call(context, 'invoice', 0), {
		inv_number: 'R-1',
		related_address: 9,
		description: 'Fee 2026',
		kind: 'revenue',
		is_draft: true,
		invoice_items: [{ title: 'Fee', quantity: 2, unit_price: 30 }],
		total_price: 60,
	});
});

test('removeMemberFromGroup deletes the assignment of that member and group', async () => {
	const context = fakeContext((options) =>
		options.method === 'GET'
			? {
					results: [
						{
							id: 5,
							user_object: 'https://easyverein.com/api/v3.0/member/12',
							member_group: 'https://easyverein.com/api/v3.0/member-group/7',
						},
						{ id: 6, user_object: 13, member_group: 7 },
					],
					next: null,
				}
			: undefined,
	);

	const result = await removeMemberFromGroup.call(
		context,
		'https://easyverein.com/api/v3.0/member/12',
		'7',
	);

	assert.deepEqual(result, { id: 5, deleted: true });
	assert.deepEqual(context.requests[0].qs, {
		user_object: '12',
		member_group: '7',
		query: '{id,user_object,member_group}',
		limit: 100,
		page: 1,
	});
	assert.deepEqual(
		context.requests.slice(1).map((request) => [request.method, request.url]),
		[['DELETE', 'https://easyverein.com/api/v3.0/member-group-assignment/5']],
	);
});

test('removeMemberFromGroup does nothing when the member is not in the group', async () => {
	const context = fakeContext(() => ({ results: [], next: null }));

	assert.deepEqual(await removeMemberFromGroup.call(context, '12', '7'), { deleted: false });
	assert.equal(context.requests.length, 1);
});

test('setMemberCustomField changes the existing value of that member and field', async () => {
	const context = fakeContext((options) =>
		options.method === 'GET'
			? {
					results: [
						{ id: 39, user_object: 555, custom_field: 30 },
						{
							id: 40,
							user_object: 'https://easyverein.com/api/v3.0/member/12',
							custom_field: 'https://easyverein.com/api/v3.0/custom-field/30',
						},
					],
					next: null,
				}
			: { id: 40 },
	);

	await setMemberCustomField.call(context, 12, '30', 'new');

	assert.deepEqual(context.requests[0].qs, {
		user_object: 12,
		custom_field: 30,
		query: '{id,user_object,custom_field}',
		limit: 100,
		page: 1,
	});
	assert.equal(context.requests[1].method, 'PATCH');
	assert.equal(
		context.requests[1].url,
		'https://easyverein.com/api/v3.0/member-custom-field-assignment/40',
	);
	assert.deepEqual(context.requests[1].body, { value: 'new' });
});

test('setMemberCustomField creates the value when the member has none', async () => {
	const context = fakeContext((options) =>
		options.method === 'GET' ? { results: [], next: null } : { id: 41 },
	);

	await setMemberCustomField.call(
		context,
		'https://easyverein.com/api/v3.0/member/12',
		'30',
		'new',
	);

	assert.equal(context.requests[1].method, 'POST');
	assert.deepEqual(context.requests[1].body, { user_object: 12, custom_field: 30, value: 'new' });
});

test('setMemberCustomField and removeMemberFromGroup refuse empty IDs', async () => {
	const context = fakeContext(() => ({ results: [{ id: 99, user_object: 555 }], next: null }));

	await assert.rejects(
		() => setMemberCustomField.call(context, ' ', '30', 'new'),
		/'Member ID' is empty/,
	);
	await assert.rejects(
		() => removeMemberFromGroup.call(context, '12', ''),
		/'Member Group ID' is empty/,
	);
	assert.equal(context.requests.length, 0);
});

test('createBody builds a participation and a task from their required inputs', () => {
	const parameters = {
		additionalFields: '{"state":1}',
		eventId: 'https://easyverein.com/api/v3.0/event/3',
		contactDetailId: '9',
		taskName: ' Call new member ',
	};
	const context = { getNodeParameter: (name) => parameters[name] };

	assert.deepEqual(createBody.call(context, 'participation', 0), {
		state: 1,
		participation_event: 3,
		participation_address: 9,
	});
	assert.deepEqual(createBody.call(context, 'task', 0), { state: 1, name: 'Call new member' });
});

test('nextPollState can remember every reported key under another field', () => {
	const fetched = [{ id: 1, updated_at: T2, resignation_date: '2026-12-31' }];

	const state = nextPollState(fetched, 'updated_at', T0, ['8@2026-06-30'], {
		keyField: 'resignation_date',
		rememberAll: true,
	});

	assert.deepEqual(
		state.items.map((item) => item.id),
		[1],
	);
	assert.deepEqual(state.seen, ['8@2026-06-30', '1@2026-12-31']);
	assert.deepEqual(
		nextPollState(fetched, 'updated_at', T2, state.seen, {
			keyField: 'resignation_date',
			rememberAll: true,
		}).items,
		[],
	);
});

test('fetchSince reads date fields day by day and ignores rows the API should have filtered', async () => {
	const context = fakeContext(() => ({
		results: [
			{ id: 1, application_was_accepted_at: '2026-01-01' },
			{ id: 2, application_was_accepted_at: '2026-12-13' },
			{ id: 3, application_was_accepted_at: '2026-12-14' },
		],
		next: null,
	}));

	const result = await fetchSince.call(context, 'applicationAccepted', '2026-12-14', [
		'2@2026-12-13',
	]);

	assert.equal(context.requests[0].qs.application_was_accepted_at__gte, '2026-12-13');
	assert.deepEqual(
		result.items.map((item) => item.id),
		[3],
	);
	assert.equal(result.cursor, '2026-12-14');
});

test('eventQuery limits Member Left to leaving dates up to today in the workflow timezone', () => {
	const context = { getTimezone: () => 'Pacific/Kiritimati' };
	const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(
		Date.now(),
	);

	assert.deepEqual(eventQuery.call(context, pollEvents.EVENTS.memberLeft), {
		resignation_date__lte: today,
	});
});

test('initialPollState for Resignation Entered remembers every existing resignation', async () => {
	const context = fakeContext(() => ({
		results: [
			{ id: 4, updated_at: T0, resignation_date: '2026-06-30' },
			{ id: 5, updated_at: T2, resignation_date: '2026-12-31' },
		],
		next: null,
	}));

	const state = await initialPollState.call(context, 'resignationEntered');

	assert.deepEqual(state.seen, ['4@2026-06-30', '5@2026-12-31']);
	assert.equal(context.requests[1].qs.resignation_date__isnull, false);
	assert.equal(context.requests[1].qs.updated_at__gte, undefined);
});

test('Record Updated watches the resource chosen in the trigger', async () => {
	const context = fakeContext(() => ({ results: [{ id: 3, updated_at: T2 }], next: null }));
	context.getNodeParameter = () => 'invoice';

	const state = await initialPollState.call(context, 'recordUpdated');

	assert.equal(context.requests[0].url, 'https://easyverein.com/api/v3.0/invoice');
	assert.equal(state.event, 'recordUpdated:invoice');
});

test('Resignation Entered ignores members without a leaving date', async () => {
	const context = fakeContext(() => ({
		results: [
			{ id: 1, updated_at: T1, resignation_date: null },
			{ id: 2, updated_at: T1, resignation_date: '2026-12-31' },
		],
		next: null,
	}));

	const result = await fetchSince.call(context, 'resignationEntered', T0, []);

	assert.deepEqual(
		result.items.map((item) => item.id),
		[2],
	);
});

test('Member Left reports a leaving date once, also when it was entered late', () => {
	const options = pollEvents.EVENTS.memberLeft;
	const first = nextPollState(
		[{ id: 1, resignation_date: '2026-12-10' }],
		'resignation_date',
		'2026-12-10',
		[],
		options,
	);
	const backdated = nextPollState(
		[
			{ id: 1, resignation_date: '2026-12-10' },
			{ id: 2, resignation_date: '2026-12-08' },
			{ id: 3, resignation_date: '2026-12-14' },
		],
		'resignation_date',
		first.cursor,
		first.seen,
		options,
	);
	const again = nextPollState(
		[
			{ id: 2, resignation_date: '2026-12-08' },
			{ id: 3, resignation_date: '2026-12-14' },
		],
		'resignation_date',
		backdated.cursor,
		backdated.seen,
		options,
	);

	assert.deepEqual(
		backdated.items.map((item) => item.id),
		[2, 3],
	);
	assert.equal(backdated.cursor, '2026-12-14');
	assert.deepEqual(again.items, []);
});

test('Membership Application Accepted reports a second acceptance on the same day', () => {
	const options = pollEvents.EVENTS.applicationAccepted;
	const first = nextPollState(
		[{ id: 1, application_was_accepted_at: '2026-12-14' }],
		'application_was_accepted_at',
		'2026-12-13',
		[],
		options,
	);
	const second = nextPollState(
		[
			{ id: 1, application_was_accepted_at: '2026-12-14' },
			{ id: 2, application_was_accepted_at: '2026-12-14' },
		],
		'application_was_accepted_at',
		first.cursor,
		first.seen,
		options,
	);

	assert.deepEqual(
		second.items.map((item) => item.id),
		[2],
	);
});
