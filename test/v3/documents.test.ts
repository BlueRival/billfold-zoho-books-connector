import { InvoiceCreate, InvoiceUpdate, RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import {
  bills,
  creditNotes,
  invoices,
  vendorCredits,
} from '../../src/v3/document';
import { callContext, mockHttp, one } from '../mock';
import {
  CURRENCIES,
  DONE,
  DOWN,
  GONE,
  codeOf,
  invoice,
  invoiceOf,
  line,
  pathOf,
  pathsOf,
  requests,
} from './records';

const id = RemoteId.parse('9');

const readInvoice = async (fields: object) => {
  const { http } = mockHttp([invoiceOf(fields)]);
  return await invoices.get(callContext(http), id);
};

describe('an invoice that is read', () => {
  it('has the amounts of the whole document as lines', async () => {
    const found = await readInvoice({
      line_items: [
        { line_item_category: 'header', name: 'January' },
        line({ line_item_category: 'line_item', item_total: 100 }),
      ],
      shipping_charge: 5,
      adjustment: -1,
      tax_total: 9,
      total: 103,
      balance: 103,
    });
    expect(found.ok && found.value).toMatchObject({
      taxMode: 'exclusive',
      lines: [
        { description: 'Bread', amount: 10_000 },
        { description: 'Shipping', amount: 500 },
        { description: 'Adjustment', amount: -100 },
        { description: 'Discount', amount: -1000 },
      ],
      subtotal: 9400,
      taxTotal: 900,
      total: 10_300,
    });
  });

  it('names an adjustment as the document does', async () => {
    const found = await readInvoice({
      adjustment: 1,
      adjustment_description: 'Rounding',
      total: 11,
    });
    expect(found.ok && found.value.lines[1]?.description).toBe('Rounding');
  });

  it('leaves out a price that includes tax, and a discount that is an amount', async () => {
    const found = await readInvoice({
      is_inclusive_tax: true,
      line_items: [line({ discount: 2, rate: 13.2, tax_id: '6' })],
      taxes: [{ tax_amount: 1 }],
      total: 11,
    });
    expect(found.ok && found.value).toMatchObject({ taxTotal: 100 });
    expect(found.ok && found.value.lines[0]).toEqual({
      id: '91',
      description: 'Bread',
      itemId: '51',
      quantity: '1',
      amount: 1000,
      taxRateId: '6',
      tracking: [],
    });
  });

  it.each([
    ['draft', 10, 'draft'],
    ['void', 0, 'void'],
    ['overdue', 10, 'open'],
    ['paid', 0, 'closed'],
    ['magic', 10, undefined],
  ])('with the status %s and %d due', async (status, balance, expected) => {
    const found = await readInvoice({ status, balance });
    expect(found.ok ? found.value.status : undefined).toBe(expected);
  });
});

const credit = (fields: object) =>
  one('creditnote', {
    ...invoice(fields),
    creditnote_id: '9',
    creditnote_number: 'C-1',
  });

describe('a value that the service should not send', () => {
  it('fails the read of an amount', async () => {
    expect(codeOf(await readInvoice({ total: '1.2345' }))).toBe(
      'response_invalid',
    );
  });

  it('is left out of the tracking', async () => {
    const found = await readInvoice({
      line_items: [line({ tags: [{ tag_id: '8', tag_option_id: '' }] })],
    });
    expect(found.ok && found.value.lines[0]?.tracking).toEqual([]);
  });
});

describe('a credit that is read', () => {
  it.each([
    ['is not used', { status: 'open' }, 1],
    ['is a draft', { status: 'draft', balance: 0 }, 1],
    ['has no amounts', { status: 'open', total: null, balance: null }, 1],
  ])('asks for nothing more when it %s', async (_name, fields, count) => {
    const { http, sent } = mockHttp([credit({ line_items: [], ...fields })]);
    const found = await creditNotes.get(callContext(http), id);
    expect(found.ok && found.value.allocations).toEqual([]);
    expect(sent).toHaveLength(count);
  });

  it('fails when its uses cannot be read', async () => {
    const { http } = mockHttp([credit({ balance: 5 }), DOWN]);
    expect(codeOf(await creditNotes.get(callContext(http), id))).toBe(
      'unavailable',
    );
  });

  it('of a vendor that was never used has no uses', async () => {
    const { http } = mockHttp([
      one('vendor_credit', {
        ...invoice({ status: 'open' }),
        vendor_credit_id: '9',
        vendor_id: '3',
      }),
    ]);
    const found = await vendorCredits.get(callContext(http), id);
    expect(found.ok && found.value.allocations).toEqual([]);
  });
});

const LINE = { itemId: '51', amount: 1000, tracking: [] };
const NEW = {
  contactId: '3',
  issueDate: '2026-01-02',
  currency: 'USD',
  taxMode: 'none',
  lines: [LINE],
  post: false,
} as const;

const createWith = async (
  fields: object,
  answers: Parameters<typeof mockHttp>[0],
) => {
  const { http, sent } = mockHttp(answers);
  const input = InvoiceCreate.parse({ ...NEW, ...fields });
  return {
    made: await invoices.create(callContext(http), input),
    sent,
  };
};

describe('a new invoice', () => {
  it('stays a draft, and gets the next number of the system', async () => {
    const draft = invoiceOf({ status: 'draft' });
    const { made, sent } = await createWith({}, [CURRENCIES, draft, draft]);
    expect(made.ok && made.value.status).toBe('draft');
    expect(pathsOf(sent)).toEqual([
      'GET settings/currencies',
      'POST invoices',
      'GET invoices/9',
    ]);
    expect(sent[1]?.query).toEqual({ organization_id: '7001' });
    // A line without a price has the amount as its price.
    expect(requests(sent)[1]?.[1]).toMatchObject({
      line_items: [{ item_id: '51', quantity: 1, rate: 10 }],
    });
  });

  it('takes an amount that is a rounded half', async () => {
    const lines = [{ ...LINE, quantity: '3', unitPrice: '0.335', amount: 101 }];
    const { made } = await createWith({ lines }, [
      CURRENCIES,
      invoiceOf(),
      invoiceOf(),
    ]);
    expect(made.ok).toBe(true);
  });

  it.each([
    [
      'its amount is not the quantity at the price',
      { lines: [{ ...LINE, quantity: '2', unitPrice: '10' }] },
      'lines.amount',
    ],
    [
      'it has a tax rate and no tax',
      { lines: [{ ...LINE, taxRateId: '6' }] },
      'lines.taxRateId',
    ],
  ])('is refused when %s', async (_name, fields, path) => {
    const { made, sent } = await createWith(fields, []);
    expect([codeOf(made), pathOf(made), sent.length]).toEqual([
      'unsupported',
      path,
      0,
    ]);
  });

  it.each([
    ['the currencies', [DOWN], {}],
    ['the create', [CURRENCIES, DOWN], {}],
    [
      'the call that puts it in the books',
      [CURRENCIES, invoiceOf({ status: 'draft' }), DOWN],
      { post: true },
    ],
  ])('fails with %s', async (_name, answers, fields) => {
    const { made } = await createWith(fields, answers);
    expect(codeOf(made)).toBe('unavailable');
  });
});

const updateWith = async (
  changes: object,
  answers: Parameters<typeof mockHttp>[0],
) => {
  const { http, sent } = mockHttp(answers);
  const input = InvoiceUpdate.parse(changes);
  return {
    changed: await invoices.update(callContext(http), id, input),
    sent,
  };
};

describe('a change of an invoice', () => {
  it('sends the lines again when only its head changes', async () => {
    const now = invoiceOf({
      payment_terms: 15,
      line_items: [line(), { line_item_category: 'header', name: 'Rolls' }],
    });
    const { sent } = await updateWith({ dueDate: '2026-03-01' }, [
      now,
      DONE,
      now,
    ]);
    expect(requests(sent)[1]).toEqual([
      'PUT invoices/9',
      {
        customer_id: '3',
        invoice_number: 'N-1',
        date: '2026-01-02',
        due_date: '2026-03-01',
        line_items: [
          {
            line_item_id: '91',
            item_id: '51',
            name: 'Bread',
            rate: 10,
            quantity: 1,
            tags: [],
          },
          { line_item_category: 'header', name: 'Rolls' },
        ],
      },
    ]);
  });

  it('takes away the amounts of the whole document with new lines', async () => {
    const now = invoiceOf({ shipping_charge: 5, discount: '10%', total: 14 });
    const { sent } = await updateWith({ taxMode: 'none', lines: [LINE] }, [
      now,
      DONE,
      now,
    ]);
    expect(requests(sent)[1]?.[1]).toMatchObject({
      shipping_charge: 0,
      discount: 0,
    });
  });

  it('puts a draft in the books, and sends nothing else', async () => {
    const { changed, sent } = await updateWith({ post: true }, [
      invoiceOf({ status: 'draft' }),
      DONE,
      invoiceOf(),
    ]);
    expect(changed.ok && changed.value.status).toBe('open');
    expect(pathsOf(sent)).toEqual([
      'GET invoices/9',
      'POST invoices/9/status/sent',
      'GET invoices/9',
    ]);
  });

  it.each([
    ['it is not there', { memo: 'x' }, [GONE], 'not_found'],
    [
      'it is in the books already',
      { post: false },
      [invoiceOf()],
      'unsupported',
    ],
    ['the change fails', { memo: 'x' }, [invoiceOf(), DOWN], 'unavailable'],
    [
      'its lines cannot be written',
      { taxMode: 'none', lines: [{ ...LINE, unitPrice: '1' }] },
      [invoiceOf()],
      'unsupported',
    ],
    [
      'it cannot be read',
      { taxMode: 'none', lines: [LINE] },
      [invoiceOf({ currency_code: 'x' })],
      'response_invalid',
    ],
  ])('fails when %s', async (_name, changes, answers, code) => {
    const { changed } = await updateWith(changes, answers);
    expect(codeOf(changed)).toBe(code);
  });

  it.each([{ memo: 'x' }, { post: true }])(
    'sends nothing when the lines cannot be read, with %o',
    async changes => {
      const { changed, sent } = await updateWith(changes, [
        invoiceOf({ status: 'draft', line_items: null }),
      ]);
      expect(codeOf(changed)).toBe('response_invalid');
      expect(sent).toHaveLength(1);
    },
  );
});

describe('a void', () => {
  it.each([
    ['of a draft', [invoiceOf({ status: 'draft' })], 'unsupported', 1],
    [
      'of one that is void already',
      [invoiceOf({ status: 'void' }), invoiceOf({ status: 'void' })],
      '',
      2,
    ],
    ['of one that is not there', [GONE], 'not_found', 1],
    ['that fails', [invoiceOf(), DOWN], 'unavailable', 2],
  ])('%s', async (_name, answers, code, count) => {
    const { http, sent } = mockHttp(answers);
    const done = await invoices.void(callContext(http), id);
    expect([codeOf(done), sent.length]).toEqual([code, count]);
  });
});

describe('a bill', () => {
  it('has the tax of a line as the difference of its two amounts', async () => {
    const { http } = mockHttp([
      one('bill', {
        ...invoice({
          status: 'paid',
          line_items: [
            line({ item_total_inclusive_of_tax: 10 }),
            line({ tax_id: '6', item_total_inclusive_of_tax: 11 }),
          ],
          tax_total: 1,
          total: 21,
        }),
        bill_id: '9',
        vendor_id: '3',
      }),
    ]);
    const found = await bills.get(callContext(http), id);
    expect(
      found.ok && found.value.lines.map(({ taxAmount }) => taxAmount),
    ).toEqual([undefined, 100]);
  });
});
