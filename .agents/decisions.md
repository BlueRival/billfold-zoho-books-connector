# Decisions for Zoho Books

The manual is at https://www.zoho.com/books/api/v3/. Each type of record has a page, for example
https://www.zoho.com/books/api/v3/invoices/. `vendor.md` holds the facts.

## Decided

- The connector uses the API of version 3. `organization_id` is in every call.
- The access token is sent as `Zoho-oauthtoken <token>`, as every example does, although a token says that it is of the type
  `Bearer`.
- The sign-in service of the user comes with the callback, and the address of the API with the token. Both are kept with the
  credentials. The app's secret and the tokens go only to addresses in `src/centers.ts`.
- Lists leave out fields, so each contact, document, payment and journal is read on its own, five at a time. One that is gone by then
  is left out.
- A change sends the whole record again, with the change in it. The manual does not say what happens to a field that is left out.
- A contact is a customer or a vendor. The names, the email address and the phone number are those of the primary contact person.
  The mobile number is read when there is no phone number, so clearing the phone clears both.
- An item with `inventory` is one with stock. The unified item cannot name the account of a stock, so none is made here.
- A tax and a group of taxes are both tax rates. Both are always active.
- A reporting tag is a tracking category: the class of the organization is `class`, and any other is `custom`.
- Headings and subtotals are left out of the lines. Shipping, an adjustment and what is left to the total are lines without an id.
- A document is open while something is due, and closed when nothing is.
- A document that comes back as a draft is put in the books with a second call, when it belongs there.
- A payment is made with the mode `others`, since the unified payment does not say how it was paid. A failed payment is void.
- A refund is a part of the credit note, payment, vendor credit or payment to a vendor that it pays back, so its id names both. The
  refunds of credits are listed first, and then those of payments, which need a call for each payment that may have one.
- The answer to a new refund of a payment is a list. The refunds of the payment are read first, and the one that was not there
  is the new one.
- A journal that waits for approval is a draft.
- The ledger is read account by account. The home amount of a transaction in another currency comes from the journal of that
  transaction. A type of transaction without a unified name is `other`.
- Reports are computed by core. The API has none.

## Not settled: each needs a real organization

1. The types of accounts beyond the 16 of the manual. It says "and more", and an account of another type makes the read fail.
2. What `fiscal_year_start_month` counts from. The example has 0, which is read as January.
3. Whether an item is read with `account_id`, `item_type` and the fields of its purchase. No example shows them.
4. Whether a list without `page_context` ends with a page that is not full.
5. Whether `item_total` is after the discount of the line, and without tax when the prices include it.
6. The names of the statuses of each document, beyond those that the manual lists as filters.
7. Whether a new bill, vendor credit or journal is in the books at once, and whether a new journal takes `status`.
8. Whether a change keeps the lines' ids, and whether a document can be changed after a payment.
9. Whether a customer payment is read with its account and its exchange rate.
10. Whether `debit_amount` and `credit_amount` of a transaction are in its own currency, and which `entity_type` each type of
    transaction has where its journal is read.
11. Whether the lines of a journal have the same amounts as the transactions of an account, when a document has several lines for
    one account.
12. The status that comes with code 1002, and the codes for a number or a name in use, for a record in use and for a locked period.
    Until they are known, each is `rejected` with the reason `other`.
13. Whether an answer with status 429 says how long to wait.
14. The status of an error of the sign-in service, and whether the end of a sign-in also ends its access tokens.
15. Whether an empty text clears a field, and an address of empty texts an address.
16. Whether the names of the scopes `settings`, `items`, `debitnotes` and `accountants` are enough for every call that is used.
17. Whether a deleted option of a tag is still in the list.
18. Whether a refund is read with its account and its exchange rate, and under which name each call answers it. The manual shows one
    refund in one place and a list in another, and both are read.
19. What a new tax needs outside the United States to reach the tax return, and which fields of a tax the list has. Until that is
    known, tax rates are not written.
20. The day on which a payment was used for a document after its own day. The pages of payments name none, so the aged reports are
    made for today only (issue 15).
