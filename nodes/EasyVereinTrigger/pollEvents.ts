import { NodeOperationError, type IDataObject, type IPollFunctions } from 'n8n-workflow';

import { apiRequestAllItems } from '../EasyVerein/GenericFunctions';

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

// shortcut: the cursor is the newest timestamp seen, so rows committed late with an older
// timestamp are missed; upgrade to webhooks if that matters.
export async function fetchSince(
	this: IPollFunctions,
	event: string,
	cursor: string,
): Promise<{ items: IDataObject[]; cursor: string }> {
	const { path, field, qs } = EVENTS[event];
	const items = await apiRequestAllItems.call(this, path, {
		...qs,
		[`${field}__gt`]: cursor,
		ordering: field,
	});
	if (items.length === 0) return { items, cursor };

	const newest = items[items.length - 1][field];
	if (typeof newest !== 'string') {
		throw new NodeOperationError(this.getNode(), `The easyVerein response has no "${field}" field`);
	}
	return { items, cursor: newest };
}
