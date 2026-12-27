import { Instant, RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS, accounts } from '../../src/v3/account';
import { oneOf } from '../../src/v3/reads';
import { apiUrl } from '../../src/centers';
import { ok } from '@billfold/server/connector';
import { classify } from '../../src/v3/classify';
import { company } from '../../src/v3/company';
import { contacts } from '../../src/v3/contact';
import { items } from '../../src/v3/item';
import { taxRates } from '../../src/v3/tax';
import { trackingCategories, trackingOptions } from '../../src/v3/tracking';
import { callContext, mockHttp, one, pageOf, reply } from '../mock';
import { DOWN, GONE, codeOf, pathsOf } from './records';

const account = (id: number | string, fields: object = {}) => ({
  account_id: id,
  account_name: 'Checking',
  account_type: 'bank',
  is_active: true,
  ...fields,
});

const contact = (id: string, fields: object = {}) => ({
  contact_id: id,
  contact_name: `Contact ${id}`,
  contact_type: 'vendor',
  ...fields,
});

const id = RemoteId.parse('7');

describe('a list', () => {
  it('goes on until the service says that there is no more', async () => {
    const { http, sent } = mockHttp([
      pageOf('chartofaccounts', [account(1)], true),
      pageOf('chartofaccounts', [account(2)]),
    ]);
    const first = await accounts.list(callContext(http), {
      pageSize: 500,
      modifiedSince: Instant.parse('2026-01-02T03:04:05.678Z'),
    });
    const cursor = first.ok ? first.value.nextCursor : undefined;
    const second = await accounts.list(callContext(http), {
      includeArchived: true,
      ...(cursor === undefined ? {} : { cursor }),
    });
    expect(second.ok && second.value).toMatchObject({ items: [{ id: '2' }] });
    expect(second.ok && second.value.nextCursor).toBeUndefined();
    expect(sent.map(({ query }) => query)).toEqual([
      {
        organization_id: '7001',
        filter_by: 'AccountType.Active',
        last_modified_time: '2026-01-02T03:04:05+0000',
        page: '1',
        per_page: '200',
      },
      {
        organization_id: '7001',
        filter_by: 'AccountType.All',
        page: '2',
        per_page: '200',
      },
    ]);
  });

  it('that says nothing about more ends with a page that is not full', async () => {
    const body = { code: 0, chartofaccounts: [account(1)], page_context: null };
    const { http } = mockHttp([reply(body), reply(body)]);
    const full = await accounts.list(callContext(http), { pageSize: 1 });
    const short = await accounts.list(callContext(http), { pageSize: 2 });
    expect(full.ok && full.value.nextCursor).toBeDefined();
    expect(short.ok && short.value.nextCursor).toBeUndefined();
  });

  it.each([
    ['the service is down', [DOWN], 'unavailable'],
    ['the list is missing', [reply({ code: 0 })], 'response_invalid'],
    [
      'an account has a type that is not known',
      [pageOf('chartofaccounts', [account(1, { account_type: 'magic' })])],
      'response_invalid',
    ],
    [
      'an account has no name',
      [pageOf('chartofaccounts', [{ account_id: '1' }])],
      'response_invalid',
    ],
  ])('fails when %s', async (_name, answers, code) => {
    const { http } = mockHttp(answers);
    expect(codeOf(await accounts.list(callContext(http), {}))).toBe(code);
  });

  it('refuses a cursor that is not its own', async () => {
    const { http } = mockHttp([]);
    const found = await accounts.list(callContext(http), { cursor: 'x' });
    expect(codeOf(found)).toBe('cursor_expired');
  });

  it('reads each contact, and leaves out one that is gone', async () => {
    const { http, sent } = mockHttp([
      pageOf('contacts', [contact('1'), contact('2')]),
      GONE,
      one('contact', contact('2')),
    ]);
    const found = await contacts.list(callContext(http), {});
    expect(found.ok && found.value.items.map(({ name }) => name)).toEqual([
      'Contact 2',
    ]);
    expect(pathsOf(sent)).toEqual([
      'GET contacts',
      'GET contacts/1',
      'GET contacts/2',
    ]);
  });

  it('keeps the contacts that changed since a time', async () => {
    const { http, sent } = mockHttp([
      pageOf('contacts', [
        contact('1', { last_modified_time: '2026-01-01T23:59:59+0530' }),
        contact('2', { last_modified_time: '2026-01-05T00:00:00+0530' }),
        contact('3'),
      ]),
      one('contact', contact('2')),
    ]);
    const found = await contacts.list(callContext(http), {
      includeArchived: true,
      modifiedSince: Instant.parse('2026-01-02T00:00:00Z'),
    });
    expect(found.ok && found.value.items).toHaveLength(1);
    expect(pathsOf(sent)).toEqual(['GET contacts', 'GET contacts/2']);
  });

  it.each([
    [[{ contact_name: 'No id' }], DOWN, 'response_invalid'],
    [[contact('1')], DOWN, 'unavailable'],
  ])('of contacts fails with %j', async (rows, answer, code) => {
    const { http } = mockHttp([pageOf('contacts', rows), answer]);
    expect(codeOf(await contacts.list(callContext(http), {}))).toBe(code);
  });
});

