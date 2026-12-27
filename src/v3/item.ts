// Reads, creates, changes, archives and deletes the items. Written from
// https://www.zoho.com/books/api/v3/items/ (read 2026-12-27).
// - The arguments of a create have the accounts, the type and the price of a purchase, and no example of an
//   answer shows them. They are read under the names of the arguments, and a real organization has to
//   confirm that.
// - An item always has a price of a sale. Its description is the one of a sale.
// - `product_type` says goods or service, and `item_type` says whether it is sold, bought or kept in stock.
//   The unified item cannot name the account of a stock, so an item with stock is not made here.
// - The stock is what the locations have together.
// - The list has no filter for the time of the last change.

import { Item } from '@billfold/server';
import type { ItemCreate, ItemType, ItemUpdate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { sum } from './map/amount';
import { given, numberTo } from './map/body';
import type { Body } from './map/body';
import {
  Id,
  Key,
  Num,
  Text,
  Times,
  group,
  metaOf,
  named,
  present,
  withoutZeros,
} from './map/common';
import type { Mapped, Raw } from './map/common';
import { each, readsOf } from './reads';
import type { Target } from './reads';
import { changeOne, createOne, deleteOf } from './writes';

const Goods = named(
  { id: 'item_id' },
  z.object({
    id: Id,
    ...Times,
    name: z.string(),
    status: Text,
    sku: Text,
    description: Text,
    rate: Num,
    account_id: Key,
    tax_id: Key,
    item_type: Text,
    product_type: Text,
    purchase_description: Text,
    purchase_rate: Num,
    purchase_account_id: Key,
    locations: z
      .array(z.object({ location_stock_on_hand: Num }))
      .readonly()
      .nullish(),
  }),
);
type Goods = z.infer<typeof Goods>;

const typeOf = ({
  item_type: type,
  product_type: product,
}: Goods): ItemType => {
  if (type === 'inventory') {
    return 'inventory';
  }
  return product?.endsWith('service') === true ? 'service' : 'non_inventory';
};

// More digits than a stock has, and fewer than the small error of a sum of fractions.
const DIGITS = 6;

/** What all locations have, or nothing when none says it. */
function stockOf({ locations }: Goods): string | undefined {
  const counts = (locations ?? []).flatMap(
    ({ location_stock_on_hand: count }) => (count === undefined ? [] : [count]),
  );
  return counts.length === 0
    ? undefined
    : withoutZeros(sum(counts.map(Number)).toFixed(DIGITS));
}

const itemFrom = (goods: Goods): Mapped<Item> =>
  Item.safeParse(
    present({
      ...metaOf(goods),
      status: goods.status === 'inactive' ? 'archived' : 'active',
      name: goods.name,
      code: goods.sku,
      type: typeOf(goods),
      sales:
        goods.item_type === 'purchases'
          ? undefined
          : group({
              unitPrice: goods.rate,
              accountId: goods.account_id,
              taxRateId: goods.tax_id,
              description: goods.description,
            }),
      purchase:
        goods.item_type === 'sales'
          ? undefined
          : group({
              unitPrice: goods.purchase_rate,
              accountId: goods.purchase_account_id,
              description: goods.purchase_description,
            }),
      quantityOnHand: stockOf(goods),
    }),
  ).data;

const ITEMS: Target<Goods, Item> = {
  source: {
    path: 'items',
    type: 'item',
    list: 'items',
    root: 'item',
    id: 'item_id',
  },
  schema: Goods,
  queryOf: ({ includeArchived }) => ({
    filter_by: includeArchived === true ? 'Status.All' : 'Status.Active',
  }),
  complete: each(itemFrom),
};

const AGAIN = [
  'name',
  'rate',
  'description',
  'tax_id',
  'sku',
  'unit',
  'product_type',
  'item_type',
  'account_id',
  'purchase_description',
  'purchase_rate',
  'purchase_account_id',
  'inventory_account_id',
  'vendor_id',
  'reorder_level',
];

/** What a create and a change have in common. */
const fieldsTo = ({
  name,
  code,
  sales,
  purchase,
}: ItemUpdate | ItemCreate): Body =>
  given({
    name,
    sku: code,
    rate: numberTo(sales?.unitPrice),
    account_id: sales?.accountId,
    tax_id: sales?.taxRateId,
    description: sales?.description,
    purchase_rate: numberTo(purchase?.unitPrice),
    purchase_account_id: purchase?.accountId,
    purchase_description: purchase?.description,
  });

/** An item that was only sold is bought too, once it has something about that. */
const typeTo = (now: Raw, { purchase }: ItemUpdate): Body =>
  purchase !== undefined && now['item_type'] === 'sales'
    ? { item_type: 'sales_and_purchases' }
    : {};

export const items = {
  ...readsOf(ITEMS),
  create: async (ctx, input) =>
    await createOne(ctx, ITEMS, {
      body: {
        ...fieldsTo(input),
        product_type: input.type === 'service' ? 'service' : 'goods',
        item_type:
          input.purchase === undefined ? 'sales' : 'sales_and_purchases',
      },
    }),
  update: async (ctx, id, changes) =>
    await changeOne(ITEMS, {
      body: now => ({ ...fieldsTo(changes), ...typeTo(now, changes) }),
      names: AGAIN,
      status: changes.status,
    })(ctx, id),
  delete: deleteOf(ITEMS.source),
} satisfies HandlerOf<'item'>;
