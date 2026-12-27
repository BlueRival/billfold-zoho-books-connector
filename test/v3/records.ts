// What the tests of the adapter have in common.

import type { Result } from '@billfold/server';
import type { mockHttp } from '../mock';
import { one, pageOf, reply } from '../mock';

export const DOWN = reply({}, 503);
export const GONE = reply({ code: 1002, message: 'It does not exist.' }, 400);
export const DONE = reply({ code: 0, message: 'success' });

/** The currencies of an organization that keeps its books in dollars. */
export const CURRENCIES = pageOf('currencies', [
  { currency_id: 1, currency_code: 'USD', is_base_currency: true },
  { currency_id: 2, currency_code: 'EUR', is_base_currency: false },
]);

export const line = (fields: object = {}) => ({
  line_item_id: '91',
  item_id: '51',
  name: 'Bread',
  rate: 10,
  quantity: 1,
  item_total: 10,
  tags: [],
  ...fields,
});

/** An invoice of 10.00 with one line. */
export const invoice = (fields: object = {}) => ({
  invoice_id: '9',
  invoice_number: 'N-1',
  customer_id: '3',
  status: 'sent',
  date: '2026-01-02',
  currency_code: 'USD',
  line_items: [line()],
  total: 10,
  balance: 10,
  ...fields,
});

export const invoiceOf = (fields: object = {}) =>
  one('invoice', invoice(fields));

export const codeOf = <T>(found: Result<T>): string =>
  found.ok ? '' : found.error.code;

/** The path of the first issue. */
export const pathOf = <T>(found: Result<T>): string | undefined =>
  found.ok ? undefined : found.error.issues?.[0]?.path;

/** What was sent: the method, the path, and the body. */
export const requests = (sent: ReturnType<typeof mockHttp>['sent']) =>
  sent.map(({ method, url, body }) => [
    `${method} ${url.replace('https://www.zohoapis.eu/books/v3/', '')}`,
    body?.kind === 'json' ? body.value : undefined,
  ]);

export const pathsOf = (sent: ReturnType<typeof mockHttp>['sent']) =>
  requests(sent).map(([path]) => path);