describe('one record', () => {
  it('is read with or without a name around it', async () => {
    const { http } = mockHttp([
      reply({ code: 0, ...account(7) }),
      one('chart_of_account', account('7', { is_active: false })),
    ]);
    const bare = await accounts.get(callContext(http), id);
    const named = await accounts.get(callContext(http), id);
    expect(bare.ok && bare.value).toMatchObject({ id: '7', status: 'active' });
    expect(named.ok && named.value.status).toBe('archived');
  });

  it('with an id that the service never makes is not asked for', async () => {
    const { http, sent } = mockHttp([]);
    const found = await accounts.get(
      callContext(http),
      RemoteId.parse('../contacts'),
    );
    expect(codeOf(found)).toBe('not_found');
    expect(sent).toEqual([]);
  });

  it('that nothing is made of is not found', async () => {
    const { http } = mockHttp([]);
    const none = {
      ...ACCOUNTS,
      complete: async () => await Promise.resolve(ok([])),
    };
    const found = await oneOf(callContext(http), none, account('7'));
    expect(codeOf(found)).toBe('not_found');
  });

  it('has no address without the one of the sign-in', () => {
    const { credentials } = callContext(mockHttp([]).http);
    expect(apiUrl({ ...credentials, attributes: {} }, 'items')).toBe(
      '/books/v3/items',
    );
  });

  it.each([
    [GONE, 'not_found'],
    [reply({ chart_of_account: 'x' }), 'response_invalid'],
  ])('fails with the answer %j', async (answer, code) => {
    const { http } = mockHttp([answer]);
    expect(codeOf(await accounts.get(callContext(http), id))).toBe(code);
  });
});

describe('a contact', () => {
  it('has the phone of its primary person, and no address that is empty', async () => {
    const { http } = mockHttp([
      one(
        'contact',
        contact('7', {
          status: 'inactive',
          company_name: ' ',
          billing_address: { address: '', zip: 90210 },
          shipping_address: { address: ' ', city: '' },
          contact_persons: [
            { first_name: 'Bo', is_primary_contact: false },
            { first_name: 'Ada', mobile: '555', is_primary_contact: true },
          ],
        }),
      ),
    ]);
    const found = await contacts.get(callContext(http), id);
    expect(found.ok && found.value).toEqual({
      id: '7',
      status: 'archived',
      name: 'Contact 7',
      isCustomer: false,
      isVendor: true,
      firstName: 'Ada',
      phone: '555',
      addresses: [{ kind: 'billing', postalCode: '90210' }],
    });
  });
});

describe('an item', () => {
  it.each([
    ['sales', 'service', ['service', true, false]],
    ['purchases', 'digital_service', ['service', false, true]],
    [undefined, undefined, ['non_inventory', true, true]],
  ])('that is for %s and a %s', async (kind, product, expected) => {
    const { http } = mockHttp([
      one('item', {
        item_id: '7',
        name: 'Baking',
        status: 'inactive',
        rate: 30,
        purchase_rate: 20,
        locations: [{ location_id: '1' }],
        ...(kind === undefined
          ? {}
          : { item_type: kind, product_type: product }),
      }),
    ]);
    const found = await items.get(callContext(http), id);
    expect(
      found.ok && [
        found.value.type,
        found.value.sales !== undefined,
        found.value.purchase !== undefined,
      ],
    ).toEqual(expected);
    expect(found.ok && found.value).toMatchObject({ status: 'archived' });
    expect(found.ok && found.value.quantityOnHand).toBeUndefined();
  });

  it('is asked for with those that are archived', async () => {
    const { http, sent } = mockHttp([pageOf('items', [])]);
    await items.list(callContext(http), { includeArchived: true });
    expect(sent[0]?.query).toMatchObject({ filter_by: 'Status.All' });
  });
});

