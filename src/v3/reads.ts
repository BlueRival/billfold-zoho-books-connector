// Lists the records of a path, a page at a time, and reads one by its id. Written from (read 2026-12-27):
// - https://www.zoho.com/books/api/v3/pagination/ (`page`, `per_page` and `has_more_page`)
// - https://www.zoho.com/books/api/v3/invoices/ ("Maximum value is 200", and `last_modified_time`)
// Some examples have no `page_context`. There, a page that is not full is the last one.
// Most lists leave out fields, such as the lines of an invoice, so each of their records is read on its own.

import type { ListQuery, Page } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  CallContext,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { Id, Raw } from './map/common';
import type { Mapped } from './map/common';
import { read } from './request';
import type { Query } from './request';

/** The records of one path. */
export interface Source {
  /** For example `chartofaccounts`. */
  readonly path: string;
  /** What the operations of the log start with, for example `account`. */
  readonly type: string;
  /** The name of the list in an answer, for example `chartofaccounts`. */
  readonly list: string;
  /** The name of one record in an answer, for example `chart_of_account`. */
  readonly root: string;
  /** The name of its id, for example `account_id`. */
  readonly id: string;
}

interface Asked {
  readonly page: number;
  readonly size: number;
  readonly query?: Query;
}

export interface Found<V> {
  readonly records: readonly V[];
  readonly next: number | undefined;
}

export const MOST = 200;

const Context = z.object({ has_more_page: z.boolean().nullish() });

/** One page of a path, as the API gives it. */
export async function pageOf(
  ctx: CallContext,
  { path, type, list }: Pick<Source, 'path' | 'type' | 'list'>,
  { page, size, query }: Asked,
): Promise<Result<Found<Raw>>> {
  const answer = await ctx.http.json(
    read(ctx, {
      operation: `${type}.list`,
      path,
      query: { ...query, page: String(page), per_page: String(size) },
    }),
    Raw,
  );
  if (!answer.ok) {
    return answer;
  }
  const { value } = answer.value;
  const { data: records } = z.array(Raw).readonly().safeParse(value[list]);
  if (records === undefined) {
    return err(createError('response_invalid'));
  }
  const context = Context.safeParse(value['page_context']).data;
  const isMore = context?.has_more_page ?? records.length >= size;
  return ok({ records, next: isMore ? page + 1 : undefined });
}

/** Every record of a path that passes the filters, as the API gives it. */
export async function allOf(
  ctx: CallContext,
  source: Pick<Source, 'path' | 'type' | 'list'>,
  query: Query = {},
): Promise<Result<readonly Raw[]>> {
  const records: Raw[] = [];
  let at: number | undefined = 1;
  while (at !== undefined) {
    const page: Result<Found<Raw>> = await pageOf(ctx, source, {
      page: at,
      size: MOST,
      query,
    });
    if (!page.ok) {
      return page;
    }
    records.push(...page.value.records);
    at = page.value.next;
  }
  return ok(records);
}

/** The values, or a failure when one of them is missing. */
export function mapped<R>(records: readonly Mapped<R>[]): Result<readonly R[]> {
  const all = records.flatMap(one => (one === undefined ? [] : [one]));
  return all.length === records.length
    ? ok(all)
    : err(createError('response_invalid'));
}

/** Reads records of the API through a schema. */
export const parsed = <V>(
  records: readonly Raw[],
  schema: z.ZodType<V>,
): Result<readonly V[]> =>
  mapped(records.map(record => schema.safeParse(record).data));

/** What an id of the API looks like. */
export const ID = /^\d+$/;

/** One record as the API gives it. */
export async function rawOf(
  ctx: CallContext,
  { path, type, root }: Source,
  id: string,
): Promise<Result<Raw>> {
  if (!ID.test(id)) {
    return err(createError('not_found'));
  }
  const answer = await ctx.http.json(
    read(ctx, { operation: `${type}.get`, path: `${path}/${id}` }),
    Raw,
  );
  if (!answer.ok) {
    return answer;
  }
  // The manual shows an account without a name around it.
  const { value } = answer.value;
  const record = Raw.safeParse(value[root] ?? value).data;
  return record === undefined
    ? err(createError('response_invalid'))
    : ok(record);
}

/** A record that is about to be changed. */
export interface Now<V> {
  /** As the API gives it. */
  readonly raw: Raw;
  readonly record: V;
}

/**
 * Reads a record before a change of it. A change sends again what the record has, so one that cannot be read
 * completely is not changed.
 */
export async function nowOf<V, R>(
  ctx: CallContext,
  { source, schema }: Target<V, R>,
  id: string,
): Promise<Result<Now<V>>> {
  const raw = await rawOf(ctx, source, id);
  if (!raw.ok) {
    return raw;
  }
  const record = schema.safeParse(raw.value);
  return record.success
    ? ok({ raw: raw.value, record: record.data })
    : err(createError('response_invalid'));
}

// As many calls at the same time as the smallest plan allows.
const AT_ONCE = 5;

/** Runs a read for each value, a few at a time, in their order. */
export async function inTurn<T, V>(
  values: readonly T[],
  run: (value: T) => Promise<Result<V>>,
): Promise<Result<readonly V[]>> {
  const all: V[] = [];
  for (let at = 0; at < values.length; at += AT_ONCE) {
    const some = values.slice(at, at + AT_ONCE);
    for (const one of await Promise.all(
      some.map(async value => await run(value)),
    )) {
      if (!one.ok) {
        return one;
      }
      all.push(one.value);
    }
  }
  return ok(all);
}

