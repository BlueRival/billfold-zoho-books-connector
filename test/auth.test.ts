import { Credentials } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { authOf, classifyOAuth } from '../src/auth';
import { ATTRIBUTES, SETTINGS, authContext, mockAuthHttp, reply } from './mock';

const auth = authOf(SETTINGS);
const REDIRECT = 'https://app.test/callback';

const TOKEN = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  api_domain: 'https://www.zohoapis.eu',
  token_type: 'Bearer',
  expires_in: 3600,
};
const ORGANIZATIONS = {
  code: 0,
  organizations: [
    { organization_id: '7001', name: 'Northwind Bakery' },
    { organization_id: 7002, name: 'Northwind Mill' },
  ],
};
const CREDENTIALS = Credentials.parse({
  accessToken: 'access-1',
  accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
  refreshToken: 'refresh-1',
  attributes: ATTRIBUTES,
});
const params = {
  code: 'code-1',
  state: 'state-1',
  'accounts-server': 'https://accounts.zoho.eu',
};

const exchange = async (
  callbackParams: Readonly<Record<string, string>>,
  answers: Parameters<typeof mockAuthHttp>[0],
) => {
  const { http, sent } = mockAuthHttp(answers);
  const grant = await auth.exchange(authContext(http), {
    redirectUri: REDIRECT,
    callbackParams,
  });
  return { grant, sent };
};

describe('the sign-in address', () => {
  it.each([
    ['read', 'READ'],
    ['read_write', 'ALL'],
  ] as const)('for %s asks for %s', (access, scope) => {
    const url = new URL(
      auth.signInUrl({ redirectUri: REDIRECT, state: 's', access }),
    );
    const { scope: scopes, ...rest } = Object.fromEntries(url.searchParams);
    expect(url.origin + url.pathname).toBe(
      'https://accounts.zoho.com/oauth/v2/auth',
    );
    expect(rest).toEqual({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: REDIRECT,
      state: 's',
      access_type: 'offline',
      prompt: 'consent',
    });
    expect(scopes?.split(',')).toContain(`ZohoBooks.contacts.${scope}`);
  });
});

describe('the exchange of a code', () => {
  it('goes to the data center of the user, and gives every organization', async () => {
    const { grant, sent } = await exchange(params, [
      reply(TOKEN),
      reply(ORGANIZATIONS),
    ]);
    expect(grant.ok && grant.value).toEqual({
      credentials: CREDENTIALS,
      tenants: [
        { tenantId: '7001', name: 'Northwind Bakery', attributes: {} },
        { tenantId: '7002', name: 'Northwind Mill', attributes: {} },
      ],
    });
    expect(sent[0]).toMatchObject({
      url: 'https://accounts.zoho.eu/oauth/v2/token',
      retrySafe: false,
      query: {
        grant_type: 'authorization_code',
        code: 'code-1',
        redirect_uri: REDIRECT,
        client_id: 'client-1',
        client_secret: 'secret-1',
      },
    });
    expect(sent[1]).toMatchObject({
      url: 'https://www.zohoapis.eu/books/v3/organizations',
      headers: { authorization: 'Zoho-oauthtoken access-1' },
    });
  });

  it('goes to the data center of the app when the callback names none', async () => {
    const { sent } = await exchange({ code: 'code-1' }, [
      reply({ error: 'invalid_code' }),
    ]);
    expect(sent[0]?.url).toBe('https://accounts.zoho.com/oauth/v2/token');
  });

  it('never gives the secret to an address that is not in the list', async () => {
    const { grant, sent } = await exchange(
      { ...params, 'accounts-server': 'https://accounts.zoho.example' },
      [],
    );
    expect(grant.ok ? '' : grant.error.code).toBe('auth_required');
    expect(sent).toEqual([]);
  });

  it.each([
    ['there is no code', { error: 'access_denied' }, [], 'auth_required'],
    [
      'the code is wrong, with a status of 200',
      { ...params, 'accounts-server': 'https://accounts.zoho.eu/' },
      [reply({ error: 'invalid_code' })],
      'auth_required',
    ],
    [
      'the API is at an address that is not in the list',
      params,
      [reply({ ...TOKEN, api_domain: 'https://zohoapis.example' })],
      'response_invalid',
    ],
    [
      'the organizations cannot be read',
      params,
      [reply(TOKEN), reply({}, 503)],
      'unavailable',
    ],
  ])('fails when %s', async (_name, callbackParams, answers, code) => {
    const { grant } = await exchange(callbackParams, answers);
    expect(grant.ok ? '' : grant.error.code).toBe(code);
  });
});

describe('a refresh', () => {
  it('keeps the refresh token, since the answer has none', async () => {
    const { refresh_token: _none, ...fresh } = TOKEN;
    const { http, sent } = mockAuthHttp([
      reply({ ...fresh, access_token: 'access-2' }),
    ]);
    const next = await auth.refresh(authContext(http), CREDENTIALS);
    expect(next.ok && next.value).toEqual({
      ...CREDENTIALS,
      accessToken: 'access-2',
    });
    expect(sent[0]).toMatchObject({
      url: 'https://accounts.zoho.eu/oauth/v2/token',
      query: { grant_type: 'refresh_token', refresh_token: 'refresh-1' },
    });
  });
});

const without = (name: 'refreshToken' | 'attributes'): Credentials =>
  Credentials.parse({
    ...Object.fromEntries(
      Object.entries(CREDENTIALS).filter(([field]) => field !== name),
    ),
    ...(name === 'attributes' ? { attributes: {} } : {}),
  });

describe('credentials that miss their refresh token or their address', () => {
  it.each(['refreshToken', 'attributes'] as const)(
    'without %s ask for a new sign-in',
    async name => {
      const { http, sent } = mockAuthHttp([]);
      const ctx = authContext(http);
      const next = await auth.refresh(ctx, without(name));
      const gone = await auth.revoke?.(ctx, without(name));
      expect(next.ok ? '' : next.error.code).toBe('auth_required');
      expect(gone?.ok).toBe(false);
      expect(sent).toEqual([]);
    },
  );
});

describe('the end of the access', () => {
  it.each([
    [200, true],
    [400, false],
  ])('with an answer of %d', async (status, isGone) => {
    const { http, sent } = mockAuthHttp([reply({}, status)]);
    const gone = await auth.revoke?.(authContext(http), CREDENTIALS);
    expect(gone?.ok).toBe(isGone);
    expect(sent[0]).toMatchObject({
      url: 'https://accounts.zoho.eu/oauth/v2/token/revoke',
      query: { token: 'refresh-1' },
    });
  });
});

const error = (code: string, vendorCode: string) => ({
  kind: 'error',
  code,
  vendorCode,
});

describe('an answer of the sign-in', () => {
  it.each([
    [200, '{}', { kind: 'ok' }],
    [429, '', { kind: 'retry', reason: 'rate_limited' }],
    [
      200,
      '{"error":"Access Denied"}',
      { kind: 'retry', reason: 'rate_limited' },
    ],
    [500, '', { kind: 'retry', reason: 'unavailable' }],
    [
      200,
      '{"error":"invalid_client_secret"}',
      error('config_invalid', 'invalid_client_secret'),
    ],
    [400, 'no JSON', error('auth_required', '400')],
  ])('%d %s', (status, bodyText, meaning) => {
    expect(classifyOAuth({ status, bodyText, headers: {} })).toEqual(meaning);
  });
});