describe('a tax rate', () => {
  it.each([
    [pageOf('taxes', []), 'not_found'],
    [DOWN, 'unavailable'],
  ])('is looked for in the list %#', async (answer, code) => {
    const { http } = mockHttp([answer]);
    expect(codeOf(await taxRates.get(callContext(http), id))).toBe(code);
  });
});

const tags = (fields: object = {}) =>
  reply({
    code: 0,
    reporting_tags: [
      { tag_id: '1', tag_name: 'Shop', is_active: true, is_class: true },
      { tag_id: '2', tag_name: 'Old', is_active: false, ...fields },
    ],
  });

const options = (...rows: readonly object[]) => pageOf('options', rows);

describe('tracking', () => {
  const north = { option_id: '11', option_name: 'North', is_active: true };

  it('has the class of the organization, and archived ones when asked', async () => {
    const { http } = mockHttp([tags(), tags()]);
    const active = await trackingCategories.list(callContext(http), {});
    const all = await trackingCategories.list(callContext(http), {
      includeArchived: true,
    });
    expect(active.ok && active.value.items).toEqual([
      { id: '1', status: 'active', name: 'Shop', kind: 'class' },
    ]);
    expect(all.ok && all.value.items[1]).toMatchObject({
      status: 'archived',
      kind: 'custom',
    });
  });

  it('has the options under other options, and archives those of an archived tag', async () => {
    const child = { option_id: '12', option_name: 'Harbor', is_active: false };
    const { http } = mockHttp([
      tags(),
      options({ ...north, children: [child] }),
      options({ ...north, option_id: '21' }),
    ]);
    const all = await trackingOptions.list(callContext(http), {
      includeArchived: true,
    });
    expect(
      all.ok &&
        all.value.items.map(({ id: own, status, parentId }) => [
          own,
          status,
          parentId,
        ]),
    ).toEqual([
      ['11', 'active', undefined],
      ['12', 'archived', '11'],
      ['21', 'archived', undefined],
    ]);
  });

  it.each([
    ['the tags fail', [DOWN], 'unavailable'],
    ['the options fail', [tags(), DOWN, DOWN], 'unavailable'],
    [
      'an option has no name',
      [tags(), options({ option_id: '11' }), options()],
      'response_invalid',
    ],
    [
      'there is no such option',
      [tags(), options(north), options()],
      'not_found',
    ],
  ])('of one option fails when %s', async (_name, answers, code) => {
    const { http } = mockHttp(answers);
    expect(codeOf(await trackingOptions.get(callContext(http), id))).toBe(code);
  });

  it('fails without the tags', async () => {
    const { http } = mockHttp([DOWN]);
    expect(codeOf(await trackingCategories.list(callContext(http), {}))).toBe(
      'unavailable',
    );
  });
});

describe('the company', () => {
  const own = { name: 'Northwind', currency_code: 'USD' };

  it.each([
    [DOWN, 'unavailable'],
    [
      one('organization', { ...own, name: '', fiscal_year_start_month: 0 }),
      'response_invalid',
    ],
  ])('fails with the answer %#', async (answer, code) => {
    const { http } = mockHttp([answer]);
    expect(codeOf(await company.get(callContext(http)))).toBe(code);
  });

  it('starts its year in January when the month is 0', async () => {
    const { http } = mockHttp([
      one('organization', { ...own, fiscal_year_start_month: 0 }),
    ]);
    const found = await company.get(callContext(http));
    expect(found.ok && found.value.fiscalYearStartMonth).toBe(1);
  });
});

const error = (code: string, vendorCode: string) => ({
  kind: 'error',
  code,
  vendorCode,
});

describe('an answer of the API', () => {
  it.each([
    [201, '{}', { kind: 'ok' }],
    [500, '', { kind: 'retry', reason: 'unavailable' }],
    [429, '{"code":44}', { kind: 'retry', reason: 'rate_limited' }],
    [429, '{"code":"45"}', { kind: 'retry', reason: 'quota_exhausted' }],
    [401, '{"code":57}', error('auth_required', '57')],
    [404, '', error('not_found', '404')],
    [400, '{"code":1002}', error('not_found', '1002')],
    [400, '{"code":15}', { ...error('rejected', '15'), reason: 'other' }],
    [405, '', error('internal', '405')],
  ])('%d %s', (status, bodyText, meaning) => {
    expect(classify({ status, bodyText, headers: {} })).toEqual(meaning);
  });
});
