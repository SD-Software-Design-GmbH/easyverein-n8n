# n8n-nodes-easyverein

n8n community node for [easyVerein](https://easyverein.com), the club management software. Uses the easyVerein REST API v3.0.

## Installation

Self-hosted n8n: go to Settings > Community Nodes > Install and enter `n8n-nodes-easyverein` (owner or admin only, see the [n8n docs](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation)).

n8n Cloud: available once n8n has verified the node.

We develop and test against n8n 2.x.

## Credentials

You need an easyVerein API key. Create it in easyVerein under Settings > API for an admin group. The key gets the permissions of that group, so pick one that only has access to what your workflows need. Then create an "easyVerein API" credential in n8n and paste the key.

API keys are valid for 30 days. From day 15 on, easyVerein offers to renew them and the node does that on its own, n8n saves the new key in the credential. So as long as a workflow using the credential runs at least once in that window (an active trigger always does), you don't have to do anything. If nothing ran for 30 days the key is gone and you need a new one.

In rare cases two executions try to renew at the same time and one of them fails. The next run works again.

## Operations

| Resource | Operations |
|---|---|
| Member | Get Many, Get, Create, Update |
| Contact Detail | Get Many, Get, Create, Update |
| Member Group Assignment | Get Many, Create, Delete |
| Event | Get Many, Get |
| Participation | Get Many |
| Invoice | Get Many, Get, Create |
| Booking | Get Many, Create |
| Custom API Call | GET, POST, PATCH, DELETE on any path below `/api/v3.0/` |

Required fields on create have their own inputs: member (contact detail ID, email/username), contact detail (first and family name), group assignment (member and group ID), booking (receiver, date, amount) and invoice (receiver or contact detail, items). Everything else goes into the JSON field, using the field names from the API docs.

An invoice is created together with its items, the total price is the sum of the items. It stays a draft unless you switch off "Draft".

Get and Get Many return a reduced set of fields by default. Switch off "Simplify" to get everything, or list the fields you want in "Fields", e.g. `membership_number,email_or_user_name,contact_details{first_name,family_name}`. Related records (like the contact detail of a member) come back as an API URL unless you expand them like that.

Wherever an ID is expected you can also paste the API URL of the record, so a related field like `contact_details` can go straight into Contact Detail > Get.

Get Many has an input for the common filters of each resource (for example member group, join date or search). Any other query parameter of the API can be added under "Additional Filters", e.g. `updated_at__gt` or `ordering`.

easyVerein allows 100 requests per minute. If you hit the limit the node waits and retries (up to three times).

## Trigger

The easyVerein Trigger polls for:

- new members
- updated members
- new membership applications
- new event registrations

It starts reporting after the workflow is activated, the first poll only sets the starting point. Records that show up a few minutes late (imports for example) are still picked up, duplicates are filtered out.

Deleted records are not reported. When an application gets accepted you get "Member Updated", not "New Member". Bulk changes to thousands of members make the next poll slow.

## Example workflows

The [`examples`](examples) folder has workflows you can import (in n8n: Workflows > Import from File). Each one has a description at the top and a note at every step. Nodes named "Extend here" do nothing, they mark where your own logic or another system comes in.

| File | What it does |
|---|---|
| [01-application-creates-call-task](examples/01-application-creates-call-task.json) | A new membership application creates the task "Neumitglied anrufen" in easyVerein, with an open end for more setup steps |
| [02-extra-form-for-event-participants](examples/02-extra-form-for-event-participants.json) | Sends a form link to the participants of an event who are not members |
| [03-prospects-become-members](examples/03-prospects-become-members.json) | Compares prospects from any source (sheet, CRM) with applications and new members in easyVerein |
| [04-waiting-list-moves-up](examples/04-waiting-list-moves-up.json) | When a member leaves, the first person on your waiting list for the member's groups is invited |

After importing, select your easyVerein credential in every easyVerein node. The examples work with version 0.1.4 or newer.

## Support

support@easyverein.com. API docs: https://easyverein.com/api/documentation/

## Development

```bash
npm install
npm run lint
npm test
npm run dev   # local n8n on http://localhost:5678 with the node loaded
```

To release:

1. Collect the changes in `CHANGELOG.md` under `## [Unveröffentlicht]` (German, written for clubs, sections `Neu`, `Verbessert`, `Behoben`, `Entfernt`). Rename that heading to `## [x.y.z] - YYYY-MM-DD`, add a new empty `## [Unveröffentlicht]` above it and commit.
2. Run `npm version x.y.z` and `git push --follow-tags`.

The tag starts two workflows: `Publish` lints, builds and publishes to npm, `GitHub Release` creates the GitHub release with the notes of that version from `CHANGELOG.md`. easyVerein shows them in its public changelog. Don't use `npm run release` locally, it would overwrite `CHANGELOG.md` with commit messages (the script stays because the publish workflow calls it). Publishing needs trusted publishing on npmjs.com or an npm token in the `NPM_TOKEN` secret.

## License

[MIT](LICENSE)
