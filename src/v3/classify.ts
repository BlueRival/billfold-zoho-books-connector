// What an answer of the API means. Written from (read 2026-12-27):
// - https://www.zoho.com/books/api/v3/errors/ (the statuses, and an error as a code with a message)
// - https://www.zoho.com/books/api/v3/introduction/ (the codes of a 429: 45 for the day, 44 for the minute and
//   1070 for calls at the same time)
// Neither page names a header that says how long to wait after a 429.

import type { Classification, HttpResponse } from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from '../json';

const Fault = z.object({ code: z.union([z.string(), z.number()]) });

const DAY_CODE = '45';
// "Invoice does not exist." The status that comes with it is not stated.
const MISSING_CODE = '1002';

function refused(status: number, vendorCode: string): Classification {
  if (status === 404 || vendorCode === MISSING_CODE) {
    return { kind: 'error', code: 'not_found', vendorCode };
  }
  return status === 400
    ? { kind: 'error', code: 'rejected', reason: 'other', vendorCode }
    : { kind: 'error', code: 'internal', vendorCode };
}

export function classify({ status, bodyText }: HttpResponse): Classification {
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status >= 500) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  const code = String(readJson(bodyText, Fault)?.code ?? status);
  if (status === 429) {
    return {
      kind: 'retry',
      reason: code === DAY_CODE ? 'quota_exhausted' : 'rate_limited',
    };
  }
  return status === 401
    ? { kind: 'error', code: 'auth_required', vendorCode: code }
    : refused(status, code);
}
