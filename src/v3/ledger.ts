// Reads the ledger: every debit and credit, whatever made it. What is mapped, and the pages it was written
// from, are in map/journal.ts.
// - The API lists the transactions of one account at a time. So the cursor holds the accounts that are left
//   and the page of the first of them.
// - The amount in the currency of the organization is in the journal of a transaction, which is read for a
//   transaction in another currency.

import { LedgerLine } from '@billfold/server';
import type { CurrencyCode, LedgerQuery, Page } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  CallContext,
  LedgerHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { ACCOUNTS } from './account';
import { homeOf } from './currency';
import { Id, Raw } from './map/common';
import { Posting, View, kindOf, ledgerLineFrom } from './map/journal';
import { MOST, allOf, inTurn, mapped, pageOf, parsed } from './reads';
import { read } from './request';

const TRANSACTIONS = {
  path: 'chartofaccounts/accounttransactions',
  type: 'ledger',
  list: 'transactions',
};

const Cursor = z.strictObject({
  v: z.literal(1),
  left: z.array(z.string()).readonly(),
  page: z.int().min(1),
  size: z.int().min(1).max(MOST),
});
type Cursor = z.infer<typeof Cursor>;

/** The accounts that are asked for, or every account. */
async function accountsOf(
  ctx: CallContext,
  { accountIds }: LedgerQuery,
): Promise<Result<readonly string[]>> {
  if (accountIds !== undefined) {
    return ok(accountIds);
  }
  const all = await allOf(ctx, ACCOUNTS.source, {
    filter_by: 'AccountType.All',
  });
  return all.ok
    ? mapped(all.value.map(one => Id.safeParse(one['account_id']).data))
    : all;
}

async function startOf(
  ctx: CallContext,
  query: LedgerQuery,
): Promise<Result<Cursor>> {
  if (query.cursor !== undefined) {
    return decodeCursor(query.cursor, Cursor);
  }
  const left = await accountsOf(ctx, query);
  const size = Math.min(query.pageSize ?? MOST, MOST);
  return left.ok ? ok({ v: 1, left: left.value, page: 1, size }) : left;
}

/** Where the list goes on, or nothing at its end. */
function nextOf(
  { v, left, size }: Cursor,
  next: number | undefined,
): Cursor | undefined {
  if (next !== undefined) {
    return { v, left, size, page: next };
  }
  const rest = left.slice(1);
  return rest.length === 0 ? undefined : { v, left: rest, size, page: 1 };
}

/** The unified line of a posting, with the amount in the home currency. */
async function lineOf(
  ctx: CallContext,
  posting: Posting,
  home: CurrencyCode,
): Promise<Result<LedgerLine>> {
  let view: View | undefined;
  if (posting.currency_code !== home) {
    const answer = await ctx.http.json(
      read(ctx, {
        operation: 'ledger.journal',
        path: `transactions/${posting.transaction_id}/journals`,
        query: { entity_type: kindOf(posting.transaction_type).entity },
      }),
      View,
    );
    if (!answer.ok) {
      return answer;
    }
    view = answer.value.value;
  }
  const line = LedgerLine.safeParse(ledgerLineFrom(posting, { home, view }));
  return line.success ? ok(line.data) : err(createError('response_invalid'));
}

async function linesOf(
  ctx: CallContext,
  records: readonly Raw[],
): Promise<Result<readonly LedgerLine[]>> {
  const postings = parsed(records, Posting);
  if (!postings.ok || postings.value.length === 0) {
    return postings.ok ? ok([]) : postings;
  }
  const home = await homeOf(ctx);
  return home.ok
    ? await inTurn(
        postings.value,
        async posting => await lineOf(ctx, posting, home.value),
      )
    : home;
}

/** One page of the transactions of an account. */
async function pageFrom(
  ctx: CallContext,
  { from, to }: LedgerQuery,
  at: Cursor & { readonly account: string },
): Promise<Result<Page<LedgerLine>>> {
  const found = await pageOf(ctx, TRANSACTIONS, {
    page: at.page,
    size: at.size,
    query: { account_id: at.account, date_start: from, date_end: to },
  });
  if (!found.ok) {
    return found;
  }
  const lines = await linesOf(ctx, found.value.records);
  if (!lines.ok) {
    return lines;
  }
  const next = nextOf(at, found.value.next);
  return ok({
    items: lines.value,
    ...(next === undefined ? {} : { nextCursor: encodeCursor(next) }),
  });
}

async function list(
  ctx: CallContext,
  query: LedgerQuery,
): Promise<Result<Page<LedgerLine>>> {
  const start = await startOf(ctx, query);
  if (!start.ok) {
    return start;
  }
  const [account] = start.value.left;
  return account === undefined
    ? ok({ items: [] })
    : await pageFrom(ctx, query, { ...start.value, account });
}

export const ledger: LedgerHandler = { list };
