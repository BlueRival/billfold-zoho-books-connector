// The invoices, credit notes, bills and vendor credits. What is mapped, and the pages it was written from,
// are in map/document.ts, and the writes are in document-writes.ts. A credit note names the invoices that it
// was used for without the day, so their list is read too, for a credit note that is in use.

import { Bill, CreditNote, Invoice, VendorCredit } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { documentWrites } from './document-writes';
import type { Kind } from './document-writes';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { Uses, documentFrom, documentOf, usesFrom } from './map/document';
import type { Document } from './map/document';
import { inTurn, readsOf } from './reads';
import type { Source, Target } from './reads';
import { read } from './request';

const SOURCES = {
  invoice: {
    path: 'invoices',
    type: 'invoice',
    list: 'invoices',
    root: 'invoice',
    id: 'invoice_id',
  },
  creditNote: {
    path: 'creditnotes',
    type: 'credit_note',
    list: 'creditnotes',
    root: 'creditnote',
    id: 'creditnote_id',
  },
  bill: {
    path: 'bills',
    type: 'bill',
    list: 'bills',
    root: 'bill',
    id: 'bill_id',
  },
  vendorCredit: {
    path: 'vendorcredits',
    type: 'vendor_credit',
    list: 'vendorcredits',
    root: 'vendor_credit',
    id: 'vendor_credit_id',
  },
} as const satisfies Readonly<Record<string, Source>>;

const Credited = z.object({ invoices_credited: Uses });

type RestOf = (ctx: CallContext, document: Document) => Promise<Result<object>>;

/** The day on which an invoice or a bill is due. */
const dueOf: RestOf = async (_ctx, document) =>
  await Promise.resolve(ok(present({ dueDate: document.due_date })));

/** The bills that a vendor credit was used for, which it names itself. */
const billsOf: RestOf = async (_ctx, document) =>
  await Promise.resolve(
    ok({
      allocations: usesFrom(document.bills_credited, document.currency_code),
    }),
  );

const isUsed = ({ status, total, balance }: Document): boolean =>
  status !== 'draft' && Number(balance ?? 0) < Number(total ?? 0);

/** The invoices that a credit note was used for. */
const invoicesOf: RestOf = async (ctx, document) => {
  if (!isUsed(document)) {
    return ok({ allocations: [] });
  }
  const answer = await ctx.http.json(
    read(ctx, {
      operation: 'credit_note.uses',
      path: `creditnotes/${document.id}/invoices`,
    }),
    Credited,
  );
  return answer.ok
    ? ok({
        allocations: usesFrom(
          answer.value.value.invoices_credited,
          document.currency_code,
        ),
      })
    : answer;
};

const targetOf = <R>(
  { source, names }: Kind,
  schema: z.ZodType<R>,
  restOf: RestOf,
): Target<Document, R> => ({
  source,
  schema: documentOf(names),
  isTimed: true,
  complete: async (ctx, documents) =>
    await inTurn(documents, async (document): Promise<Result<Mapped<R>>> => {
      const rest = await restOf(ctx, document);
      return rest.ok
        ? ok(
            schema.safeParse({ ...documentFrom(document), ...rest.value }).data,
          )
        : rest;
    }),
});

const INVOICE: Kind = {
  source: SOURCES.invoice,
  names: { id: 'invoice_id', number: 'invoice_number', contact: 'customer_id' },
  post: 'status/sent',
  created: () => ({}),
};
const CREDIT_NOTE: Kind = {
  source: SOURCES.creditNote,
  names: {
    id: 'creditnote_id',
    number: 'creditnote_number',
    contact: 'customer_id',
  },
  post: 'status/open',
  created: isPosted => ({ is_draft: !isPosted }),
};
const BILL: Kind = {
  source: SOURCES.bill,
  names: { id: 'bill_id', number: 'bill_number', contact: 'vendor_id' },
  post: 'status/open',
  created: () => ({}),
};
const VENDOR_CREDIT: Kind = {
  source: SOURCES.vendorCredit,
  names: {
    id: 'vendor_credit_id',
    number: 'vendor_credit_number',
    contact: 'vendor_id',
  },
  post: 'status/open',
  created: () => ({}),
};

const INVOICES = targetOf(INVOICE, Invoice, dueOf);
const CREDIT_NOTES = targetOf(CREDIT_NOTE, CreditNote, invoicesOf);
const BILLS = targetOf(BILL, Bill, dueOf);
const VENDOR_CREDITS = targetOf(VENDOR_CREDIT, VendorCredit, billsOf);

export const invoices = {
  ...readsOf(INVOICES),
  ...documentWrites(INVOICE, INVOICES),
} satisfies HandlerOf<'invoice'>;

export const creditNotes = {
  ...readsOf(CREDIT_NOTES),
  ...documentWrites(CREDIT_NOTE, CREDIT_NOTES),
} satisfies HandlerOf<'credit_note'>;

export const bills = {
  ...readsOf(BILLS),
  ...documentWrites(BILL, BILLS),
} satisfies HandlerOf<'bill'>;

export const vendorCredits = {
  ...readsOf(VENDOR_CREDITS),
  ...documentWrites(VENDOR_CREDIT, VENDOR_CREDITS),
} satisfies HandlerOf<'vendor_credit'>;
