# billfold-zoho-books-connector

The Zoho Books connector of Billfold, published to npm as `@billfold/zoho-books`. Its page is
https://bluerival.com/oss/billfold/zoho-books. The core is https://github.com/BlueRival/billfold, published as
`@billfold/server`; its `.agents/` folder holds the design, the connector contract and the unified model.

The connector is in work. The table says where each part goes; parts that are not there yet have an issue.

## What is where

| Path | What it holds |
|---|---|
| `src/index.ts` | `zohoBooks`, the one export: the `Connector` interface of core |
| `src/auth.ts`, `src/options.ts`, `src/centers.ts` | Sign-in, the settings of the app, and Zoho's data centers |
| `src/v3` | The adapter for one version of the API: one file per record type, and `map/` for the mappings |
| `test` | Unit tests, the contract suite of core on `test/fixtures`, and one test through `connect` |
| `test/live` | The client suite of core, and more checks, against a trial organization of Zoho Books |
| `test/real` | A run of the packed package |
| `.agents/decisions.md` | What is decided for Zoho Books, and what is not settled |
| `.agents/vendor.md` | Research notes on Zoho Books's API, with a source address per fact |

## Rules

- The connector contract and the unified model are settled in core. A change to them is made there first.
- Nothing that the connector returns carries Zoho Books's names, codes, messages or versions. What differs from other
  systems is a value in the capabilities, in accounting terms.
- The connector never does what core does: retries, rate limiting, refresh coordination, paging loops, computed reports,
  validation of its own answers.
- Never guess an API specific. Each mapping module names, at its top, the pages of the manual it was written from.
- No `any`, no `unknown`, no type assertion, no `!` after a value, no recursion, no comment that switches a check off.
  Data is read only, and expected outcomes are typed results, never throws.
- Tests come first, run without a network, and use mocks for every call to Zoho Books.
- No secret, token or real customer data anywhere. Fixtures use invented names and ids.
- ASCII characters only. Plain, direct English.
- The major and minor version are those of the core that the connector works with.

## Checks

`npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run typecheck:package`, `npm test`,
`npm run test:real`. `npm run test:live` needs a trial organization and is never part of CI.

## Read when

| Read | When |
|---|---|
| `.agents/decisions.md` | Before changing anything in `src` |
| `.agents/vendor.md` | Before writing code against Zoho Books's API |
| `.agents/change-code.md` | Changing code |
| `.agents/fix-bug.md` | Fixing a bug |
| `.agents/release.md` | Making or checking a release |
