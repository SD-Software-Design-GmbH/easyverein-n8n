# n8n-nodes-easyverein

[n8n](https://n8n.io) community node for [easyVerein](https://easyverein.com), the club and association management software. It uses the easyVerein REST API **v3.0**.

## Installation

On a self-hosted n8n instance, an owner or admin installs the node under **Settings → Community Nodes → Install** with the package name `n8n-nodes-easyverein` (see the [n8n installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation)). Community nodes must be enabled on the instance, which is the default.

On n8n Cloud, the node is available once n8n has verified it.

Developed and tested with n8n 2.x.

## Credentials

The node uses an easyVerein API key and renews it by itself.

1. In easyVerein, go to **Settings → API**, pick the admin group (Administratorgruppe) the key belongs to and generate a key. The key has exactly the permissions of that group, so use one with only the modules your workflows need.
2. In n8n, create an *easyVerein API* credential and paste the key.

easyVerein API keys are valid for 30 days and can be renewed from day 15 on. easyVerein announces this in its responses; the node then renews the key and n8n stores the new one in the credential. This needs at least one execution with this credential between day 15 and day 30, which any regularly running workflow or active trigger provides. If no workflow ran for 30 days, the key has expired: create a new one and enter it in the credential. If two executions happen to renew the key at the same moment, one of them may fail once; the next one works again.

Deleting the key in easyVerein ends the connection immediately. If easyVerein rejects the key, the node says so and explains how to create a new one.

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
| Custom API Call | GET, POST, PATCH or DELETE below `/api/v3.0/` |

- *Create* asks for the required fields directly (member: contact detail ID and email or username; contact detail: first and family name; member group assignment: member ID and member group ID). Any other field goes into *Additional Fields (JSON)*, *Update* takes *Update Fields (JSON)*. Field names are the ones from the easyVerein API documentation.
- *Get* and *Get Many* return at most 10 of the most useful fields while *Simplify* is on (default). Turn it off for the full record.
- *Get Many* accepts filters as name/value pairs, for example `search`, `updated_at__gt` or `ordering`.
- *Delete* returns `{"deleted": true}`.
- When easyVerein answers *429 Too Many Requests* (100 requests per minute), the node waits as told by `Retry-After` and tries again, up to three times.

## Trigger

The *easyVerein Trigger* polls the API. It only reports events that happen after the workflow was activated.

- New Member
- Member Updated
- New Membership Application
- New Event Registration

Each poll re-reads the last 10 minutes and skips what it already reported, so records that are saved up to 10 minutes late (e.g. by imports) are still reported, and nothing is reported twice.

After activation, the first polling interval only records the starting point; events from that interval are not reported.

Limits: polling is not instant, and deletions are not reported. A bulk change of thousands of records makes the next poll long, because it reads all of them. A member whose application is accepted later triggers *Member Updated*, not *New Member*.

## Examples

- **Welcome new members:** *easyVerein Trigger* (New Member) → *Send Email* or *Slack* with the member's name and email.
- **Form to membership:** a *Form Trigger* or *Webhook* → *easyVerein* Contact Detail → Create (first and family name, email in *Additional Fields*) → *easyVerein* Member → Create with the new contact detail's ID → *easyVerein* Member Group Assignment → Create.
- **Event registrations in a spreadsheet:** *easyVerein Trigger* (New Event Registration) → *Google Sheets* Append Row.
- **Weekly report:** *Schedule Trigger* → *easyVerein* Member → Get Many with the filter `join_date__gte` → *Send Email*.

## Support

Questions about the node or the easyVerein API: [support@easyverein.com](mailto:support@easyverein.com). The API documentation is at [easyverein.com/api/documentation](https://easyverein.com/api/documentation/).

## Development

```bash
npm install
npm run lint
npm test
npm run dev
```

`npm run dev` starts a local n8n at http://localhost:5678 with this node loaded.

Releases: run `npm run release` locally. It lints, builds, asks for the new version, updates `CHANGELOG.md`, commits, tags and pushes; the tag starts `.github/workflows/publish.yml`, which publishes to npm with provenance. The first release needs an npm access token in the repository secret `NPM_TOKEN`; afterwards, set up npm trusted publishing for this repository in the package settings on npmjs.com and delete the secret.

## License

[MIT](LICENSE)
