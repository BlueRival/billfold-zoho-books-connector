// The currencies of the organization. Written from https://www.zoho.com/books/api/v3/currency/ (read
// 2026-12-27). A write names a currency by its id, and so does a payment to a vendor that is read.

import { CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { Id } from './map/common';
import { allOf, parsed } from './reads';

const Currency = z
  .object({
    currency_id: Id,
    currency_code: CurrencyCode,
    is_base_currency: z.boolean().nullish(),
  })
  .transform(one => ({
    id: one.currency_id,
    code: one.currency_code,
    isHome: one.is_base_currency === true,
  }));
export type Currency = z.infer<typeof Currency>;

export async function currenciesOf(
  ctx: CallContext,
): Promise<Result<readonly Currency[]>> {
  const found = await allOf(ctx, {
    path: 'settings/currencies',
    type: 'currency',
    list: 'currencies',
  });
  return found.ok ? parsed(found.value, Currency) : found;
}

/** The currency in which the organization keeps its books. */
export async function homeOf(ctx: CallContext): Promise<Result<CurrencyCode>> {
  const all = await currenciesOf(ctx);
  if (!all.ok) {
    return all;
  }
  const home = all.value.find(({ isHome }) => isHome);
  return home === undefined
    ? err(createError('response_invalid'))
    : ok(home.code);
}