/** Reads each record of a list on its own. One that was deleted since is left out. */
async function filled(
  ctx: CallContext,
  source: Source,
  records: readonly Raw[],
): Promise<Result<readonly Raw[]>> {
  const ids = mapped(
    records.map(record => Id.safeParse(record[source.id]).data),
  );
  if (!ids.ok) {
    return ids;
  }
  const found = await inTurn(ids.value, async id => {
    const one = await rawOf(ctx, source, id);
    return !one.ok && one.error.code === 'not_found' ? ok(undefined) : one;
  });
  return found.ok
    ? ok(found.value.flatMap(one => (one === undefined ? [] : [one])))
    : found;
}

/** A path, and how its records become unified ones. */
export interface Target<V, R> {
  readonly source: Source;
  readonly schema: z.ZodType<V>;
  /** Whether a list has every field that is read. */
  readonly isWhole?: boolean;
  /** The filters of a list, apart from the time of the last change. */
  readonly queryOf?: (query: ListQuery) => Query;
  /** Whether the list can be asked for what has changed since a time. */
  readonly isTimed?: boolean;
  /** Whether a record belongs to a list, where the API has no filter for it. */
  readonly isListed?: (record: Raw, query: ListQuery) => boolean;
  /** Maps records, with whatever else has to be read for them. */
  readonly complete: (
    ctx: CallContext,
    records: readonly V[],
  ) => Promise<Result<readonly Mapped<R>[]>>;
}

/** Maps each record on its own. */
export const each =
  <V, R>(map: (record: V) => Mapped<R>): Target<V, R>['complete'] =>
  async (_ctx, records) =>
    await Promise.resolve(ok(records.map(record => map(record))));

/** The unified records, or the failure of the read or of the mapping. */
async function unified<V, R>(
  ctx: CallContext,
  { schema, complete }: Target<V, R>,
  raw: Result<readonly Raw[]>,
): Promise<Result<readonly R[]>> {
  const records = raw.ok ? parsed(raw.value, schema) : raw;
  const found = records.ok ? await complete(ctx, records.value) : records;
  return found.ok ? mapped(found.value) : found;
}

const isAny = (): boolean => true;

/** The time in the form that the API takes. */
const sinceTo = (time?: string): string | undefined =>
  time === undefined
    ? undefined
    : `${new Date(time).toISOString().slice(0, 'yyyy-mm-ddThh:mm:ss'.length)}+0000`;

async function partOf<V, R>(
  ctx: CallContext,
  target: Target<V, R>,
  query: ListQuery & Omit<Asked, 'query'>,
): Promise<Result<Found<R>>> {
  const { source, queryOf, isTimed, isListed = isAny } = target;
  const page = await pageOf(ctx, source, {
    page: query.page,
    size: query.size,
    query: {
      ...queryOf?.(query),
      ...(isTimed === true
        ? { last_modified_time: sinceTo(query.modifiedSince) }
        : {}),
    },
  });
  if (!page.ok) {
    return page;
  }
  const listed = page.value.records.filter(record => isListed(record, query));
  const whole =
    target.isWhole === true ? ok(listed) : await filled(ctx, source, listed);
  const records = await unified(ctx, target, whole);
  return records.ok
    ? ok({ records: records.value, next: page.value.next })
    : records;
}

// The page that is read, and the size of every page of this list.
const Cursor = z.strictObject({
  v: z.literal(1),
  page: z.int().min(1),
  size: z.int().min(1).max(MOST),
});
type Cursor = z.infer<typeof Cursor>;

const PAGE = 100;

const startOf = ({ cursor, pageSize = PAGE }: ListQuery): Result<Cursor> =>
  cursor === undefined
    ? ok({ v: 1, page: 1, size: Math.min(pageSize, MOST) })
    : decodeCursor(cursor, Cursor);

export const listOf =
  <V, R>(target: Target<V, R>) =>
  async (ctx: CallContext, query: ListQuery): Promise<Result<Page<R>>> => {
    const at = startOf(query);
    if (!at.ok) {
      return at;
    }
    const { page, size } = at.value;
    const found = await partOf(ctx, target, { ...query, page, size });
    if (!found.ok) {
      return found;
    }
    const { records: items, next } = found.value;
    return ok({
      items,
      ...(next === undefined
        ? {}
        : { nextCursor: encodeCursor({ ...at.value, page: next }) }),
    });
  };

export type Get<R> = (ctx: CallContext, id: string) => Promise<Result<R>>;

/** A record of the API as the unified one. */
export async function oneOf<V, R>(
  ctx: CallContext,
  target: Target<V, R>,
  raw: Raw,
): Promise<Result<R>> {
  const records = await unified(ctx, target, ok([raw]));
  if (!records.ok) {
    return records;
  }
  const [record] = records.value;
  return record === undefined ? err(createError('not_found')) : ok(record);
}

/** The read of one record by its id. */
export const getOf =
  <V, R>(target: Target<V, R>): Get<R> =>
  async (ctx, id) => {
    const raw = await rawOf(ctx, target.source, id);
    return raw.ok ? await oneOf(ctx, target, raw.value) : raw;
  };

export type Reads<R> = Required<
  Pick<ObjectHandler<R, never, never>, 'list' | 'get'>
>;

/** The list and the read of one path. */
export const readsOf = <V, R>(target: Target<V, R>): Reads<R> => ({
  list: listOf(target),
  get: getOf(target),
});
