// Lists the refunds of customers and of vendors, and reads one by its id.
// - The refunds of credits have one list for all credits. Those of payments have a list for each payment, so
//   the payments are listed and each one that has refunds is asked for them.
// - A list leaves out the account, so each refund is read on its own, and so is the record that it pays back.

import type { CurrencyCode, ListQuery, Page } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { Key, Num, Raw } from './map/common';
import { entriesOf, entryId, refundFrom } from './map/refund';
import type { Kind, Pair } from './map/refund';
import { Priced, codesOf } from './payment';
import { ID, MOST, allOf, inTurn, mapped, pageOf, rawOf } from './reads';
import type { Found } from './reads';
import type { Side } from './refund-kinds';
import { read } from './request';

/** Where the refunds of one record are. */
export const under = ({ parent }: Kind, parentId: string) => ({
  path: `${parent.path}/${parentId}/refunds`,
  type: parent.type,
});

export const isGone = <T>(found: Result<T>): boolean =>
  !found.ok && found.error.code === 'not_found';

/** One refund of a record, as the API gives it. */
async function entryOf(
  ctx: CallContext,
  kind: Kind,
  [parentId, id]: readonly [string, string],
): Promise<Result<Raw>> {
  const { path, type } = under(kind, parentId);
  const answer = await ctx.http.json(
    read(ctx, { operation: `${type}.get`, path: `${path}/${id}` }),
    Raw,
  );
  if (!answer.ok) {
    return answer;
  }
  const entry = entriesOf(kind, answer.value.value).find(
    one => entryId(kind, one) === id,
  );
  return entry === undefined ? err(createError('response_invalid')) : ok(entry);
}

/** The currency of each record. */
export async function currenciesIn(
  ctx: CallContext,
  records: readonly Raw[],
): Promise<Result<readonly (CurrencyCode | undefined)[]>> {
  const priced = mapped(records.map(one => Priced.safeParse(one).data));
  if (!priced.ok) {
    return priced;
  }
  const codes = await codesOf(ctx, priced.value);
  if (!codes.ok) {
    return codes;
  }
  return ok(
    priced.value.map(
      ({ currency_code: code, currency_id: id = '' }) =>
        code ?? codes.value.get(id),
    ),
  );
}

/** The unified refunds. */
async function unified<R>(
  ctx: CallContext,
  { schema }: Side<R>,
  [kind, pairs]: readonly [Kind, readonly Pair[]],
): Promise<Result<readonly R[]>> {
  const codes = await currenciesIn(
    ctx,
    pairs.map(({ parent }) => parent),
  );
  return codes.ok
    ? mapped(
        pairs.map(
          (pair, at) =>
            schema.safeParse(refundFrom(kind, pair, codes.value[at])).data,
        ),
      )
    : codes;
}

/** The ids of a listed refund: of the record that it pays back, and its own. */
type Ids = readonly [string, string];

/** The records with these ids. */
async function parentsOf(
  ctx: CallContext,
  { parent }: Kind,
  ids: ReadonlySet<string>,
): Promise<Result<ReadonlyMap<string, Raw>>> {
  const found = await inTurn([...ids], async id => {
    const one = await rawOf(ctx, parent, id);
    return one.ok ? ok([id, one.value] as const) : one;
  });
  return found.ok ? ok(new Map(found.value)) : found;
}

/** Reads each refund and the record that it pays back. One that was deleted since is left out. */
async function pairsOf(
  ctx: CallContext,
  kind: Kind,
  ids: readonly Ids[],
): Promise<Result<readonly Pair[]>> {
  const parents = await parentsOf(ctx, kind, new Set(ids.map(([id]) => id)));
  if (!parents.ok) {
    return parents;
  }
  const found = await inTurn(ids, async one => {
    const entry = await entryOf(ctx, kind, one);
    const parent = parents.value.get(one[0]);
    if (!entry.ok || parent === undefined) {
      return entry.ok || isGone(entry) ? ok([]) : entry;
    }
    return ok([{ entry: entry.value, parent }]);
  });
  return found.ok ? ok(found.value.flat()) : found;
}

const idsIn = (
  kind: Kind,
  entries: readonly Raw[],
  parentId?: string,
): Result<readonly Ids[]> =>
  mapped(
    entries.map((entry): Ids | undefined => {
      const id = entryId(kind, entry);
      const parent = parentId ?? Key.safeParse(entry[kind.parent.id]).data;
      return id === undefined || parent === undefined
        ? undefined
        : [parent, id];
    }),
  );

interface Place {
  readonly page: number;
  readonly size: number;
}

