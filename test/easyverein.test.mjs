import assert from 'node:assert/strict';
import test from 'node:test';

import generic from '../dist/nodes/EasyVerein/GenericFunctions.js';
import pollEvents from '../dist/nodes/EasyVereinTrigger/pollEvents.js';
import credentials from '../dist/credentials/EasyVereinApi.credentials.js';

const { apiRequestAllItems, filtersToQuery } = generic;
const { fetchSince } = pollEvents;

/** Fake n8n context that serves the given pages and records every request. */
function fakeContext(pages) {
	const requests = [];
	return {
		requests,
		getCredentials: async () => ({ host: 'https://example.test/' }),
		getNode: () => ({ name: 'easyVerein' }),
		helpers: {
			httpRequestWithAuthentication: async (_name, options) => {
				requests.push(options);
				return pages[options.qs.page - 1];
			},
		},
	};
}

const pages = [
	{ results: [{ id: 1, created_at: 'a' }, { id: 2, created_at: 'b' }], next: 'x' },
	{ results: [{ id: 3, created_at: 'c' }], next: null },
];

test('apiRequestAllItems follows pages on the configured host', async () => {
	const context = fakeContext(pages);

	const items = await apiRequestAllItems.call(context, 'member', { search: 'a' });

	assert.deepEqual(items.map((item) => item.id), [1, 2, 3]);
	assert.equal(context.requests[0].url, 'https://example.test/api/v3.0/member');
	assert.deepEqual(context.requests.map((request) => request.qs.page), [1, 2]);
});

test('apiRequestAllItems stops at the limit', async () => {
	const context = fakeContext(pages);

	const items = await apiRequestAllItems.call(context, 'member', {}, 2);

	assert.equal(items.length, 2);
	assert.equal(context.requests.length, 1);
});

test('filtersToQuery maps name/value pairs', () => {
	assert.deepEqual(filtersToQuery({ filter: [{ name: 'search', value: 'x' }] }), { search: 'x' });
	assert.deepEqual(filtersToQuery({}), {});
});

test('fetchSince returns the newest timestamp as the new cursor', async () => {
	const context = fakeContext(pages);

	const result = await fetchSince.call(context, 'newMember', '2026-01-01T00:00:00+01:00');

	assert.equal(result.cursor, 'c');
	assert.equal(context.requests[0].qs.created_at__gt, '2026-01-01T00:00:00+01:00');
	assert.equal(context.requests[0].qs.ordering, 'created_at');
	assert.equal(context.requests[0].qs.is_application, false);
});

test('fetchSince keeps the cursor when nothing is new', async () => {
	const context = fakeContext([{ results: [], next: null }]);

	const result = await fetchSince.call(context, 'memberUpdated', 'old');

	assert.deepEqual(result, { items: [], cursor: 'old' });
});

test('fetchSince fails loudly when the timestamp field is missing', async () => {
	const context = fakeContext([{ results: [{ id: 1 }], next: null }]);

	await assert.rejects(() => fetchSince.call(context, 'newMember', 'old'), /created_at/);
});

test('preAuthentication logs in and strips the trailing slash of the host', async () => {
	const requests = [];
	const helper = {
		helpers: {
			httpRequest: async (options) => {
				requests.push(options);
				return { token: 'abc' };
			},
		},
	};

	const result = await new credentials.EasyVereinApi().preAuthentication.call(helper, {
		host: 'https://example.test/',
		username: 'ORG_user',
		password: 'secret',
	});

	assert.deepEqual(result, { token: 'abc' });
	assert.equal(requests[0].url, 'https://example.test/api/v3.0/get-token/');
	assert.deepEqual(requests[0].body, { username: 'ORG_user', password: 'secret' });
});

test('preAuthentication rejects users that need two-factor authentication', async () => {
	const helper = { helpers: { httpRequest: async () => ({ needs_two_fa: true }) } };

	await assert.rejects(
		() =>
			new credentials.EasyVereinApi().preAuthentication.call(helper, { host: 'https://h.test' }),
		/two-factor/,
	);
});
