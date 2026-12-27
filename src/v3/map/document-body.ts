// The body of a write of a document. Written from the same pages as map/document.ts:
// - the application works out the amount of a line from its quantity, its rate and its discount, and the tax
//   from the tax of the line. So neither amount is sent, and a line whose amount is another one is refused;
// - a discount of a line is a text with a percent sign, for example "10%";
// - a change of a bill says "To delete a line item just remove it from the line_items list". New lines
//   without an id take the place of all that there were.

import type { CurrencyCode, DocumentLineWrite } from '@billfold/server';
import { z } from 'zod';
import { amountTo } from './amount';
import { again, given, numberTo } from './body';
import type { Body } from './body';
import { Num, Raw } from './common';
import { tagsTo } from './tracking';

/** Why a line cannot be written. */
export interface LineFault {
  readonly path: string;
  readonly message: string;
}

const HUNDRED = 100;

/** Rounds to a whole number, a half away from zero, whatever small error the product has. */
const rounded = (value: number): number =>
  Math.sign(value) * Math.round(Number(Math.abs(value).toFixed(6)));

const quantityOf = ({ quantity }: DocumentLineWrite): number =>
  Number(quantity ?? '1');

/** The rate of a line. A line without one gets it from its amount. */
const rateOf = (
  { unitPrice, amount, ...line }: DocumentLineWrite,
  currency: CurrencyCode,
): number =>
  numberTo(unitPrice) ??
  amountTo(
    amount / quantityOf({ amount, ...line }) / shareOf({ amount, ...line }),
    currency,
  );

/** What is left of the price after the discount. */
const shareOf = ({ discountPercent }: DocumentLineWrite): number =>
  1 - Number(discountPercent ?? '0') / HUNDRED;

/** Why the line cannot be written, or nothing. */
export function lineFault(
  line: DocumentLineWrite,
  currency: CurrencyCode,
): LineFault | undefined {
  const units = 1 / amountTo(1, currency);
  const worked = rounded(
    quantityOf(line) * rateOf(line, currency) * shareOf(line) * units,
  );
  return worked === line.amount
    ? undefined
    : {
        path: 'lines.amount',
        message:
          'The amount must be the quantity at the price, less the discount.',
      };
}

export const lineTo =
  (currency: CurrencyCode) =>
  (line: DocumentLineWrite): Body =>
    given({
      item_id: line.itemId,
      account_id: line.accountId,
      description: line.description,
      quantity: quantityOf(line),
      rate: rateOf(line, currency),
      discount:
        line.discountPercent === undefined
          ? undefined
          : `${line.discountPercent}%`,
      tax_id: line.taxRateId,
      tags: tagsTo(line.tracking),
    });

/** The fields of a document that a change sends again, apart from its lines. */
export const HEAD = [
  'customer_id',
  'vendor_id',
  'currency_id',
  'exchange_rate',
  'invoice_number',
  'creditnote_number',
  'bill_number',
  'vendor_credit_number',
  'reference_number',
  'date',
  'due_date',
  'payment_terms',
  'payment_terms_label',
  'discount',
  'discount_type',
  'is_discount_before_tax',
  'is_inclusive_tax',
  'is_item_level_tax_calc',
  'salesperson_name',
  'notes',
  'terms',
  'shipping_charge',
  'adjustment',
  'adjustment_description',
  'location_id',
  'pricebook_id',
  'template_id',
  'purchaseorder_ids',
  'tags',
];

const LINE = [
  'line_item_id',
  'item_id',
  'account_id',
  'name',
  'description',
  'item_order',
  'rate',
  'quantity',
  'unit',
  'discount',
  'tax_id',
  'tax_exemption_id',
  'tags',
  'project_id',
  'location_id',
  'customer_id',
  'is_billable',
  'line_item_category',
];

const Lines = z.array(Raw).readonly();

/** The lines that a document has now, which was read completely. */
export const linesAgain = (now: Raw): Body => ({
  line_items: Lines.parse(now['line_items']).map(line => again(line, LINE)),
});

// They are read as lines, so new lines take their place.
const EXTRAS = ['discount', 'shipping_charge', 'adjustment'];

/** Takes the amounts of the whole document away that it has now. */
export const noExtras = (now: Raw): Body =>
  Object.fromEntries(
    EXTRAS.filter(name => {
      const value = Num.safeParse(now[name]).data ?? '0';
      return Number.parseFloat(value) !== 0;
    }).map(name => [name, 0]),
  );
