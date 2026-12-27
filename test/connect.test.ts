// The connector and core together, as a host uses them: a sign-in, then two reads
// through the handle. Everything else about the connector is tested on its own.

import { connect, finishSignIn, startSignIn } from '@billfold/server';
import { FakeClock, mockFetch } from '@billfold/server/testkit';
import type { Answer, SentRequest } from '@billfold/server/testkit';
import { expect, it } from 'vitest';
import { zohoBooks } from '../src';
import { SETTINGS, START } from './mock';

const API = 'https://www.zohoapis.eu/books/v3';

// Each answer has the form that the manual shows, with invented values.
const ANSWERS: Readonly<Record<string, Answer>> = {
  'POST https://accounts.zoho.eu/oauth/v2/token': {
    body: {
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      api_domain: 'https://www.zohoapis.eu',
      token_type: 'Bearer',
      expires_in: 3600,
    },
  },
  [`GET ${API}/organizations`]: {
    body: {
      code: 0,
      organizations: [{ organization_id: '7001', name: 'Northwind Bakery' }],
    },
  },
  [`GET ${API}/organizations/7001`]: {
    body: {
      code: 0,
      organization: {
        organization_id: '7001',
        name: 'Northwind Bakery',
        currency_code: 'EUR',
        fiscal_year_start_month: 3,
      },
    },
  },
  [`GET ${API}/chartofaccounts`]: {
    body: {
      code: 0,
      chartofaccounts: [
        {
          account_id: '1200',
          account_name: 'Checking',
          account_type: 'bank',
          is_active: true,
        },
      ],
      page_context: { has_more_page: false },
    },
  },
};

const answer = ({ method, url }: SentRequest): Answer =>
  ANSWERS[`${method} ${url.split('?')[0] ?? ''}`] ?? { status: 404 };

it('signs in, then reads through the handle', async () => {
  const { fetch, sent } = mockFetch(answer);
  const shared = {
    connector: zohoBooks,
    options: SETTINGS,
    clock: new FakeClock(START),
    fetch,
  };
  const started = await startSignIn({
    ...shared,
    access: 'read_write',
    redirectUri: 'https://app.test/callback',
    state: 'state-1',
  });
  if (!started.ok) {
    throw new Error(started.error.code);
  }
  const finished = await finishSignIn({
    ...shared,
    session: started.value.session,
    callbackParams: {
      code: 'code-1',
      state: 'state-1',
      'accounts-server': 'https://accounts.zoho.eu',
    },
  });
  if (!finished.ok) {
    throw new Error(finished.error.code);
  }
  const { credentials } = finished.value;
  const books = await connect({
    ...shared,
    credentials,
    companyId: '7001',
    updateCredentials: async refresh => await refresh(credentials),
  });
  if (!books.ok) {
    throw new Error(books.error.code);
  }

  const company = await books.value.company.get();
  const accounts = await books.value.accounts.list();
  expect(company.ok && company.value).toMatchObject({
    homeCurrency: 'EUR',
    fiscalYearStartMonth: 4,
  });
  expect(accounts.ok && accounts.value.items.map(({ name }) => name)).toEqual([
    'Checking',
  ]);
  expect(sent.at(-1)?.url).toContain('organization_id=7001');
  expect(sent.at(-1)?.headers).toMatchObject({
    authorization: 'Zoho-oauthtoken access-1',
  });
});
