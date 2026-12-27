import {
  JournalEntryCreate,
  JournalEntryUpdate,
  LedgerQuery,
  PaymentCreate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../src/v3/journal';
import { ledger } from '../../src/v3/ledger';
import { billPayments, payments } from '../../src/v3/payment';
import { callContext, mockHttp, one, pageOf } from '../mock';
import {
  CURRENCIES,
  DONE,
  DOWN,
  GONE,
  codeOf,
  pathOf,
  pathsOf,
  requests,
} from './records';

const id = RemoteId.parse('7');

const paid = (fields: object = {}) => ({
  payment_id: '7',
  customer_id: '3',
  vendor_id: '3',
  date: '2026-01-20',
  amount: 60,
  ...fields,
});

const contact = (currency: string) =>
  one('contact', { contact_id: '3', currency_code: currency });

describe('a payment of a customer', () => {
  it('that failed is void, and what was paid back is not left', async () => {
    const { http } = mockHttp([
      one(
        'payment',
        paid({
          currency_code: 'USD',
          status: 'failure',
          amount_refunded: 20,
          invoices: [{ invoice_id: '9', amount_applied: 30 }],
        }),
      ),
    ]);
    const found = await payments.get(callContext(http), id);
    expect(found.ok && found.value).toMatchObject({
      status: 'void',
      unallocated: 1000,
      allocations: [{ documentType: 'invoice', documentId: '9', amount: 3000 }],
    });
  });

  const input = PaymentCreate.parse({
    contactId: '3',
    date: '2026-01-20',
    currency: 'USD',
    amount: 6000,
    allocations: [],
  });
  it.each([
    ['is in another currency', [contact('EUR')], 'unsupported', 'currency'],
    ['is not there', [GONE], 'rejected', 'contactId'],
    ['cannot be read', [DOWN], 'unavailable', undefined],
    ['has no currency', [contact('')], 'response_invalid', undefined],
  ])('is not made when its contact %s', async (_name, answers, code, path) => {
    const { http } = mockHttp(answers);
    const made = await payments.create(callContext(http), input);
    expect([codeOf(made), pathOf(made)]).toEqual([code, path]);
  });
});

describe('a payment to a vendor', () => {
  it.each([
    [
      'the currencies cannot be read',
      { currency_id: '1' },
      DOWN,
      'unavailable',
    ],
    [
      'it has a currency that is not known',
      { currency_id: '8' },
      CURRENCIES,
      'response_invalid',
    ],
    ['it has no currency', {}, CURRENCIES, 'response_invalid'],
  ])('fails when %s', async (_name, fields, answer, code) => {
    const { http } = mockHttp([one('vendorpayment', paid(fields)), answer]);
    expect(codeOf(await billPayments.get(callContext(http), id))).toBe(code);
  });

  it('without documents is all left', async () => {
    const { http } = mockHttp([
      one('vendorpayment', paid({ currency_id: 1, balance: 60 })),
      CURRENCIES,
    ]);
    const found = await billPayments.get(callContext(http), id);
    expect(found.ok && found.value).toMatchObject({
      currency: 'USD',
      allocations: [],
      unallocated: 6000,
    });
  });
});

const journal = (fields: object = {}) =>
  one('journal', {
    journal_id: '7',
    journal_date: '2026-01-31',
    currency_code: 'USD',
    status: 'draft',
    line_items: [
      { account_id: '5', debit_or_credit: 'debit', amount: 1 },
      { account_id: '4', debit_or_credit: 'credit', amount: 1 },
    ],
    ...fields,
  });
const PUBLISHED = journal({ status: 'published' });

describe('a journal', () => {
  const lines = [
    { accountId: '5', side: 'debit', amount: 100, tracking: [] },
    { accountId: '4', side: 'credit', amount: 100, tracking: [] },
  ];
  const input = (post: boolean, currency = 'USD') =>
    JournalEntryCreate.parse({ date: '2026-01-31', currency, lines, post });

  it('that comes back as a draft is published when it belongs in the books', async () => {
    const { http, sent } = mockHttp([CURRENCIES, journal(), DONE, PUBLISHED]);
    const made = await journalEntries.create(callContext(http), input(true));
    expect(made.ok && made.value.status).toBe('posted');
    expect(pathsOf(sent)[2]).toBe('POST journals/7/status/publish');
  });

  it('stays a draft', async () => {
    const { http, sent } = mockHttp([CURRENCIES, journal(), journal()]);
    const made = await journalEntries.create(callContext(http), input(false));
    expect(made.ok && made.value.status).toBe('draft');
    expect(requests(sent)[1]?.[1]).toMatchObject({ status: 'draft' });
  });

  it.each([
    [[CURRENCIES], 'GBP', 'rejected'],
    [[CURRENCIES, DOWN], 'USD', 'unavailable'],
    [[CURRENCIES, journal(), DOWN], 'USD', 'unavailable'],
  ])('is not made with %#', async (answers, currency, code) => {
    const { http } = mockHttp(answers);
    const made = await journalEntries.create(
      callContext(http),
      input(true, currency),
    );
    expect(codeOf(made)).toBe(code);
  });

  it.each([
    ['is published', { post: true }, [journal(), DONE, PUBLISHED], ''],
    ['is not there', { memo: 'x' }, [GONE], 'not_found'],
    ['is in the books already', { post: false }, [PUBLISHED], 'unsupported'],
    ['refuses the change', { memo: 'x' }, [PUBLISHED, DOWN], 'unavailable'],
    [
      'cannot be read',
      { memo: 'x' },
      [journal({ currency_code: '' }), journal({ currency_code: '' })],
      'response_invalid',
    ],
  ])('that %s', async (_name, changes, answers, code) => {
    const { http, sent } = mockHttp(answers);
    const changed = await journalEntries.update(
      callContext(http),
      id,
      JournalEntryUpdate.parse(changes),
    );
    expect(codeOf(changed)).toBe(code);
    expect(sent).toHaveLength(answers.length);
  });
});

const JANUARY = { from: '2026-01-01', to: '2026-01-31' };

const posting = (fields: object = {}) => ({
  categorized_transaction_id: '81',
  transaction_type: 'invoice',
  transaction_id: '9',
  transaction_date: '2026-01-02',
  account_id: '4',
  currency_code: 'USD',
  debit_or_credit: 'debit',
  debit_amount: 10,
  credit_amount: '',
  ...fields,
});
const lines = (rows: readonly object[], hasMore = false) =>
  pageOf('transactions', rows, hasMore);

const page = async (
  fields: object,
  answers: Parameters<typeof mockHttp>[0],
) => {
  const { http, sent } = mockHttp(answers);
  const query = LedgerQuery.parse({ ...JANUARY, ...fields });
  return { found: await ledger.list(callContext(http), query), sent };
};

describe('the ledger', () => {
  it('goes through the pages of each account', async () => {
    const chart = pageOf('chartofaccounts', [
      { account_id: '4' },
      { account_id: 5 },
    ]);
    const first = await page({}, [chart, lines([posting()], true), CURRENCIES]);
    const { found } = first;
    expect(found.ok && found.value.items).toEqual([
      {
        id: '4:81',
        sourceType: 'invoice',
        sourceId: '9',
        date: '2026-01-02',
        accountId: '4',
        side: 'debit',
        amount: 1000,
        currency: 'USD',
        homeAmount: 1000,
        tracking: [],
      },
    ]);
    const second = await page(
      { cursor: found.ok ? found.value.nextCursor : '' },
      [lines([])],
    );
    const third = await page(
      { cursor: second.found.ok ? second.found.value.nextCursor : '' },
      [lines([])],
    );
    expect(third.found).toEqual({ ok: true, value: { items: [] } });
    expect(
      [...first.sent.slice(1, 2), ...second.sent, ...third.sent].map(
        ({ query }) => [query?.['account_id'], query?.['page']],
      ),
    ).toEqual([
      ['4', '1'],
      ['4', '2'],
      ['5', '1'],
    ]);
  });

  it('asks for nothing without an account', async () => {
    const { found, sent } = await page({ accountIds: [] }, []);
    expect(found).toEqual({ ok: true, value: { items: [] } });
    expect(sent).toEqual([]);
  });

  it('asks for the journal of a type that has no unified name under its own', async () => {
    const view = {
      line_items: [
        { account_id: '5', debit_or_credit: 'debit', amount: 10 },
        { account_id: '4', debit_or_credit: 'credit', amount: 10 },
        { account_id: '4', debit_or_credit: 'debit', amount: 3 },
        {
          account_id: '4',
          debit_or_credit: 'debit',
          amount: 10,
          bcy_amount: 11,
        },
      ],
    };
    const { found, sent } = await page({ accountIds: ['4'] }, [
      lines([posting({ transaction_type: 'expense', currency_code: 'EUR' })]),
      CURRENCIES,
      one('journal', view),
    ]);
    expect(found.ok && found.value.items[0]).toMatchObject({
      sourceType: 'other',
      amount: 1000,
      homeAmount: 1100,
    });
    expect(sent.at(-1)?.query).toMatchObject({ entity_type: 'expense' });
  });

  const euros = lines([posting({ currency_code: 'EUR' })]);

  it.each([
    ['the accounts', {}, [DOWN], 'unavailable'],
    ['the transactions', { accountIds: ['4'] }, [DOWN], 'unavailable'],
    [
      'a transaction',
      { accountIds: ['4'] },
      [lines([{ account_id: '4' }])],
      'response_invalid',
    ],
    [
      'the currencies',
      { accountIds: ['4'] },
      [lines([posting()]), DOWN],
      'unavailable',
    ],
    [
      'the home currency',
      { accountIds: ['4'] },
      [lines([posting()]), pageOf('currencies', [])],
      'response_invalid',
    ],
    [
      'the journal',
      { accountIds: ['4'] },
      [euros, CURRENCIES, DOWN],
      'unavailable',
    ],
    [
      'the amount in the home currency',
      { accountIds: ['4'] },
      [euros, CURRENCIES, one('journal', { line_items: [] })],
      'response_invalid',
    ],
  ])('fails without %s', async (_name, fields, answers, code) => {
    const { found } = await page(fields, answers);
    expect(codeOf(found)).toBe(code);
  });
});
