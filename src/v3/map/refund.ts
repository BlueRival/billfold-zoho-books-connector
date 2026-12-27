// Maps the refunds of credit notes, payments of customers, vendor credits and payments to vendors to unified
// refunds, and back. Written from (read 2026-12-27) the refunds in https://www.zoho.com/books/api/v3/ under
// credit-notes/, customer-payments/, vendor-credits/ and vendor-payments/:
// - a refund is a part of the one record that it pays back, and takes its contact and currency from it. So its
//   unified id names both;
// - each kind has a name of its own for the account of the money. Not every example of an answer shows it;
// - an answer has one refund under its name, or a list of them, depending on the kind and the call;
// - a list has the amount as `amount_fcy`, in the currency of the record;
// - a refund has no status and no times.

import type {
  CurrencyCode,
  RefundCreate,
  VendorRefundCreate,
} from '@billfold/server';
import { z } from 'zod';
import type { Source } from '../reads';
import { amountTo, amountsIn } from './amount';
import { given, numberTo } from './body';
import type { Body } from './body';
import { Id, Key, Num, Raw, Text, present } from './common';

/** One kind of record that can be paid back. */
export interface Kind {
  /** What the unified id of its refunds starts with. */
  readonly prefix: 'credit' | 'payment';
  readonly document:
    'credit_note' | 'payment' | 'vendor_credit' | 'bill_payment';
  /** The record that is paid back. */
  readonly parent: Source;
  /** The name of its contact. */
  readonly contact: string;
  /** The names of one refund, of a list of them, of the id and of the account. */
  readonly root: string;
  readonly list: string;
  readonly id: string;
  readonly account: string;
}

const Entry = z.object({
  date: z.string(),
  amount: Num,
  amount_fcy: Num,
  exchange_rate: Num,
  reference_number: Text,
  description: Text,
});

/** The refunds that an answer has, whatever it has them under. */
export const entriesOf = ({ root, list }: Kind, answer: Raw): readonly Raw[] =>
  [answer[root], answer[list]].flat().flatMap(entry => {
    const { data } = Raw.safeParse(entry);
    return data === undefined ? [] : [data];
  });

export const entryId = ({ id }: Kind, entry: Raw): string | undefined =>
  Id.safeParse(entry[id]).data;

/** A refund, and the record that it pays back. */
export interface Pair {
  readonly entry: Raw;
  readonly parent: Raw;
}

/** The ids that make up the unified one, or nothing when one is missing. */
function idsOf(kind: Kind, { entry, parent }: Pair) {
  const own = entryId(kind, entry);
  const { data: documentId } = Id.safeParse(parent[kind.parent.id]);
  return own === undefined || documentId === undefined
    ? undefined
    : { id: `${kind.prefix}:${documentId}:${own}`, documentId };
}

/** The fields of the unified refund. */
export function refundFrom(
  kind: Kind,
  pair: Pair,
  currency: CurrencyCode | undefined,
): object {
  const { data: read } = Entry.safeParse(pair.entry);
  const ids = idsOf(kind, pair);
  if (read === undefined || ids === undefined || currency === undefined) {
    return {};
  }
  const { id, documentId } = ids;
  const amount = amountsIn(currency)(read.amount ?? read.amount_fcy);
  return present({
    id,
    contactId: Key.parse(pair.parent[kind.contact]),
    date: read.date,
    status: 'posted',
    currency,
    exchangeRate: read.exchange_rate,
    amount,
    accountId: Key.parse(pair.entry[kind.account]),
    reference: read.reference_number,
    memo: read.description,
    allocations: [{ documentType: kind.document, documentId, amount }],
    unallocated: 0,
  });
}

/** The body of a new refund. */
export const refundTo = (
  { account }: Kind,
  input: RefundCreate | VendorRefundCreate,
): Body =>
  given({
    date: input.date,
    amount: amountTo(input.amount, input.currency),
    exchange_rate: numberTo(input.exchangeRate),
    [account]: input.accountId,
    reference_number: input.reference,
    description: input.memo,
  });
