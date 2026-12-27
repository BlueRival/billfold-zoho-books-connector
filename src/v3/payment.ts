// Reads, creates and deletes the payments of customers and to vendors. What is mapped, and the
// pages it was written from, are in map/payment.ts.
// - The list of the payments of customers has no filter for the time of the last change.
// - A payment is in the currency of its contact, and no argument names one. So a payment in another currency
//   than the one of the contact is refused.
// - A credit is not a part of a payment here: it has a call of its own.

import { BillPayment, CurrencyCode, Payment } from '@billfold/server';
import type { BillPaymentCreate, PaymentCreate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import type { z } from 'zod';
import { contactCurrency } from './contact';
import { currenciesOf } from './currency';
import { named } from './map/common';
import { Paid, paidTo, paymentFrom } from './map/payment';
import type { PaidNames } from './map/payment';
import { readsOf } from './reads';
import type { Source, Target } from './reads';
import { createOne, deleteOf, refused } from './writes';

interface Role {
  readonly source: Source;
  readonly names: PaidNames;
  readonly isTimed: boolean;
}

/** What a record says of its currency: the code, or only the id. */
export const Priced = Paid.pick({ currency_id: true, currency_code: true });
type Priced = z.infer<typeof Priced>;

/** The currencies by their ids. They are read only when a record has no code. */
export async function codesOf(
  ctx: CallContext,
  page: readonly Priced[],
): Promise<Result<ReadonlyMap<string, CurrencyCode>>> {
  if (page.every(({ currency_code: code }) => code !== undefined)) {
    return ok(new Map());
  }
  const all = await currenciesOf(ctx);
  return all.ok
    ? ok(new Map(all.value.map(({ id, code }) => [id, code])))
    : all;
}

const targetOf = <R>(
  { source, names, isTimed }: Role,
  schema: z.ZodType<R>,
): Target<Paid, R> => ({
  source,
  schema: named(
    { id: source.id, contact: names.contact, account: names.account },
    Paid,
  ),
  isTimed,
  complete: async (ctx, page) => {
    const codes = await codesOf(ctx, page);
    return codes.ok
      ? ok(
          page.map(paid => {
            const code =
              paid.currency_code ?? codes.value.get(paid.currency_id ?? '');
            return schema.safeParse(paymentFrom(paid, code, names)).data;
          }),
        )
      : codes;
  },
});

const RECEIVED: Role = {
  source: {
    path: 'customerpayments',
    type: 'payment',
    list: 'customer_payments',
    root: 'payment',
    id: 'payment_id',
  },
  names: {
    document: 'invoice',
    contact: 'customer_id',
    account: 'account_id',
    parts: 'invoices',
    partId: 'invoice_id',
  },
  isTimed: false,
};
const PAID_OUT: Role = {
  source: {
    path: 'vendorpayments',
    type: 'bill_payment',
    list: 'vendorpayments',
    root: 'vendorpayment',
    id: 'payment_id',
  },
  names: {
    document: 'bill',
    contact: 'vendor_id',
    account: 'paid_through_account_id',
    parts: 'bills',
    partId: 'bill_id',
  },
  isTimed: true,
};

const createIn =
  <R>({ names }: Role, target: Target<Paid, R>) =>
  async (
    ctx: CallContext,
    input: PaymentCreate | BillPaymentCreate,
  ): Promise<Result<R>> => {
    const currency = await contactCurrency(ctx, input.contactId);
    if (!currency.ok) {
      return currency;
    }
    return currency.value === input.currency
      ? await createOne(ctx, target, { body: paidTo(input, names) })
      : refused('currency', 'A payment is in the currency of its contact.');
  };

const handlerOf = <R>(role: Role, target: Target<Paid, R>) => ({
  ...readsOf(target),
  create: createIn(role, target),
  delete: deleteOf(role.source),
});

export const payments = handlerOf(
  RECEIVED,
  targetOf(RECEIVED, Payment),
) satisfies HandlerOf<'payment'>;

export const billPayments = handlerOf(
  PAID_OUT,
  targetOf(PAID_OUT, BillPayment),
) satisfies HandlerOf<'bill_payment'>;
