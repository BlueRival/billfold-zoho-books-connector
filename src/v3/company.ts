// The organization as the unified CompanyInfo. Written from
// https://www.zoho.com/books/api/v3/organizations/ (read 2026-12-27).
// - `fiscal_year_start_month` is a number, and the example has 0. The months of a write are names from January
//   on, so 0 is read as January. The page does not say it, and a real organization has to confirm it.
// - The country is a name and not a code, so it is left out.

import { CompanyInfo, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CompanyHandler } from '@billfold/server/connector';
import { z } from 'zod';
import { Text, present } from './map/common';
import { read } from './request';

const Organization = z.object({
  organization: z.object({
    name: z.string(),
    currency_code: CurrencyCode,
    fiscal_year_start_month: z.int().min(0).max(11),
    tax_id_value: Text,
  }),
});

export const company: CompanyHandler = {
  get: async ctx => {
    const { tenantId } = ctx.tenant;
    const answer = await ctx.http.json(
      read(ctx, {
        operation: 'company.get',
        path: `organizations/${encodeURIComponent(tenantId)}`,
      }),
      Organization,
    );
    if (!answer.ok) {
      return answer;
    }
    const { organization: own } = answer.value.value;
    const info = CompanyInfo.safeParse(
      present({
        tenantId,
        name: own.name,
        homeCurrency: own.currency_code,
        fiscalYearStartMonth: own.fiscal_year_start_month + 1,
        fiscalYearStartDay: 1,
        taxNumber: own.tax_id_value,
      }),
    );
    return info.success ? ok(info.data) : err(createError('response_invalid'));
  },
};
