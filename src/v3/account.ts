// Reads, creates, changes, archives and deletes the accounts. Written from
// https://www.zoho.com/books/api/v3/chart-of-accounts/ (read 2026-12-27).
// - The page lists 16 types "and more". An account of a type that is not listed fails the read, and a real
//   organization has to show which ones there are.
// - The list leaves out the description and the currency of an account, so they are not read.
// - An account that is not active is archived.
// - The accounts of what customers owe and vendors are owed are the system's own.

import { Account } from '@billfold/server';
import type { AccountType, AccountUpdate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { given } from './map/body';
import type { Body } from './map/body';
import { Id, Key, Text, Times, metaOf, named, present } from './map/common';
import type { Mapped } from './map/common';
import { each, readsOf } from './reads';
import type { Target } from './reads';
import { changeOne, createOne, deleteOf } from './writes';

const TYPES: Readonly<Record<string, AccountType>> = {
  bank: 'bank',
  cash: 'bank',
  accounts_receivable: 'accounts_receivable',
  other_current_asset: 'current_asset',
  fixed_asset: 'fixed_asset',
  other_asset: 'non_current_asset',
  accounts_payable: 'accounts_payable',
  credit_card: 'credit_card',
  other_current_liability: 'current_liability',
  long_term_liability: 'non_current_liability',
  equity: 'equity',
  income: 'income',
  other_income: 'other_income',
  cost_of_goods_sold: 'cost_of_sales',
  expense: 'expense',
  other_expense: 'other_expense',
};

const NEW: Readonly<Partial<Record<AccountType, string>>> = {
  bank: 'bank',
  current_asset: 'other_current_asset',
  fixed_asset: 'fixed_asset',
  non_current_asset: 'other_asset',
  credit_card: 'credit_card',
  current_liability: 'other_current_liability',
  non_current_liability: 'long_term_liability',
  equity: 'equity',
  income: 'income',
  other_income: 'other_income',
  cost_of_sales: 'cost_of_goods_sold',
  expense: 'expense',
  other_expense: 'other_expense',
};
export const NEW_TYPES = Object.keys(NEW);

const ChartAccount = named(
  { id: 'account_id' },
  z.object({
    id: Id,
    ...Times,
    account_name: z.string(),
    account_code: Text,
    account_type: z.string(),
    is_active: z.boolean(),
    parent_account_id: Key,
  }),
);
type ChartAccount = z.infer<typeof ChartAccount>;

const accountFrom = (account: ChartAccount): Mapped<Account> =>
  Account.safeParse(
    present({
      ...metaOf(account),
      status: account.is_active ? 'active' : 'archived',
      code: account.account_code,
      name: account.account_name,
      type: TYPES[account.account_type],
      parentId: account.parent_account_id,
    }),
  ).data;

export const ACCOUNTS: Target<ChartAccount, Account> = {
  source: {
    path: 'chartofaccounts',
    type: 'account',
    list: 'chartofaccounts',
    root: 'chart_of_account',
    id: 'account_id',
  },
  schema: ChartAccount,
  isWhole: true,
  isTimed: true,
  queryOf: ({ includeArchived }) => ({
    filter_by:
      includeArchived === true ? 'AccountType.All' : 'AccountType.Active',
  }),
  complete: each(accountFrom),
};

const AGAIN = [
  'account_name',
  'account_code',
  'account_type',
  'currency_id',
  'description',
  'show_on_dashboard',
  'can_show_in_ze',
  'include_in_vat_return',
  'parent_account_id',
];

const fieldsTo = ({ name, code, type, parentId }: AccountUpdate): Body =>
  given({
    account_name: name,
    account_code: code,
    account_type: type === undefined ? undefined : NEW[type],
    parent_account_id: parentId,
  });

export const accounts = {
  ...readsOf(ACCOUNTS),
  create: async (ctx, input) =>
    await createOne(ctx, ACCOUNTS, { body: fieldsTo(input) }),
  update: async (ctx, id, changes) =>
    await changeOne(ACCOUNTS, {
      body: fieldsTo(changes),
      names: AGAIN,
      status: changes.status,
    })(ctx, id),
  delete: deleteOf(ACCOUNTS.source),
} satisfies HandlerOf<'account'>;
