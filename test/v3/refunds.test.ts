import { RefundCreate, RemoteId, VendorRefundCreate } from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { refunds, vendorRefunds } from '../../src/v3/refund';
import { callContext, mockHttp, one, pageOf, reply } from '../mock';
import { DONE, DOWN, GONE, codeOf, pathOf, pathsOf } from './records';

const payment = (fields: object = {}) => ({
  payment_id: '7',
  customer_id: '3',
  currency_code: 'USD',
  ...fields,
});
const credit = (fields: object = {}) =>
  one('creditnote', {
    creditnote_id: '5',
    customer_id: '3',
    currency_code: 'USD',
    ...fields,
  });
const refund = (id: string, fields: object = {}) => ({
  payment_refund_id: id,
  creditnote_refund_id: id,
  creditnote_id: '5',
  date: '2026-01-22',
  amount: 10,
  ...fields,
});
const paidBack = (...ids: readonly string[]) =>
  pageOf(
    'payment_refunds',
    ids.map(id => refund(id)),
  );

const NOTHING = pageOf('creditnote_refunds', []);

/** Both pages of the refunds, or the first error. */
const listed = async (answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  const first = await refunds.list(callContext(http), {});
  const cursor = first.ok ? first.value.nextCursor : undefined;
  const second =
    cursor === undefined
      ? first
      : await refunds.list(callContext(http), { cursor });
  return { first, second, sent };
};

describe('the refunds of customers', () => {
  it('of payments come after those of credits, and only of payments with a refund', async () => {
    const { second, sent } = await listed([
      NOTHING,
      pageOf('customer_payments', [
        payment({ payment_id: '6', amount_refunded: 0 }),
        payment({ amount_refunded: 10 }),
      ]),
      paidBack('71'),
      one('payment', payment()),
      paidBack('71'),
    ]);
    expect(second.ok && second.value.items).toMatchObject([
      {
        id: 'payment:7:71',
        amount: 1000,
        allocations: [{ documentType: 'payment', documentId: '7' }],
      },
    ]);
    expect(second.ok && second.value.nextCursor).toBeUndefined();
    expect(pathsOf(sent)).toEqual([
      'GET creditnotes/refunds',
      'GET customerpayments',
      'GET customerpayments/7/refunds',
      'GET customerpayments/7',
      'GET customerpayments/7/refunds/71',
    ]);
  });

  it('leave out one that was deleted since, and a payment that was', async () => {
    const { first } = await listed([
      pageOf('creditnote_refunds', [refund('51'), refund('52')]),
      credit(),
      GONE,
      one('creditnote_refund', refund('52')),
      DOWN,
    ]);
    expect(first.ok && first.value.items.map(({ id }) => id)).toEqual([
      'credit:5:52',
    ]);
    const { second } = await listed([
      NOTHING,
      pageOf('customer_payments', [payment()]),
      GONE,
    ]);
    expect(second.ok && second.value.items).toEqual([]);
  });

  it.each([
    ['the list', [DOWN], 'unavailable'],
    [
      'the credit',
      [pageOf('creditnote_refunds', [refund('51')]), DOWN],
      'unavailable',
    ],
    [
      'the refund',
      [pageOf('creditnote_refunds', [refund('51')]), credit(), DOWN],
      'unavailable',
    ],
    ['the payments', [NOTHING, DOWN], 'unavailable'],
    [
      'the refunds of a payment',
      [NOTHING, pageOf('customer_payments', [payment()]), DOWN],
      'unavailable',
    ],
    [
      'a payment without an id',
      [NOTHING, pageOf('customer_payments', [{}])],
      'response_invalid',
    ],
    [
      'a refund without an id',
      [pageOf('creditnote_refunds', [{}])],
      'response_invalid',
    ],
  ])('give the error of %s', async (_name, answers, code) => {
    const { second } = await listed(answers);
    expect(codeOf(second)).toBe(code);
  });

  it.each([
    ['an id that is none', 'other:5:51', [], 'not_found'],
    ['an id with too many parts', 'credit:5:51:1', [], 'not_found'],
    ['a credit that is gone', 'credit:5:51', [GONE], 'not_found'],
    ['a refund that is gone', 'credit:5:51', [credit(), GONE], 'not_found'],
    [
      'another refund',
      'credit:5:51',
      [credit(), one('creditnote_refund', refund('9'))],
      'response_invalid',
    ],
    [
      'a refund without a date',
      'credit:5:51',
      [credit(), one('creditnote_refund', refund('51', { date: null }))],
      'response_invalid',
    ],
    [
      'a currency that cannot be read',
      'credit:5:51',
      [
        credit({ currency_code: undefined }),
        one('creditnote_refund', refund('51')),
        DOWN,
      ],
      'unavailable',
    ],
  ])('are not read with %s', async (_name, id, answers, code) => {
    const { http } = mockHttp(answers);
    const found = await refunds.get(callContext(http), RemoteId.parse(id));
    expect(codeOf(found)).toBe(code);
  });

  it('are deleted under the record that they pay back', async () => {
    const { http, sent } = mockHttp([DONE]);
    const context = callContext(http);
    const id = RemoteId.parse('payment:7:71');
    expect(await refunds.delete(context, id)).toMatchObject({ ok: true });
    expect(pathsOf(sent)).toEqual(['DELETE customerpayments/7/refunds/71']);
    const none = await refunds.delete(context, RemoteId.parse('71'));
    expect(codeOf(none)).toBe('not_found');
  });
});

