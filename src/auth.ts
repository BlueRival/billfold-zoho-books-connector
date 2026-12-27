// Sign-in for Zoho: OAuth 2.0 with an authorization code. One sign-in reaches every organization of the user.
// Written from (read 2026-12-27) https://www.zoho.com/books/api/v3/oauth/:
// - `access_type=offline` gives a refresh token, and `prompt=consent` gives one at every sign-in;
// - an access token lives an hour. A refresh token lives until the user revokes it, and a refresh gives no
//   new one. A user has 20 of them at most, and one more ends the oldest;
// - the callback names the sign-in service of the user in `accounts-server`, and only that one takes the code.
//   The answer names the address of the API in `api_domain`. Both are kept with the credentials;
// - the token address "does not support sending params" in the body: "ensure that you include the parameters
//   in the query string";
// - it names the errors, and not their status, so the error in the body decides.
// The organizations are from https://www.zoho.com/books/api/v3/organizations/.

import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  AuthContext,
  Classification,
  ConnectorAuth,
  HttpRequest,
  HttpResponse,
  Result,
} from '@billfold/server/connector';
import type { Access } from '@billfold/server';
import { z } from 'zod';
import { CENTERS, apiUrl, centerAt } from './centers';
import { readJson } from './json';
import type { Settings } from './options';
import { Id } from './v3/map/common';

const Token = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().positive(),
  refresh_token: z.string().min(1).optional(),
  api_domain: z.string(),
});

const Organizations = z.object({
  organizations: z.array(z.object({ organization_id: Id, name: z.string() })),
});

const OAuthError = z.object({ error: z.string() });

/** What the error of the sign-in service means. */
function faultOf(status: number, fault = String(status)): Classification {
  // "Access Denied" says that there were more than 10 tokens in 10 minutes.
  if (status === 429 || fault.toLowerCase() === 'access denied') {
    return { kind: 'retry', reason: 'rate_limited' };
  }
  const code = fault.startsWith('invalid_client')
    ? 'config_invalid'
    : 'auth_required';
  return { kind: 'error', code, vendorCode: fault };
}

/** What an answer of the sign-in service means. */
export function classifyOAuth({
  status,
  bodyText,
}: HttpResponse): Classification {
  if (status >= 500) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  const fault = readJson(bodyText, OAuthError)?.error;
  return status < 400 && fault === undefined
    ? { kind: 'ok' }
    : faultOf(status, fault);
}

interface Asking {
  /** The sign-in service of the user. */
  readonly accounts: string;
  readonly params: Readonly<Record<string, string>>;
}

const requestOf = (
  { clientId, clientSecret }: Settings,
  { accounts, params }: Asking,
): HttpRequest => ({
  method: 'POST',
  url: `${accounts}/oauth/v2/token`,
  query: { ...params, client_id: clientId, client_secret: clientSecret },
  operation: 'sign_in',
  // A code works once, and a refresh sent twice only makes one more token.
  retrySafe: params['grant_type'] === 'refresh_token',
  auth: 'none',
});

/** Asks the sign-in service for a token. */
async function readToken(
  { http, clock }: AuthContext,
  settings: Settings,
  asking: Asking,
): Promise<Result<Credentials>> {
  const answer = await http.json(requestOf(settings, asking), Token);
  if (!answer.ok) {
    return answer;
  }
  const { accounts, params } = asking;
  const token = answer.value.value;
  const api = centerAt('api', token.api_domain)?.api;
  const refreshToken = token.refresh_token ?? params['refresh_token'];
  if (api === undefined || refreshToken === undefined) {
    return err(createError('response_invalid'));
  }
  const endsAt = clock.now() + token.expires_in * 1000;
  return ok(
    Credentials.parse({
      accessToken: token.access_token,
      accessTokenExpiresAt: new Date(endsAt).toISOString(),
      refreshToken,
      attributes: { accounts, api },
    }),
  );
}