/** One page of the refunds of all credits. */
async function ofCredits(
  ctx: CallContext,
  kind: Kind,
  at: Place,
): Promise<Result<Found<Ids>>> {
  const { path, type } = kind.parent;
  const source = { path: `${path}/refunds`, type, list: kind.list };
  const page = await pageOf(ctx, source, at);
  if (!page.ok) {
    return page;
  }
  const ids = idsIn(kind, page.value.records);
  return ids.ok ? ok({ records: ids.value, next: page.value.next }) : ids;
}

/** Whether the list says that nothing of this payment was paid back. */
const isWhole = (payment: Raw): boolean =>
  Num.safeParse(payment['amount_refunded']).data === '0';

/** The refunds of one page of payments. */
async function ofPayments(
  ctx: CallContext,
  kind: Kind,
  at: Place,
): Promise<Result<Found<Ids>>> {
  const page = await pageOf(ctx, kind.parent, at);
  if (!page.ok) {
    return page;
  }
  const some = page.value.records.filter(payment => !isWhole(payment));
  const parents = mapped(
    some.map(payment => Key.safeParse(payment[kind.parent.id]).data),
  );
  if (!parents.ok) {
    return parents;
  }
  const found = await inTurn(parents.value, async parentId => {
    const all = await allOf(ctx, { ...under(kind, parentId), list: kind.list });
    if (!all.ok) {
      return isGone(all) ? ok([]) : all;
    }
    return idsIn(kind, all.value, parentId);
  });
  return found.ok
    ? ok({ records: found.value.flat(), next: page.value.next })
    : found;
}

// The refunds of the credits come first, and those of the payments after them.
const Cursor = z.strictObject({
  v: z.literal(1),
  part: z.enum(['credits', 'payments']),
  page: z.int().min(1),
  size: z.int().min(1).max(MOST),
});
type Cursor = z.infer<typeof Cursor>;

const PAGE = 100;

const startOf = ({ cursor, pageSize = PAGE }: ListQuery): Result<Cursor> =>
  cursor === undefined
    ? ok({
        v: 1,
        part: 'credits',
        page: 1,
        size: Math.min(pageSize, MOST),
      })
    : decodeCursor(cursor, Cursor);

/** Where the list goes on, or nothing at its end. */
function nextOf(at: Cursor, next: number | undefined): Cursor | undefined {
  if (next !== undefined) {
    return { ...at, page: next };
  }
  return at.part === 'credits'
    ? { ...at, part: 'payments', page: 1 }
    : undefined;
}

/** The refunds that one page of one part names, and the page after it. */
async function partOf<R>(
  ctx: CallContext,
  side: Side<R>,
  at: Cursor,
): Promise<Result<Found<R>>> {
  const kind = side[at.part];
  const listed = at.part === 'credits' ? ofCredits : ofPayments;
  const found = await listed(ctx, kind, at);
  if (!found.ok) {
    return found;
  }
  const pairs = await pairsOf(ctx, kind, found.value.records);
  if (!pairs.ok) {
    return pairs;
  }
  const items = await unified(ctx, side, [kind, pairs.value]);
  return items.ok
    ? ok({ records: items.value, next: found.value.next })
    : items;
}

export const listOf =
  <R>(side: Side<R>) =>
  async (ctx: CallContext, query: ListQuery): Promise<Result<Page<R>>> => {
    const at = startOf(query);
    if (!at.ok) {
      return at;
    }
    const found = await partOf(ctx, side, at.value);
    if (!found.ok) {
      return found;
    }
    const next = nextOf(at.value, found.value.next);
    return ok({
      items: found.value.records,
      ...(next === undefined ? {} : { nextCursor: encodeCursor(next) }),
    });
  };

export interface Address {
  readonly kind: Kind;
  readonly parentId: string;
  readonly own: string;
}

/** What an id names, or nothing when it is no id of a refund. */
export function addressOf<R>(side: Side<R>, id: string): Address | undefined {
  const [prefix, parentId = '', own = '', ...more] = id.split(':');
  const kind = [side.credits, side.payments].find(one => one.prefix === prefix);
  return kind !== undefined &&
    more.length === 0 &&
    ID.test(parentId) &&
    ID.test(own)
    ? { kind, parentId, own }
    : undefined;
}

export async function getAt<R>(
  ctx: CallContext,
  side: Side<R>,
  { kind, parentId, own }: Address,
): Promise<Result<R>> {
  const parent = await rawOf(ctx, kind.parent, parentId);
  if (!parent.ok) {
    return parent;
  }
  const entry = await entryOf(ctx, kind, [parentId, own]);
  if (!entry.ok) {
    return entry;
  }
  const pair = { entry: entry.value, parent: parent.value };
  const items = await unified(ctx, side, [kind, [pair]]);
  if (!items.ok) {
    return items;
  }
  const [item] = items.value;
  return item === undefined ? err(createError('response_invalid')) : ok(item);
}
