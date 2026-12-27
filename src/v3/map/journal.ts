// Maps journals and the transactions of an account. Written from (read 2026-12-27)
// https://www.zoho.com/books/api/v3/journals/ and .../chart-of-accounts/ ("List of transactions for an
// account"):
// - a journal is a draft or published. The filters name more statuses, for an organization in which journals
//   are approved. One that is not published yet is not in the books, so it is a draft;
// - the system numbers a journal in `entry_number`;
// - a line has an amount in the currency of the journal, and `bcy_amount` in the one of the organization;
// - a transaction of an account has its amount in its own currency only. The page does not say it, and a real
//   organization has to confirm it.

import { CurrencyCode } from '@billfold/server';
import type { JournalEntryUpdate, LedgerSource } from '@billfold/server';
import { z } from 'zod';
import { amountTo, amountsIn } from './amount';
import { given, numberTo } from './body';
import type { Body } from './body';
import { Id, Key, Num, Text, Times, metaOf, named, present } from './common';
import { Tags, tagsTo, trackingOf } from './tracking';

const Side = z.enum(['debit', 'credit']);

const Line = z.object({
  line_id: Key,
  account_id: Id,
  customer_id: Key,
  description: Text,
  debit_or_credit: Side,
  amount: Num,
  bcy_amount: Num,
  tax_id: Key,
  tags: Tags,
});

export const Journal = named(
  { id: 'journal_id' },
  z.object({
    id: Id,
    ...Times,
    entry_number: Text,
    notes: Text,
    journal_date: z.string(),
    currency_code: CurrencyCode,
    exchange_rate: Num,
    status: Text,
    line_items: z.array(Line).readonly(),
  }),
);
export type Journal = z.infer<typeof Journal>;

export function entryFrom(journal: Journal): object {
  const { currency_code: currency } = journal;
  const amount = amountsIn(currency);
  return present({
    ...metaOf(journal),
    number: journal.entry_number,
    date: journal.journal_date,
    currency,
    exchangeRate: journal.exchange_rate,
    memo: journal.notes,
    status: journal.status === 'published' ? 'posted' : 'draft',
    lines: journal.line_items.map(line =>
      present({
        id: line.line_id,
        accountId: line.account_id,
        side: line.debit_or_credit,
        amount: amount(line.amount),
        description: line.description,
        contactId: line.customer_id,
        taxRateId: line.tax_id,
        tracking: trackingOf(line.tags),
      }),
    ),
  });
}

export const entryTo = (
  { date, memo, exchangeRate, lines }: JournalEntryUpdate,
  currency: CurrencyCode,
): Body =>
  given({
    journal_date: date,
    notes: memo,
    exchange_rate: numberTo(exchangeRate),
    line_items: lines?.map(line =>
      given({
        account_id: line.accountId,
        debit_or_credit: line.side,
        amount: amountTo(line.amount, currency),
        description: line.description,
        customer_id: line.contactId,
        tax_id: line.taxRateId,
        tags: tagsTo(line.tracking),
      }),
    ),
  });

/** One debit or credit of an account. */
export const Posting = z.object({
  categorized_transaction_id: Id,
  transaction_type: z.string(),
  transaction_id: Id,
  transaction_date: z.string(),
  account_id: Id,
  customer_id: Key,
  description: Text,
  currency_code: CurrencyCode,
  debit_or_credit: Side,
  debit_amount: Num,
  credit_amount: Num,
});
export type Posting = z.infer<typeof Posting>;

/** The journal of one transaction, which has the amounts in the currency of the organization. */
export const View = z.object({
  journal: z.object({ line_items: z.array(Line).readonly() }),
});
export type View = z.infer<typeof View>;

interface Kind {
  readonly source: LedgerSource;
  /** The name of the same type where the journal of a transaction is read. */
  readonly entity: string;
}

const KINDS: Readonly<Record<string, Kind>> = {
  invoice: { source: 'invoice', entity: 'invoice' },
  credit_notes: { source: 'credit_note', entity: 'creditnote' },
  customer_payment: { source: 'payment', entity: 'customer_payment' },
  bills: { source: 'bill', entity: 'bill' },
  vendor_credit: { source: 'vendor_credit', entity: 'vendor_credit' },
  vendor_payment: { source: 'bill_payment', entity: 'vendor_payment' },
  journal: { source: 'journal_entry', entity: 'journal' },
  deposit: { source: 'bank_transaction', entity: 'deposit' },
  transfer_fund: { source: 'bank_transaction', entity: 'transfer_fund' },
};

/** What kind of record a type of transaction is. One that has no unified type is `other`. */
export const kindOf = (type: string): Kind =>
  KINDS[type] ?? { source: 'other', entity: type };

const amountOf = (posting: Posting): Num =>
  posting.debit_or_credit === 'debit'
    ? posting.debit_amount
    : posting.credit_amount;

/** The line of the journal that is this posting. */
const lineOf = (posting: Posting, { journal }: View) =>
  journal.line_items.find(
    line =>
      line.account_id === posting.account_id &&
      line.debit_or_credit === posting.debit_or_credit &&
      line.amount === amountOf(posting),
  );

export interface Books {
  readonly home: CurrencyCode;
  /** Missing when the posting is in the home currency. */
  readonly view?: View | undefined;
}

/** The fields of the unified ledger line. */
export function ledgerLineFrom(
  posting: Posting,
  { home, view }: Books,
): object {
  const line = view === undefined ? undefined : lineOf(posting, view);
  const amount = amountsIn(posting.currency_code)(amountOf(posting));
  const homeAmount =
    line?.bcy_amount === undefined
      ? undefined
      : amountsIn(home)(line.bcy_amount);
  return present({
    // One transaction can have the same id in each account that it moves.
    id: `${posting.account_id}:${posting.categorized_transaction_id}`,
    sourceType: kindOf(posting.transaction_type).source,
    sourceId: posting.transaction_id,
    date: posting.transaction_date,
    accountId: posting.account_id,
    side: posting.debit_or_credit,
    amount,
    currency: posting.currency_code,
    homeAmount: posting.currency_code === home ? amount : homeAmount,
    description: posting.description,
    contactId: posting.customer_id,
    tracking: [],
  });
}
