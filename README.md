# n8n-nodes-easyverein

n8n community node for [easyVerein](https://easyverein.com), the club management software. Uses the easyVerein REST API v3.0.

## Installation

Self-hosted n8n: go to Settings > Community Nodes > Install and enter `n8n-nodes-easyverein` (owner or admin only, see the [n8n docs](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation)).

n8n Cloud: the node is verified by n8n. Search for "easyVerein" in the nodes panel and install it from there.

We develop and test against n8n 2.x and 3.x.

## Credentials

You need an easyVerein API key. Create it in easyVerein under Settings > API for an admin group. The key gets the permissions of that group, so pick one that only has access to what your workflows need. Then create an "easyVerein API" credential in n8n and paste the key.

API keys are valid for 30 days. From day 15 on, easyVerein offers to renew them and the node does that on its own, n8n saves the new key in the credential. So as long as a workflow using the credential runs at least once in that window (an active easyVerein Trigger always does), you don't have to do anything. If nothing ran for 30 days the key is gone and you need a new one.

In rare cases two executions try to renew at the same time and one of them fails. The next run works again.

## Operations

| Resource | Operations |
|---|---|
| Member | Get Many, Get, Create, Update, Accept Application |
| Contact Detail | Get Many, Get, Create, Update |
| Member Group | Get Many, Get |
| Member Group Assignment | Get Many, Create, Update, Delete, Remove Member From Group |
| Custom Field | Get Many |
| Member Custom Field | Get Many, Set |
| Event | Get Many, Get |
| Participation | Get Many, Create |
| Invoice | Get Many, Get, Create |
| Booking | Get Many, Create |
| Task | Get Many, Create |
| Custom API Call | GET, POST, PATCH, DELETE on any path below `/api/v3.0/` |

Required fields on create have their own inputs: member (contact detail ID, email/username), contact detail (first and family name), group assignment (member and group ID), participation (event and contact detail ID), task (name), booking (receiver, date, amount) and invoice (receiver or contact detail, items). Everything else goes into the JSON field, using the field names from the API docs.

A few operations in detail:

- *Accept Application* accepts a membership application like the button in the member profile. easyVerein assigns the membership number.
- *Remove Member From Group* takes the member and the group, not the assignment. A member is in a group at most once, so it deletes that assignment, or does nothing if there is none (`deleted: false`). To keep the history, set an end date with *Update* instead.
- *Set* on Member Custom Field changes the member's value of that field, or creates it if the member has none. Dates go in as `YYYY-MM-DD`.

An invoice is created together with its items, the total price is the sum of the items. It stays a draft unless you switch off "Draft". Choose a "Kind": without one easyVerein creates an expense, not a revenue.

Get and Get Many return a reduced set of fields by default. Switch off "Simplify" to get everything, or list the fields you want in "Fields", e.g. `membership_number,email_or_user_name,contact_details{first_name,family_name}`. Related records (like the contact detail of a member) come back as an API URL unless you expand them like that.

Wherever an ID is expected you can also paste the API URL of the record, so a related field like `contact_details` can go straight into Contact Detail > Get.

Get Many has an input for the common filters of each resource (for example member group, join date or search). Any other query parameter of the API can be added under "Additional Filters", e.g. `updated_at__gt` or `ordering`.

easyVerein allows 100 requests per minute. If you hit the limit the node waits and retries (up to three times).

## Trigger

The easyVerein Trigger polls for:

| Event | Fires when |
|---|---|
| New Member | a member is created directly, without an application |
| Member Updated | a field of the member changes |
| New Membership Application | an application comes in |
| Membership Application Accepted | an application is accepted |
| Resignation Entered | a leaving date is entered or changed, once per member and date |
| Member Left | a member's leaving date is reached |
| New Event Registration | someone registers for an event |
| Record Updated | a contact detail, event, invoice, booking, custom field value, group assignment or participation is created or changed |

It starts reporting after the workflow is activated, the first poll only sets the starting point. Records that show up a few minutes late (imports for example) are still picked up, duplicates are filtered out.

*Membership Application Accepted* and *Member Left* work with dates, not times, so a daily poll is enough. *Member Left* reports leaving dates up to seven days back, in case someone enters a leaving date after the fact. *Resignation Entered* reports each leaving date of a member once, also if it is withdrawn and entered again later.

Deleted records are not reported. Changes to a member's contact details or groups don't change the member itself, so they don't fire *Member Updated*; use *Record Updated* for those. After an address change easyVerein updates the contact detail once more a moment later, so *Record Updated* can report it twice. Bulk changes to thousands of records make the next poll slow.

## Example workflows

The [`examples`](examples) folder has workflows you can import (in n8n: Workflows > Import from File). Each one has a description at the top and a note at every step. Nodes named "Extend here" do nothing, they mark where your own logic or another system comes in.

| File | What it does |
|---|---|
| [01-application-creates-call-task](examples/01-application-creates-call-task.json) | A new membership application creates the task "Neumitglied anrufen" in easyVerein, with an open end for more setup steps |
| [02-extra-form-for-event-participants](examples/02-extra-form-for-event-participants.json) | Sends a form link to the participants of an event who are not members |
| [03-prospects-become-members](examples/03-prospects-become-members.json) | Compares prospects from any source (sheet, CRM) with applications and new members in easyVerein |
| [04-waiting-list-moves-up](examples/04-waiting-list-moves-up.json) | On the day a member leaves, the waiting list of each of the member's groups moves up: one invitation per freed place |

After importing, select your easyVerein credential in every easyVerein node. The examples work with version 0.1.4 or newer.

### Ready-made workflows in German

The workflows in [`examples/de`](examples/de) solve one task each and are meant to be used as they are. The description at the top says what to set up. They need version 0.2.0 or newer.

| File | What it does |
|---|---|
| [01-terminerinnerung](examples/de/01-terminerinnerung.json) | Two days before an event, emails a reminder to everyone who registered and asks invited people without an answer to reply |
| [02-wiederkehrende-aufgaben](examples/de/02-wiederkehrende-aufgaben.json) | Creates recurring tasks like the tax return or the general meeting in easyVerein ahead of their due date, without duplicates |
| [03-rechnung-aus-dem-postfach](examples/de/03-rechnung-aus-dem-postfach.json) | Turns PDF invoices sent to a mailbox into draft receipts with the PDF attached. Fills in amount, date and number if they are unambiguous in the PDF |

## Support

support@easyverein.com. API docs: https://easyverein.com/api/documentation/

## Development

```bash
npm install
npm run lint
npm test
npm run dev   # local n8n on http://localhost:5678 with the node loaded
```

To release, run `npm run release`. It bumps the version, updates the changelog, tags and pushes, and the GitHub workflow publishes to npm. For the very first release the workflow needs an npm token in the `NPM_TOKEN` secret. After that, switch to trusted publishing in the package settings on npmjs.com and remove the secret.

## License

[MIT](LICENSE)
