# @billfold/zoho-books

<img src="https://bluerival.com/oss/billfold/_assets/_mascot/icon_center_300.png" alt="The Billfold emperor penguin" width="180" align="right">

[![Release](https://github.com/BlueRival/billfold-zoho-books-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/billfold-zoho-books-connector/actions/workflows/release.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/billfold-zoho-books-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/billfold-zoho-books-connector)

**Reads and writes the books of a Zoho Books organization through the one interface of Billfold.**

[Documentation](https://bluerival.com/oss/billfold/zoho-books) | [Change log](https://github.com/BlueRival/billfold-zoho-books-connector/blob/main/CHANGELOG.md)

This is the Zoho Books connector for [Billfold](https://bluerival.com/oss/billfold). **It is in work, and it is not on npm yet.**
It was written from Zoho's published manual and tested with mocked answers only. It is released once a trial organization has answered
what the documentation leaves out. Billfold is not affiliated with or endorsed by Zoho.

- **One export:** the package gives you `zohoBooks`, which you pass to the functions of `@billfold/server`.
- **Several organizations:** one sign-in reaches every organization of the user, in any of 8 data centers of Zoho.
- **Typed:** ships its types, for `import` and for `require`.

<br clear="right">

## Install

```sh
npm install @billfold/server @billfold/zoho-books
```

Node.js 22.18.0 or newer. The first two numbers of the version must match those of `@billfold/server`.

## Quick start

```ts
import { startSignIn } from '@billfold/server';
import { zohoBooks } from '@billfold/zoho-books';

const started = await startSignIn({
  connector: zohoBooks,
  options: { clientId: 'your client ID', clientSecret: 'your client secret' },
  access: 'read',
  redirectUri: 'https://app.test/callback',
  state: 'a value that ties the answer to this user',
});
if (started.ok) {
  console.log(started.value.url); // Send the user to this address.
}
```

## Register an app at Zoho

1. Sign in to the [Zoho developer console](https://accounts.zoho.com/developerconsole) and add a client of the type "Server-based
   Applications".
2. Add your host's sign-in callback URL as a redirect URI.
3. Copy the client ID and the client secret.
4. When your users are in other regions, turn on Multi DC for the client, under Settings.

## Settings

| Key            | What it is                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `clientId`     | The client ID from the developer console.                                                                                       |
| `clientSecret` | The client secret from the same page.                                                                                           |
| `dataCenter`   | Where the client was registered: `us`, `eu`, `in`, `au`, `jp`, `ca`, `sa` or `ae`. A user's own region is found at the sign-in. |

## Limits

Zoho allows an organization 100 calls a minute, and 1,000 to 10,000 calls a day, depending on its plan. Billfold keeps to the
limit of a minute and to 5 calls at once. A list of contacts, documents, payments or journals reads each record on its own, since
Zoho's lists leave out fields: a page of 100 invoices takes 101 calls and about a minute.

## Known gaps

- Zoho has no protection against making a record twice. When the answer to a create is lost, look for the record before you send it
  again.
- The line of an invoice names an item, and takes its account. Only an invoice has discounts on lines, and each is a percentage.
- The amount of a line is the quantity at the price, less the discount, and Zoho computes the tax. A line with another amount is
  refused.
- Shipping, an adjustment and a discount of the whole document are read as lines. New lines take their place.
- An invoice, a credit note and a journal can be drafts. A bill and a vendor credit are in the books as soon as they are made.
- A draft is deleted, not voided. A journal is deleted, since Zoho cannot void one.
- A payment is in the currency of its contact, and is for invoices or bills. It does not use credits, and does not change once it is
  made.
- A contact is a customer or a vendor. Its country is a name, and its tax number is not read.
- A new item has no stock. An item with stock is read, and its other fields can be changed.
- Tax rates and reporting tags are only read. A reporting tag for locations or projects is a custom one.
- A refund pays back one credit or one payment, with its whole amount, and in its currency. It cannot be changed.
- Lists of items, customer payments, refunds, tax rates and tags cannot be asked for what changed since a time.
- A ledger line has no tracking. A transaction in another currency takes one more call, for its amount in the home currency.
- The reports are computed from the ledger and the documents, on the accrual basis.
- China, the United Kingdom and Singapore are missing: Zoho does not state both addresses of those data centers.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-zoho-books-connector/blob/main/CONTRIBUTING.md) covers how to build and test the connector, how to open a pull request, who may
merge it and how a change is released.

## Security

Report a vulnerability privately as described in [SECURITY.md](https://github.com/BlueRival/billfold-zoho-books-connector/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/billfold-zoho-books-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/billfold-zoho-books-connector/blob/main/NOTICE).
