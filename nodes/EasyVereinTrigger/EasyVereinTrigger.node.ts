import {
	NodeConnectionTypes,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type IPollFunctions,
} from 'n8n-workflow';

import { apiRequestAllItems } from '../EasyVerein/GenericFunctions';
import { EVENTS, fetchSince } from './pollEvents';

export class EasyVereinTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'easyVerein Trigger',
		name: 'easyVereinTrigger',
		icon: { light: 'file:easyverein.svg', dark: 'file:easyverein.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when something happens in easyVerein (polling)',
		polling: true,
		defaults: { name: 'easyVerein Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'easyVereinApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				options: Object.entries(EVENTS).map(([value, { name }]) => ({ name, value })),
				default: 'newMember',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as string;
		const state = this.getWorkflowStaticData('node') as { cursor?: string };

		if (this.getMode() === 'manual') {
			const { path, field, qs } = EVENTS[event];
			const latest = await apiRequestAllItems.call(this, path, { ...qs, ordering: `-${field}` }, 1);
			return latest.length ? [this.helpers.returnJsonArray(latest)] : null;
		}

		if (!state.cursor) {
			// Only report events from now on, never the existing history.
			state.cursor = new Date().toISOString();
			return null;
		}

		const result = await fetchSince.call(this, event, state.cursor);
		state.cursor = result.cursor;
		return result.items.length ? [this.helpers.returnJsonArray(result.items)] : null;
	}
}
