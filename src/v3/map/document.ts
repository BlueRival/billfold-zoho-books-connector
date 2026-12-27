// Maps invoices, credit notes, bills and vendor credits to unified documents. Written from (read 2026-12-27)
// the pages of the four under https://www.zoho.com/books/api/v3/: invoices, credit-notes, bills and
// vendor-credits.
// - The four have the same fields, apart from the names of the id, the number and the contact.
// - A heading and a subtotal are lines of their own category. They move nothing, so they are left out.
// - `item_total` is the amount of a line after its discount. For a bill the page has an
//   `item_total_inclusive_of_tax` beside it, so `item_total` is without tax. A price that includes tax does
//   not go with it, and is left out.
// - Shipping, an adjustment and a discount of the whole document are amounts of the document. Each is read as
//   a line without an id. What is left between the total and all of these is that discount.
// - The status says whether a document is a draft or void. Otherwise it is open while something is due.
// - The amounts of a credit are above zero.
// - The rate turns the currency of the document into the one of the organization: "if base currency is USD
//   and invoice currency is EUR, set the EUR to USD exchange rate (e.g., 1.18)".

import { CurrencyCode } from '@billfold/server';
import type { DocumentStatus } from '@billfold/server';
import { z } from 'zod';
import { amountsIn, sum } from './amount';
import type { Amount } from './amount';
import {
  Id,
  Key,
  Num,
  Text,
  Time,
  Times,
  metaOf,
  named,
  present,
} from './common';
import { Tags, trackingOf } from './tracking';

const Line = z.object({
  line_item_id: Key,
  item_id: Key,
  account_id: Key,
  name: Text,
  description: Text,
  rate: Num,
  quantity: Num,
  discount: Text,
  item_total: Num,
  item_total_inclusive_of_tax: Num,
  tax_id: Key,
  tags: Tags,
  line_item_category: Text,
});
type Line = z.infer<typeof Line>;

/** Where a credit was used. The names in the API differ, and both have an amount and a date. */
const Use = z.object({
  invoice_id: Key,
  bill_id: Key,
  amount: Num,
  credited_amount: Num,
  date: Text,
});
export type Use = z.infer<typeof Use>;
export const Uses = z.array(Use).readonly().nullish();

const Tax = z.object({ tax_amount: Num });

export const Document = z.object({
  id: Id,
  ...Times,
  // A credit note has this name for the time of the last change.
  updated_time: Time,
  number: Text,
  contact: Id,
  status: z.string(),
  date: z.string(),
  due_date: Text,
  reference_number: Text,
  notes: Text,
  currency_code: CurrencyCode,
  exchange_rate: Num,
  is_inclusive_tax: z.boolean().nullish(),
  line_items: z.array(Line).readonly(),
  shipping_charge: Num,
  adjustment: Num,
  adjustment_description: Text,
  tax_total: Num,
  taxes: z.array(Tax).readonly().nullish(),
  total: Num,
  balance: Num,
  bills_credited: Uses,
});
export type Document = z.infer<typeof Document>;

/** The names that one type of document has for the fields that differ. */
export interface Names {
  readonly id: string;
  readonly number: string;
  readonly contact: string;
}

export const documentOf = (names: Names) => named({ ...names }, Document);

const LIVE = [
  'sent',
  'viewed',
  'overdue',
  'unpaid',
  'partially_paid',
  'paid',
  'open',
  'closed',
];

/** The unified status, or nothing when the status is not known. */
function statusOf(status: string, balance: number): DocumentStatus | undefined {
  if (status === 'draft' || status === 'void') {
    return status;
  }
  if (!LIVE.includes(status)) {
    return undefined;
  }
  return balance === 0 ? 'closed' : 'open';
}

/** A line as the unified one. */
const lineFrom =
  (amount: Amount, isInclusive: boolean) =>
  (line: Line): object => {
    const {
      discount,
      item_total: net,
      item_total_inclusive_of_tax: all,
    } = line;
    return present({
      id: line.line_item_id,
      description: line.description ?? line.name,
      itemId: line.item_id,
      accountId: line.account_id,
      quantity: line.quantity,
      unitPrice: isInclusive ? undefined : line.rate,
      discountPercent:
        discount?.endsWith('%') === true ? discount.slice(0, -1) : undefined,
      amount: amount(net),
      taxRateId: line.tax_id,
      taxAmount:
        line.tax_id === undefined || all === undefined
          ? undefined
          : amount(all) - amount(net),
      tracking: trackingOf(line.tags),
    });
  };

/** An amount of the whole document as a line, or nothing when it is zero. */
const extraLine = (description: string, amount: number): readonly object[] =>
  amount === 0 ? [] : [{ description, amount, tracking: [] }];

/** The lines that move money. A heading and a subtotal do not. */
const linesOf = ({ line_items: lines }: Document): readonly Line[] =>
  lines.filter(
    ({ line_item_category: category }) =>
      category === undefined || category === 'line_item',
  );

const taxOf = ({ tax_total: tax, taxes }: Document, amount: Amount): number =>
  tax === undefined
    ? sum((taxes ?? []).map(({ tax_amount: part }) => amount(part)))
    : amount(tax);

/** The amounts of the whole document as lines, and what is left to the total. */
function extrasOf(
  document: Document,
  amount: Amount,
  net: number,
): readonly object[] {
  const shipping = amount(document.shipping_charge);
  const adjustment = amount(document.adjustment);
  return [
    ...extraLine('Shipping', shipping),
    ...extraLine(document.adjustment_description ?? 'Adjustment', adjustment),
    ...extraLine('Discount', net - shipping - adjustment),
  ];
}

/** The amounts of the document, which always agree with each other. */
function amountFields(document: Document): object {
  const amount = amountsIn(document.currency_code);
  const lines = linesOf(document);
  const taxTotal = taxOf(document, amount);
  const total = amount(document.total);
  const subtotal = total - taxTotal;
  const listed = sum(lines.map(({ item_total: net }) => amount(net)));
  const isTaxed = lines.some(({ tax_id: rate }) => rate !== undefined);
  const isInclusive = document.is_inclusive_tax === true;
  return {
    taxMode: isTaxed || taxTotal !== 0 ? 'exclusive' : 'none',
    lines: [
      ...lines.map(line => lineFrom(amount, isInclusive)(line)),
      ...extrasOf(document, amount, subtotal - listed),
    ],
    subtotal,
    taxTotal,
    total,
  };
}

/** The fields of the unified document, without what a credit was used for. */
export function documentFrom(document: Document): object {
  const balance = amountsIn(document.currency_code)(document.balance);
  const { last_modified_time: changed, updated_time: updated } = document;
  return present({
    ...metaOf({ ...document, last_modified_time: changed ?? updated }),
    number: document.number,
    contactId: document.contact,
    issueDate: document.date,
    status: statusOf(document.status, balance),
    currency: document.currency_code,
    exchangeRate: document.exchange_rate,
    reference: document.reference_number,
    memo: document.notes,
    ...amountFields(document),
    balance,
  });
}

/** What a credit was used for. */
export const usesFrom = (
  uses: z.infer<typeof Uses>,
  currency: CurrencyCode,
): readonly object[] =>
  (uses ?? []).map(use =>
    present({
      documentId: use.invoice_id ?? use.bill_id,
      amount: amountsIn(currency)(use.credited_amount ?? use.amount),
      date: use.date,
    }),
  );