async function tenantsOf(
  { http }: AuthContext,
  credentials: Credentials,
): Promise<Result<readonly Tenant[]>> {
  const answer = await http.json(
    {
      method: 'GET',
      url: apiUrl(credentials, 'organizations'),
      headers: { authorization: `Zoho-oauthtoken ${credentials.accessToken}` },
      operation: 'sign_in',
      retrySafe: true,
      auth: 'none',
    },
    Organizations,
  );
  return answer.ok
    ? ok(
        answer.value.value.organizations.map(({ organization_id: id, name }) =>
          Tenant.parse({ tenantId: id, name, attributes: {} }),
        ),
      )
    : answer;
}

/** Trades the code of the callback for credentials, and names the organizations they reach. */
async function exchanged(
  ctx: AuthContext,
  settings: Settings,
  { redirectUri, callbackParams }: Parameters<ConnectorAuth['exchange']>[1],
): ReturnType<ConnectorAuth['exchange']> {
  const { code, 'accounts-server': server } = callbackParams;
  // Without a code the user said no. An address that is not Zoho's must not get the secret.
  const accounts =
    server === undefined
      ? homeOf(settings)
      : centerAt('accounts', server)?.accounts;
  if (code === undefined || accounts === undefined) {
    return err(createError('auth_required'));
  }
  const credentials = await readToken(ctx, settings, {
    accounts,
    params: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    },
  });
  if (!credentials.ok) {
    return credentials;
  }
  const tenants = await tenantsOf(ctx, credentials.value);
  return tenants.ok
    ? ok({ credentials: credentials.value, tenants: tenants.value })
    : tenants;
}

/** The sign-in service in which the app was registered. */
const homeOf = ({ dataCenter }: Settings): string =>
  CENTERS[dataCenter].accounts;

const PARTS = [
  'contacts',
  'settings',
  'items',
  'invoices',
  'creditnotes',
  'customerpayments',
  'bills',
  'debitnotes',
  'vendorpayments',
  'accountants',
];

const scopeOf = (access: Access): string =>
  PARTS.map(
    part => `ZohoBooks.${part}.${access === 'read' ? 'READ' : 'ALL'}`,
  ).join(',');

/** The sign-in service that gave the credentials. */
const accountsOf = ({ attributes }: Credentials): string | undefined =>
  centerAt('accounts', attributes['accounts'])?.accounts;

async function revoked(
  { http }: AuthContext,
  credentials: Credentials,
): Promise<Result<void>> {
  const accounts = accountsOf(credentials);
  const { refreshToken: token } = credentials;
  if (accounts === undefined || token === undefined) {
    return err(createError('auth_required'));
  }
  const gone = await http.text({
    method: 'POST',
    url: `${accounts}/oauth/v2/token/revoke`,
    query: { token },
    operation: 'sign_out',
    retrySafe: true,
    auth: 'none',
  });
  return gone.ok ? ok(undefined) : gone;
}

/** The sign-in of the connector, with the app's keys. */
export function authOf(settings: Settings): ConnectorAuth {
  return {
    classify: classifyOAuth,
    signInUrl: ({ redirectUri, state, access }) =>
      `${homeOf(settings)}/oauth/v2/auth?${new URLSearchParams({
        response_type: 'code',
        client_id: settings.clientId,
        redirect_uri: redirectUri,
        scope: scopeOf(access),
        state,
        access_type: 'offline',
        prompt: 'consent',
      }).toString()}`,
    exchange: async (ctx, callback) => await exchanged(ctx, settings, callback),
    refresh: async (ctx, credentials) => {
      const accounts = accountsOf(credentials);
      const { refreshToken } = credentials;
      return accounts === undefined || refreshToken === undefined
        ? err(createError('auth_required'))
        : await readToken(ctx, settings, {
            accounts,
            params: {
              grant_type: 'refresh_token',
              refresh_token: refreshToken,
            },
          });
    },
    revoke: revoked,
  };
}