const part = (fields: object = {}) => ({
  documentType: 'payment',
  documentId: '7',
  amount: 1000,
  ...fields,
});
const made = async (allocations: object, answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  const input = RefundCreate.parse({
    contactId: '3',
    date: '2026-01-22',
    currency: 'USD',
    amount: 1000,
    accountId: '12',
    allocations,
  });
  return { found: await refunds.create(callContext(http), input), sent };
};

describe('a new refund', () => {
  const there = one('payment', payment());

  // The manual shows a list as the answer, and does not say whether the earlier refunds are in it.
  it('of a payment is the one that was not there before', async () => {
    const answer = [
      there,
      paidBack('71'),
      paidBack('71', '72'),
      there,
      paidBack('71', '72'),
    ];
    const { found } = await made([part()], answer);
    expect(found).toMatchObject({ value: { id: 'payment:7:72' } });
  });

  it.each([
    ['nothing', [], []],
    [
      'two records',
      [part({ amount: 500 }), part({ documentId: '8', amount: 500 })],
      [],
    ],
    ['less than its amount', [part({ amount: 500 })], []],
  ])('is refused when it pays back %s', async (_name, parts, answers) => {
    const { found, sent } = await made(parts, answers);
    expect([codeOf(found), pathOf(found)]).toEqual([
      'unsupported',
      'allocations',
    ]);
    expect(sent).toEqual([]);
  });

  it.each([
    ['that is not there', [GONE], 'rejected', 'allocations.0.documentId'],
    ['that cannot be read', [DOWN], 'unavailable', undefined],
    [
      'of another contact',
      [one('payment', payment({ customer_id: '4' }))],
      'rejected',
      'contactId',
    ],
    [
      'in another currency',
      [one('payment', payment({ currency_code: 'EUR' }))],
      'unsupported',
      'currency',
    ],
    [
      'whose currency cannot be read',
      [one('payment', payment({ currency_code: undefined })), DOWN],
      'unavailable',
      undefined,
    ],
    ['whose refunds cannot be read', [there, DOWN], 'unavailable', undefined],
    [
      'that Zoho Books does not pay back',
      [there, paidBack(), reply({ code: 24016 }, 400)],
      'rejected',
      undefined,
    ],
  ])('is not made for a payment %s', async (_name, answers, code, path) => {
    const { found } = await made([part()], answers);
    expect([codeOf(found), pathOf(found)]).toEqual([code, path]);
  });

  it('that the answer does not name is not guessed', async () => {
    const { found } = await made([part()], [there, paidBack(), paidBack()]);
    expect(codeOf(found)).toBe('response_invalid');
  });
});

it('a refund from a vendor puts the money into its account', async () => {
  const vendorPayment = one('vendorpayment', payment({ vendor_id: '3' }));
  const answer = one('vendorpayment_refund', [
    {
      vendorpayment_refund_id: '81',
      date: '2026-01-22',
      amount: 10,
      to_account_id: '12',
    },
  ]);
  const { http, sent } = mockHttp([
    vendorPayment,
    pageOf('vendorpayment_refunds', []),
    answer,
    vendorPayment,
    answer,
  ]);
  const input = VendorRefundCreate.parse({
    contactId: '3',
    date: '2026-01-22',
    currency: 'USD',
    amount: 1000,
    accountId: '12',
    allocations: [part({ documentType: 'bill_payment' })],
  });
  const found = await vendorRefunds.create(callContext(http), input);
  expect(found).toMatchObject({
    value: { id: 'payment:7:81', accountId: '12' },
  });
  expect(sent[2]?.body).toMatchObject({
    value: { to_account_id: '12', amount: 10 },
  });
});
