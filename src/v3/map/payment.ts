// Maps payments of customers and to vendors to unified payments, and back. Written from (read 2026-12-27)
// https://www.zoho.com/books/api/v3/customer-payments/ and .../vendor-payments/:
// - a payment of a customer has the code of its currency, and one to a vendor only the id;
// - a payment to a vendor names the account that paid. For one of a customer the argument `account_id` names
//   the account that got it, and no example of an answer shows it;
// - what is not used for a document is left of the amount after what was used and what was paid back. A
//   payment to a vendor has it as `balance`;
// - a payment is a success or a failure, and one that failed moved nothing, so it is void;
// - the way in which it was paid must be named, and the unified payment does not say it. `others` is one of
//   the values of the page.

import { CurrencyCode } from '@billfold/server';
import type { BillPaymentCreate, PaymentCreate } from '@billfold/server';
import { z } from 'zod';
import { amountTo, amountsIn, sum } from './amount';
import type { Amount } from './amount';
import { given, numberTo } from './body';
import type { Body } from './body';
import { Id, Key, Num, Text, Times, metaOf, present } from './common';

const Part = z.object({ invoice_id: Key, bill_id: Key, amount_applied: Num });

export const Paid = z.object({
  id: Id,
  ...Times,
  contact: Id,
  account: Key,
  status: Text,
  date: z.string(),
  amount: Num,
  amount_refunded: Num,
  balance: Num,
  currency_id: Key,
  currency_code: CurrencyCode.optional(),
  exchange_rate: Num,
  reference_number: Text,
  description: Text,
  invoices: z.array(Part).readonly().nullish(),
  bills: z.array(Part).readonly().nullish(),
});
export type Paid = z.infer<typeof Paid>;

/** The names of one side of the business. */
export interface PaidNames {
  readonly document: 'invoice' | 'bill';
  /** The names of the contact and the account in the API. */
  readonly contact: string;
  readonly account: string;
  /** The names of the list of documents, and of the id in it. */
  readonly parts: string;
  readonly partId: string;
}

/** What was used for which document. */
const partsOf = ({ invoices, bills }: Paid, amount: Amount) =>
  (invoices ?? bills ?? []).map(part => ({
    documentId: part.invoice_id ?? part.bill_id,
    amount: amount(part.amount_applied),
  }));

/** What was not used for a document. */
const restOf = (paid: Paid, amount: Amount): number =>
  paid.balance === undefined
    ? amount(paid.amount) -
      sum(partsOf(paid, amount).map(part => part.amount)) -
      amount(paid.amount_refunded)
    : amount(paid.balance);

/** The fields of the unified payment. */
export function paymentFrom(
  paid: Paid,
  currency: CurrencyCode | undefined,
  { document }: PaidNames,
): object {
  if (currency === undefined) {
    return {};
  }
  const amount = amountsIn(currency);
  const allocations = partsOf(paid, amount).map(part => ({
    documentType: document,
    ...part,
  }));
  return present({
    ...metaOf(paid),
    contactId: paid.contact,
    date: paid.date,
    status: paid.status === 'failure' ? 'void' : 'posted',
    currency,
    exchangeRate: paid.exchange_rate,
    amount: amount(paid.amount),
    accountId: paid.account,
    reference: paid.reference_number,
    memo: paid.description,
    allocations,
    unallocated: restOf(paid, amount),
  });
}

/** The body of a new payment. */
export const paidTo = (
  input: PaymentCreate | BillPaymentCreate,
  names: PaidNames,
): Body =>
  given({
    payment_mode: 'others',
    [names.contact]: input.contactId,
    [names.account]: input.accountId,
    date: input.date,
    amount: amountTo(input.amount, input.currency),
    exchange_rate: numberTo(input.exchangeRate),
    reference_number: input.reference,
    description: input.memo,
    [names.parts]: input.allocations.map(({ documentId, amount }) => ({
      [names.partId]: documentId,
      amount_applied: amountTo(amount, input.currency),
    })),
  });
