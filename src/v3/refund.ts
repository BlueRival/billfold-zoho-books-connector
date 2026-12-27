// Creates and deletes the refunds of customers and of vendors. What is mapped, and the pages it was written
// from, are in map/refund.ts. A refund pays back one record. So a new one names one, with its whole amount.

import type { RefundCreate, VendorRefundCreate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { Key } from './map/common';
import { entriesOf, entryId, refundTo } from './map/refund';
import { allOf, rawOf } from './reads';
import { FROM_VENDORS, TO_CUSTOMERS } from './refund-kinds';
import type { Side } from './refund-kinds';
import {
  addressOf,
  currenciesIn,
  getAt,
  isGone,
  listOf,
  under,
} from './refund-reads';
import type { Address } from './refund-reads';
import { deleteOf, refused, send } from './writes';

const rejectedAt = (path: string, message: string) =>
  err(
    createError('rejected', { reason: 'other', issues: [{ path, message }] }),
  );

type Input = RefundCreate | VendorRefundCreate;

type Place = Omit<Address, 'own'>;

/** The record that a new refund names, or nothing when it does not pay back exactly one. */
function placeOf<R>(side: Side<R>, input: Input): Place | undefined {
  const [part, ...more] = input.allocations;
  const kind = [side.credits, side.payments].find(
    ({ document }) => document === part?.documentType,
  );
  return part === undefined ||
    kind === undefined ||
    more.length > 0 ||
    part.amount !== input.amount
    ? undefined
    : { kind, parentId: part.documentId };
}

/** Whether the record is there, is of the contact, and is in the currency of the refund. */
async function checked(
  ctx: CallContext,
  { kind, parentId }: Place,
  input: Input,
): Promise<Result<void>> {
  const parent = await rawOf(ctx, kind.parent, parentId);
  if (!parent.ok) {
    return isGone(parent)
      ? rejectedAt('allocations.0.documentId', 'There is no such record.')
      : parent;
  }
  if (Key.safeParse(parent.value[kind.contact]).data !== input.contactId) {
    return rejectedAt('contactId', 'The record is of another contact.');
  }
  const currencies = await currenciesIn(ctx, [parent.value]);
  if (!currencies.ok) {
    return currencies;
  }
  return currencies.value[0] === input.currency
    ? ok(undefined)
    : refused('currency', 'A refund is in the currency of what it pays back.');
}

/**
 * Makes a refund, and gives its id. The answer for a payment has a list, and the manual does not say whether
 * the earlier refunds of the payment are in it. So they are read first.
 */
async function makeAt(
  ctx: CallContext,
  { kind, parentId }: Place,
  input: Input,
): Promise<Result<string>> {
  const { path, type } = under(kind, parentId);
  const before =
    kind.prefix === 'payment'
      ? await allOf(ctx, { path, type, list: kind.list })
      : ok([]);
  if (!before.ok) {
    return before;
  }
  const made = await send(ctx, {
    operation: `${type}.create`,
    method: 'POST',
    path,
    body: refundTo(kind, input),
  });
  if (!made.ok) {
    return made;
  }
  const old = new Set(before.value.map(entry => entryId(kind, entry)));
  const [id, ...more] = entriesOf(kind, made.value)
    .map(entry => entryId(kind, entry))
    .filter(one => !old.has(one));
  return id === undefined || more.length > 0
    ? err(createError('response_invalid'))
    : ok(id);
}

const handlerOf = <R>(side: Side<R>) => ({
  list: listOf(side),
  get: async (ctx: CallContext, id: string): Promise<Result<R>> => {
    const address = addressOf(side, id);
    return address === undefined
      ? err(createError('not_found'))
      : await getAt(ctx, side, address);
  },
  create: async (ctx: CallContext, input: Input): Promise<Result<R>> => {
    const place = placeOf(side, input);
    if (place === undefined) {
      return refused(
        'allocations',
        'A refund pays back one record, with its whole amount.',
      );
    }
    const fits = await checked(ctx, place, input);
    const own = fits.ok ? await makeAt(ctx, place, input) : fits;
    return own.ok ? await getAt(ctx, side, { ...place, own: own.value }) : own;
  },
  delete: async (ctx: CallContext, id: string): Promise<Result<void>> => {
    const address = addressOf(side, id);
    if (address === undefined) {
      return err(createError('not_found'));
    }
    const { kind, parentId, own } = address;
    return await deleteOf(under(kind, parentId))(ctx, own);
  },
});

export const refunds = handlerOf(TO_CUSTOMERS) satisfies HandlerOf<'refund'>;
export const vendorRefunds = handlerOf(
  FROM_VENDORS,
) satisfies HandlerOf<'vendor_refund'>;
