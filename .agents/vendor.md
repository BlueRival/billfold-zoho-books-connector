# Zoho Books API (fact sheet)

Official pages, read on 2026-12-27. Each is under `https://www.zoho.com/books/api/v3/`, and its name is in the last column or in
brackets.

## Sign-in (oauth)

- OAuth 2.0 with an authorization code. Page: `{accounts}/oauth/v2/auth` with `client_id`, `response_type=code`, `redirect_uri`,
  `scope` (with commas), `access_type=offline`, `state` and `prompt=consent`. PKCE is not named.
- The code works once and for 2 minutes. The callback has `code`, `location` and `accounts-server`.
- Token: `POST {accounts}/oauth/v2/token`. The parameters go in the query, not in the body. The answer has `access_token`,
  `refresh_token`, `api_domain`, `token_type` and `expires_in`.
- An access token lives an hour. A refresh token lives until it is revoked, and a refresh gives no new one. A user has at most 20
  refresh tokens, a refresh token at most 15 access tokens, and 10 new ones in 10 minutes. Over that: "Access Denied".
- Revoke: `POST {accounts}/oauth/v2/token/revoke?token=`.
- Errors: `invalid_code`, `invalid_client`, `invalid_client_secret`, `invalid_redirect_uri`, `access_denied`. Their status is not
  stated.
- Scopes: `ZohoBooks.<part>.CREATE`, `UPDATE`, `READ`, `DELETE` or `ALL`.
- A client works in the data center where it was registered, or in all with Multi DC.
- The sign-in services are at https://www.zoho.com/accounts/protocol/oauth/multi-dc.html and
  https://accounts.zoho.com/oauth/serverinfo, and the addresses of the API in (introduction).

## Calls (introduction, pagination, errors)

- `{api_domain}/books/v3`, with `organization_id` in the query. Header `Authorization: Zoho-oauthtoken <token>`. Bodies are JSON.
- Answers: `{ code, message, <name>: ... }`. `code` 0 is a success. Statuses: 200, 201, 400, 401, 404, 405, 429, 500.
- Limits for an organization: 100 calls a minute (code 44); 5 at once in the free plan and 10 in others (code 1070); 1,000, 2,000,
  5,000 or 10,000 a day by plan (code 45).
- Lists: `page`, `per_page` (at most 200), and `page_context.has_more_page`, which some examples lack.
- Ids are numbers in some examples and text in others. An empty text is sometimes `" "`. Times look like `2013-11-18T02:17:40-0800`.
- No key against a second create, no version of a record, no list of deleted records, no reports.

## Records

| Record | Path | List filter by time | Page |
|---|---|---|---|
| Organization | `organizations` | - | organizations |
| Currency | `settings/currencies` | no | currency |
| Account | `chartofaccounts`, with `/{id}/active` and `/inactive` | yes | chart-of-accounts |
| Transactions of an account | `chartofaccounts/accounttransactions` | by date | chart-of-accounts |
| Contact | `contacts`, with `/{id}/active` and `/inactive` | no | contacts |
| Item | `items`, with `/{id}/active` and `/inactive` | no | items |
| Tax and group of taxes | `settings/taxes` | no | taxes |
| Reporting tag and its options | `reportingtags`, `reportingtags/options?tag_id=` | no | reporting-tags |
| Invoice | `invoices`, with `/{id}/status/sent`, `void`, `draft` | yes | invoices |
| Credit note | `creditnotes`, with `/{id}/status/open`, `void`, `draft` and `/{id}/invoices` | yes | credit-notes |
| Bill | `bills`, with `/{id}/status/open`, `void` | yes | bills |
| Vendor credit | `vendorcredits`, with `/{id}/status/open`, `void` | yes | vendor-credits |
| Customer payment | `customerpayments` | no | customer-payments |
| Vendor payment | `vendorpayments` | yes | vendor-payments |
| Journal | `journals`, with `/{id}/status/publish` | yes | journals |
| Journal of a transaction | `transactions/{id}/journals?entity_type=` | - | journals |
