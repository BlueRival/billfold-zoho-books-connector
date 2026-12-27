import {
  AccountUpdate,
  ContactCreate,
  ContactUpdate,
  ItemCreate,
  ItemUpdate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { accounts } from '../../src/v3/account';
import { contacts } from '../../src/v3/contact';
import { items } from '../../src/v3/item';
import { callContext, mockHttp, one, reply } from '../mock';
import { CURRENCIES, DONE, DOWN, GONE, codeOf, requests } from './records';

const id = RemoteId.parse('7');

const account = one('chart_of_account', {
  account_id: '7',
  account_name: 'Oven',
  account_type: 'fixed_asset',
  is_active: true,
});

describe('a change of a record', () => {
  it('only archives it when nothing else is given', async () => {
    const { http, sent } = mockHttp([account, DONE, account]);
    const input = AccountUpdate.parse({ status: 'archived' });
    const found = await accounts.update(callContext(http), id, input);
    expect(found.ok).toBe(true);
    expect(requests(sent)).toEqual([
      ['GET chartofaccounts/7', undefined],
      ['POST chartofaccounts/7/inactive', undefined],
      ['GET chartofaccounts/7', undefined],
    ]);
  });

  it.each([
    ['it is not there', [GONE], 'not_found'],
    ['the change is refused', [account, DOWN], 'unavailable'],
    // The record was just read, so what is missing is a record that the change names.
    ['it names a record that is not there', [account, GONE], 'rejected'],
  ])('fails when %s', async (_name, answers, code) => {
    const { http } = mockHttp(answers);
    const input = AccountUpdate.parse({ name: 'Oven', parentId: '4' });
    expect(codeOf(await accounts.update(callContext(http), id, input))).toBe(
      code,
    );
  });
});

describe('a new record', () => {
  const input = ItemCreate.parse({
    name: 'Baking',
    type: 'service',
    sales: { unitPrice: '30' },
  });

  it('is only sold without a purchase', async () => {
    const item = one('item', { item_id: '7', name: 'Baking', rate: 30 });
    const { http, sent } = mockHttp([item, item]);
    await items.create(callContext(http), input);
    expect(requests(sent)[0]?.[1]).toEqual({
      name: 'Baking',
      rate: 30,
      product_type: 'service',
      item_type: 'sales',
    });
    expect(sent[0]?.retrySafe).toBe(false);
  });

  it.each([
    [DOWN, 'unavailable'],
    [reply({ code: 0 }), 'response_invalid'],
  ])('fails with the answer %#', async (answer, code) => {
    const { http } = mockHttp([answer]);
    expect(codeOf(await items.create(callContext(http), input))).toBe(code);
  });
});

describe('the stock of an item', () => {
  it('is the exact sum of what the locations have', async () => {
    const locations = [0.1, 0.2].map(count => ({
      location_stock_on_hand: count,
    }));
    const { http } = mockHttp([
      one('item', { item_id: '7', name: 'Flour', locations }),
    ]);
    const found = await items.get(callContext(http), id);
    expect(found.ok && found.value.quantityOnHand).toBe('0.3');
  });
});

describe('an item that was only sold', () => {
  it('is bought too, once it has a purchase', async () => {
    const item = one('item', {
      item_id: '7',
      name: 'Bread',
      rate: 4,
      item_type: 'sales',
      sku: null,
    });
    const { http, sent } = mockHttp([item, DONE, item]);
    const input = ItemUpdate.parse({
      purchase: { unitPrice: '2', accountId: '5' },
    });
    await items.update(callContext(http), id, input);
    expect(requests(sent)[1]).toEqual([
      'PUT items/7',
      {
        name: 'Bread',
        rate: 4,
        item_type: 'sales_and_purchases',
        purchase_rate: 2,
        purchase_account_id: '5',
      },
    ]);
  });
});

const party = (fields: object = {}) =>
  one('contact', {
    contact_id: '7',
    contact_name: 'Alpine',
    contact_type: 'vendor',
    ...fields,
  });

describe('a contact', () => {
  it('is a vendor with only its name', async () => {
    const { http, sent } = mockHttp([party(), party()]);
    await contacts.create(
      callContext(http),
      ContactCreate.parse({
        name: 'Alpine',
        isCustomer: false,
        isVendor: true,
        addresses: [],
      }),
    );
    expect(requests(sent)[0]?.[1]).toEqual({
      contact_name: 'Alpine',
      contact_type: 'vendor',
    });
  });

  it('keeps its other people, and empties an address that is not given', async () => {
    const bo = { contact_person_id: '2', first_name: 'Bo' };
    const { http, sent } = mockHttp([
      party({ contact_persons: [bo] }),
      DONE,
      party(),
    ]);
    const input = ContactUpdate.parse({
      email: 'ada@alpine.test',
      addresses: [{ kind: 'shipping', city: 'Leeds' }],
    });
    await contacts.update(callContext(http), id, input);
    const empty = {
      address: '',
      street2: '',
      city: '',
      state: '',
      zip: '',
      country: '',
    };
    expect(requests(sent)[1]?.[1]).toEqual({
      contact_name: 'Alpine',
      contact_type: 'vendor',
      billing_address: empty,
      shipping_address: { ...empty, city: 'Leeds' },
      contact_persons: [
        { email: 'ada@alpine.test', is_primary_contact: true },
        bo,
      ],
    });
  });

  it('keeps its people when none of them changes', async () => {
    const { http, sent } = mockHttp([party(), DONE, party()]);
    const input = ContactUpdate.parse({ website: 'https://alpine.test' });
    await contacts.update(callContext(http), id, input);
    expect(requests(sent)[1]?.[1]).toEqual({
      contact_name: 'Alpine',
      contact_type: 'vendor',
      website: 'https://alpine.test',
    });
  });

  it('is not changed when its people cannot be read', async () => {
    const { http, sent } = mockHttp([party({ contact_persons: 'Bo' })]);
    const input = ContactUpdate.parse({ firstName: 'Ada' });
    const changed = await contacts.update(callContext(http), id, input);
    expect(codeOf(changed)).toBe('response_invalid');
    expect(sent).toHaveLength(1);
  });

  it('has no phone at all after its phone is cleared', async () => {
    const ada = { mobile: '555', is_primary_contact: true };
    const { http, sent } = mockHttp([
      party({ contact_persons: [ada] }),
      DONE,
      party(),
    ]);
    const input = ContactUpdate.parse({ phone: '' });
    await contacts.update(callContext(http), id, input);
    expect(requests(sent)[1]?.[1]).toMatchObject({
      contact_persons: [{ phone: '', mobile: '' }],
    });
  });

  it('gets its first person with a change', async () => {
    const { http, sent } = mockHttp([party(), DONE, party()]);
    const input = ContactUpdate.parse({ firstName: 'Ada' });
    await contacts.update(callContext(http), id, input);
    expect(requests(sent)[1]?.[1]).toMatchObject({
      contact_persons: [{ first_name: 'Ada', is_primary_contact: true }],
    });
  });

  it.each([
    ['is not one of the organization', 'GBP', CURRENCIES, 'rejected'],
    ['cannot be looked up', 'USD', DOWN, 'unavailable'],
  ])(
    'is not written when its currency %s',
    async (...[, currency, answer, code]) => {
      const { http } = mockHttp([answer, answer]);
      const made = await contacts.create(
        callContext(http),
        ContactCreate.parse({
          name: 'Alpine',
          isCustomer: true,
          isVendor: false,
          currency,
          addresses: [],
        }),
      );
      const changed = await contacts.update(
        callContext(http),
        id,
        ContactUpdate.parse({ currency }),
      );
      expect([codeOf(made), codeOf(changed)]).toEqual([code, code]);
    },
  );
});

describe('a delete', () => {
  it.each([
    ['7', [DONE], '', 1],
    ['7', [GONE], 'not_found', 1],
    ['../7', [], 'not_found', 0],
  ])('of %s with %#', async (own, answers, code, count) => {
    const { http, sent } = mockHttp(answers);
    const gone = await accounts.delete(callContext(http), RemoteId.parse(own));
    expect([codeOf(gone), sent.length]).toEqual([code, count]);
  });
});
