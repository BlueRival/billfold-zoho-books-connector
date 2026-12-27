// The requests of the API. Written from (read 2026-12-27):
// - https://www.zoho.com/books/api/v3/oauth/ (the header "Zoho-oauthtoken {access_token}", and `api_domain`)
// - https://www.zoho.com/books/api/v3/introduction/ (`organization_id` in every call, and the limits)
// - https://www.zoho.com/books/api/v3/invoices/ (a body is JSON)
// 100 requests a minute are allowed, so one can wait for most of a minute before it is sent.

import type {
  CallContext,
  HttpRequest,
  JsonValue,
} from '@billfold/server/connector';
import { apiUrl } from '../centers';

/** What a request asks for. A value that is undefined is left out. */
export type Query = Readonly<Record<string, string | undefined>>;

/** What a read asks for. */
export interface Asking {
  /** The name of the call in the log, for example `account.list`. */
  readonly operation: string;
  /** For example `chartofaccounts`. */
  readonly path: string;
  readonly query?: Query;
}

const TIMEOUT_MS = 90_000;

const requestOf = (
  { tenant, credentials }: CallContext,
  { operation, path, query = {} }: Asking,
) => ({
  url: apiUrl(credentials, path),
  query: {
    organization_id: tenant.tenantId,
    ...Object.fromEntries(
      Object.entries(query).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, value]],
      ),
    ),
  },
  operation,
  auth: { kind: 'token', scheme: 'Zoho-oauthtoken' } as const,
  timeoutMs: TIMEOUT_MS,
});

/** A read of a path. */
export const read = (ctx: CallContext, asking: Asking): HttpRequest => ({
  ...requestOf(ctx, asking),
  method: 'GET',
  retrySafe: true,
});

export interface Write extends Asking {
  readonly method: 'POST' | 'PUT' | 'DELETE';
  readonly body?: Readonly<Record<string, JsonValue>>;
}

/** A write to a path. A new record sent twice is made twice, and every other write has the same effect again. */
export const write = (ctx: CallContext, asking: Write): HttpRequest => ({
  ...requestOf(ctx, asking),
  method: asking.method,
  ...(asking.body === undefined
    ? {}
    : { body: { kind: 'json', value: asking.body } }),
  retrySafe: asking.body === undefined || asking.method !== 'POST',
});
