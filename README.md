# n8n-nodes-easyverein

[n8n](https://n8n.io) community node for [easyVerein](https://easyverein.com), the club and association management software. It uses the easyVerein REST API **v3.0**.

## Installation

Follow the [n8n community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) and install `n8n-nodes-easyverein`.

## Credentials

The node logs in with a username and password and keeps the session token itself. n8n requests a new token automatically when the old one expires (easyVerein tokens last 30 days).

1. In easyVerein, create a **dedicated API user** for n8n.
2. Give it a permission group with only the modules your workflows need.
3. **Do not enable two-factor authentication** for this user. The login cannot be completed automatically with it, and the credential test fails with a clear message.
4. In n8n, create an *easyVerein API* credential:
   - **Host**: `https://easyverein.com` (change it only if your organization uses another host)
   - **Username**: `ORGANIZATIONSHORT_username`
   - **Password**: the password of the API user

Note: easyVerein counts every login, successful or not. After 5 logins of the same user from the same IP address within 10 seconds it pauses logins from that IP for 30 minutes. The node logs in only when the token is missing or expired (about once every 30 days), but many executions hitting an expired token at the same moment can trigger this pause. The node then reports it with a clear message. The host must use `https://`.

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

## Development

```bash
npm install
npm run lint
npm test
```

Releases are published from GitHub Actions with npm provenance (`.github/workflows/publish.yml`): push a version tag after setting up npm trusted publishing for this repository.

## License

[MIT](LICENSE)
