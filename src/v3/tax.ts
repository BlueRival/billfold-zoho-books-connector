// Reads the taxes, and the groups of taxes, as tax rates. Written from
// https://www.zoho.com/books/api/v3/taxes/ (read 2026-12-27). One list holds both. A group has a path of its
// own, and nothing in an id tells which one it is, so one rate is looked for in the list. A tax cannot be
// archived, and it does not say whether it is for sales or for purchases.

import { TaxRate } from '@billfold/server';
import { createError, err } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { Id, Num, named, present } from './map/common';
import type { Mapped } from './map/common';
import { allOf, each, listOf, oneOf } from './reads';
import type { Target } from './reads';

const Tax = named(
  { id: 'tax_id' },
  z.object({ id: Id, tax_name: z.string(), tax_percentage: Num }),
);
type Tax = z.infer<typeof Tax>;

const rateFrom = (tax: Tax): Mapped<TaxRate> =>
  TaxRate.safeParse(
    present({
      id: tax.id,
      status: 'active',
      name: tax.tax_name,
      ratePercent: tax.tax_percentage,
    }),
  ).data;

const TAXES: Target<Tax, TaxRate> = {
  source: {
    path: 'settings/taxes',
    type: 'tax_rate',
    list: 'taxes',
    root: 'tax',
    id: 'tax_id',
  },
  schema: Tax,
  isWhole: true,
  complete: each(rateFrom),
};

export const taxRates = {
  list: listOf(TAXES),
  get: async (ctx, id) => {
    const all = await allOf(ctx, TAXES.source);
    if (!all.ok) {
      return all;
    }
    const found = all.value.find(
      ({ tax_id: own }) => Id.safeParse(own).data === id,
    );
    return found === undefined
      ? err(createError('not_found'))
      : await oneOf(ctx, TAXES, found);
  },
} satisfies HandlerOf<'tax_rate'>;
