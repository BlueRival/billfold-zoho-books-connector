// Creates, changes, voids and deletes documents. The bodies, and the pages they were written from, are in
// map/document-body.ts, with the calls of the same pages that change a status:
// - a new invoice is a draft, and a new credit note is one when it says so. `/status/sent` and
//   `/status/open` put a draft in the books. No page says that a new bill or vendor credit is a draft;
// - a document is void with `/status/void`. The payments and credits of a void invoice "will be
//   unassociated";
// - "Invoices which have payment or credits note applied cannot be deleted", and so for a bill;
// - an own number needs `ignore_auto_number_generation`. A bill always has one from its vendor.

import type {
  CreditNoteUpdate,
  CurrencyCode,
  DocumentLineWrite,
  InvoiceCreate,
  InvoiceUpdate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { given, numberTo } from './map/body';
import type { Body } from './map/body';
import type { Raw } from './map/common';
import type { Document, Names } from './map/document';
import {
  HEAD,
  lineFault,
  lineTo,
  linesAgain,
  noExtras,
} from './map/document-body';
import type { LineFault } from './map/document-body';
import type { Query } from './request';
import { getOf, rawOf } from './reads';
import type { Get, Source, Target } from './reads';
import { act, change, currencyIdOf, deleteOf, make, refused } from './writes';

/** What is special about one type of document. */
export interface Kind {
  readonly source: Source;
  readonly names: Names;
  /** The call that puts a draft in the books. */
  readonly post: string;
  /** What only a create sends. */
  readonly created: (isPosted: boolean) => Body;
}

type Fields = InvoiceUpdate & CreditNoteUpdate;

const headTo = (names: Names, fields: Fields): Body =>
  given({
    [names.contact]: fields.contactId,
    [names.number]: fields.number,
    date: fields.issueDate,
    due_date: fields.dueDate,
    reference_number: fields.reference,
    notes: fields.memo,
    exchange_rate: numberTo(fields.exchangeRate),
  });

/** Why the lines cannot be written, or nothing. */
function faultIn(
  lines: readonly DocumentLineWrite[],
  { taxMode }: Fields,
  currency: CurrencyCode,
): LineFault | undefined {
  const isTaxed = lines.some(({ taxRateId }) => taxRateId !== undefined);
  return taxMode === 'none' && isTaxed
    ? {
        path: 'lines.taxRateId',
        message: 'A document without tax has no tax rate on a line.',
      }
    : lines.map(line => lineFault(line, currency)).find(Boolean);
}

const LINE_DISCOUNT = {
  discount_type: 'item_level',
  is_discount_before_tax: true,
};

/** The new lines, or why they cannot be written. */
function linesTo(
  lines: readonly DocumentLineWrite[],
  fields: Fields,
  currency: CurrencyCode,
): Result<Body> {
  const fault = faultIn(lines, fields, currency);
  if (fault !== undefined) {
    return refused(fault.path, fault.message);
  }
  const isDiscounted = lines.some(
    ({ discountPercent }) => discountPercent !== undefined,
  );
  return ok({
    line_items: lines.map(line => lineTo(currency)(line)),
    is_inclusive_tax: false,
    ...(isDiscounted ? LINE_DISCOUNT : {}),
  });
}

/** An own number is only taken with this. */
const numberQuery = ({ source }: Kind, { number }: Fields): Query =>
  number === undefined || source.path === 'bills'
    ? {}
    : { ignore_auto_number_generation: 'true' };

interface Writing<R> {
  readonly kind: Kind;
  readonly target: Target<Document, R>;
}

/** The body of a new document. */
async function newBody(
  ctx: CallContext,
  { names, created }: Kind,
  input: InvoiceCreate,
): Promise<Result<Body>> {
  const lines = linesTo(input.lines, input, input.currency);
  if (!lines.ok) {
    return lines;
  }
  const currency = await currencyIdOf(ctx, input.currency);
  return currency.ok
    ? ok({
        ...headTo(names, input),
        currency_id: currency.value,
        ...lines.value,
        ...created(input.post),
      })
    : currency;
}

async function create<R>(
  ctx: CallContext,
  { kind, target }: Writing<R>,
  input: InvoiceCreate,
): Promise<Result<R>> {
  const body = await newBody(ctx, kind, input);
  if (!body.ok) {
    return body;
  }
  const made = await make(ctx, kind.source, {
    body: body.value,
    query: numberQuery(kind, input),
  });
  if (!made.ok) {
    return made;
  }
  const { id, record } = made.value;
  const posted =
    input.post && isDraft(record)
      ? await act(ctx, kind.source, { id, action: kind.post })
      : ok(undefined);
  return posted.ok ? await getOf(target)(ctx, id) : posted;
}

const isDraft = (record: Raw): boolean => record['status'] === 'draft';

/** All that a change sends over what the document has, or nothing when nothing changes. */
function changesTo<R>(
  { kind, target }: Writing<R>,
  now: Raw,
  changes: Fields,
): Result<Body> {
  const head = headTo(kind.names, changes);
  if (changes.lines === undefined) {
    return ok(
      Object.keys(head).length === 0 ? {} : { ...linesAgain(now), ...head },
    );
  }
  const { data: document } = target.schema.safeParse(now);
  if (document === undefined) {
    return err(createError('response_invalid'));
  }
  const lines = linesTo(changes.lines, changes, document.currency_code);
  return lines.ok ? ok({ ...noExtras(now), ...head, ...lines.value }) : lines;
}

// The day on which it is due comes from the terms, unless a change names it.
const TERMS = ['payment_terms', 'payment_terms_label'];
const HEAD_WITHOUT_TERMS = HEAD.filter(name => !TERMS.includes(name));

/** Sends the changes of a document that was just read. */
async function changed<R>(
  ctx: CallContext,
  writing: Writing<R>,
  { id, now, changes }: Change,
): Promise<Result<undefined>> {
  const { source, post } = writing.kind;
  const body = changesTo(writing, now, changes);
  if (!body.ok) {
    return body;
  }
  const sent = await change(ctx, source, {
    id,
    now,
    names: changes.dueDate === undefined ? HEAD : HEAD_WITHOUT_TERMS,
    body: body.value,
    query: numberQuery(writing.kind, changes),
  });
  return sent.ok && changes.post === true && isDraft(now)
    ? await act(ctx, source, { id, action: post })
    : sent;
}

interface Change {
  readonly id: string;
  readonly now: Raw;
  readonly changes: Fields;
}

const update =
  <R>(writing: Writing<R>, changes: Fields): Get<R> =>
  async (ctx, id) => {
    const now = await rawOf(ctx, writing.kind.source, id);
    if (!now.ok) {
      return now;
    }
    if (changes.post === false && !isDraft(now.value)) {
      return refused(
        'post',
        'A document in the books cannot be a draft again.',
      );
    }
    const done = await changed(ctx, writing, { id, now: now.value, changes });
    return done.ok ? await getOf(writing.target)(ctx, id) : done;
  };

const voided =
  <R>({ kind: { source }, target }: Writing<R>): Get<R> =>
  async (ctx, id) => {
    const now = await rawOf(ctx, source, id);
    if (!now.ok) {
      return now;
    }
    if (isDraft(now.value)) {
      return refused('id', 'A draft is deleted, and not voided.');
    }
    const done =
      now.value['status'] === 'void'
        ? ok(undefined)
        : await act(ctx, source, { id, action: 'status/void' });
    return done.ok ? await getOf(target)(ctx, id) : done;
  };

/** The writes of one type of document. */
export function documentWrites<R>(kind: Kind, target: Target<Document, R>) {
  const writing: Writing<R> = { kind, target };
  return {
    create: async (ctx: CallContext, input: InvoiceCreate) =>
      await create(ctx, writing, input),
    update: async (ctx: CallContext, id: string, changes: Fields) =>
      await update(writing, changes)(ctx, id),
    void: voided(writing),
    delete: deleteOf(kind.source),
  };
}
