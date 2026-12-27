// Creates, changes and deletes a record of a path. Written from (read 2026-12-27) the page of each path under
// https://www.zoho.com/books/api/v3/:
// - the answer to a create holds the record, and only its id is taken from it. The record is read after every
//   write, because only that read has all of its fields;
// - no page names a key that makes a create safe to send twice;
// - a status is changed with a POST to a path of its own, for example `/invoices/{id}/status/void`.

import type { CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { Id, Raw } from './map/common';
import { again } from './map/body';
import type { Body } from './map/body';
import { ID, getOf, nowOf } from './reads';
import type { Get, Source, Target } from './reads';
import { currenciesOf } from './currency';
import { write } from './request';
import type { Query, Write } from './request';

export const refused = (path: string, message: string) =>
  err(createError('unsupported', { issues: [{ path, message }] }));

/** The id of a currency of the organization. */
export async function currencyIdOf(
  ctx: CallContext,
  currency: CurrencyCode,
): Promise<Result<string>> {
  const all = await currenciesOf(ctx);
  if (!all.ok) {
    return all;
  }
  const id = all.value.find(({ code }) => code === currency)?.id;
  return id === undefined
    ? err(
        createError('rejected', {
          reason: 'other',
          issues: [
            {
              path: 'currency',
              message: 'The organization does not have this currency.',
            },
          ],
        }),
      )
    : ok(id);
}

/**
 * Sends a write of a record that is new or was just read. So what is not found is a record that the body names,
 * and the write is rejected.
 */
export async function send(
  ctx: CallContext,
  asking: Write,
): Promise<Result<Raw>> {
  const sent = await ctx.http.json(write(ctx, asking), Raw);
  if (sent.ok) {
    return ok(sent.value.value);
  }
  return sent.error.code === 'not_found'
    ? err(createError('rejected', { reason: 'other' }))
    : sent;
}

interface Making {
  readonly body: Body;
  readonly query?: Query;
}

/** Makes a record, and gives it as the answer has it, with its id. */
export async function make(
  ctx: CallContext,
  { path, type, root, id: name }: Source,
  { body, query = {} }: Making,
): Promise<Result<{ readonly id: string; readonly record: Raw }>> {
  const made = await send(ctx, {
    operation: `${type}.create`,
    method: 'POST',
    path,
    query,
    body,
  });
  if (!made.ok) {
    return made;
  }
  const record = Raw.safeParse(made.value[root]).data ?? {};
  const id = Id.safeParse(record[name]).data;
  return id === undefined
    ? err(createError('response_invalid'))
    : ok({ id, record });
}

/** Makes a record, and reads it. */
export async function createOne<V, R>(
  ctx: CallContext,
  target: Target<V, R>,
  making: Making,
): Promise<Result<R>> {
  const made = await make(ctx, target.source, making);
  return made.ok ? await getOf(target)(ctx, made.value.id) : made;
}

/** Something that is done to a record without a body, for example `status/void`. */
interface Action {
  readonly id: string;
  readonly action: string;
}

export async function act(
  ctx: CallContext,
  { path, type }: Source,
  { id, action }: Action,
): Promise<Result<undefined>> {
  const done = await send(ctx, {
    operation: `${type}.${action.slice(action.lastIndexOf('/') + 1)}`,
    method: 'POST',
    path: `${path}/${id}/${action}`,
  });
  return done.ok ? ok(undefined) : done;
}

/** A change of a record that was just read. */
export interface Changing extends Making {
  readonly id: string;
  /** The record as it is now. */
  readonly now: Raw;
  /** The names of the fields that a change sends again. */
  readonly names: readonly string[];
}

/** Sends the whole record with its changes. Without any, nothing is sent. */
export async function change(
  ctx: CallContext,
  { path, type }: Source,
  { id, now, names, body, query = {} }: Changing,
): Promise<Result<undefined>> {
  if (Object.keys(body).length === 0) {
    return ok(undefined);
  }
  const sent = await send(ctx, {
    operation: `${type}.update`,
    method: 'PUT',
    path: `${path}/${id}`,
    query,
    body: { ...again(now, names), ...body },
  });
  return sent.ok ? ok(undefined) : sent;
}

/** The fields of a change of a record that can be archived. */
interface Kept {
  readonly body: Body | ((now: Raw) => Body);
  readonly names: readonly string[];
  readonly status?: 'active' | 'archived' | undefined;
}

/** Changes a record of the setup, archives it or takes it back, and reads it. */
export const changeOne =
  <V, R>(target: Target<V, R>, { body, names, status }: Kept): Get<R> =>
  async (ctx, id) => {
    const { source } = target;
    const now = await nowOf(ctx, target, id);
    if (!now.ok) {
      return now;
    }
    const changed = await change(ctx, source, {
      id,
      now: now.value.raw,
      names,
      body: typeof body === 'function' ? body(now.value.raw) : body,
    });
    const done =
      changed.ok && status !== undefined
        ? await act(ctx, source, {
            id,
            action: status === 'active' ? 'active' : 'inactive',
          })
        : changed;
    return done.ok ? await getOf(target)(ctx, id) : done;
  };

export const deleteOf =
  ({ path, type }: Pick<Source, 'path' | 'type'>) =>
  async (ctx: CallContext, id: string): Promise<Result<void>> => {
    if (!ID.test(id)) {
      return err(createError('not_found'));
    }
    const gone = await ctx.http.text(
      write(ctx, {
        operation: `${type}.delete`,
        method: 'DELETE',
        path: `${path}/${id}`,
      }),
    );
    return gone.ok ? ok(undefined) : gone;
  };
