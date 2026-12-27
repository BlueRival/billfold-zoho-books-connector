// The four kinds of refunds, by the record that each pays back, and the names that the API has for them. The
// pages they are from are in map/refund.ts.

import { Refund, VendorRefund } from '@billfold/server';
import type { z } from 'zod';
import type { Kind } from './map/refund';

/** One side of the business: the refunds of its credits, and those of its payments. */
export interface Side<R> {
  readonly type: 'refund' | 'vendor_refund';
  readonly schema: z.ZodType<R>;
  readonly credits: Kind;
  readonly payments: Kind;
}

export const TO_CUSTOMERS: Side<Refund> = {
  type: 'refund',
  schema: Refund,
  credits: {
    prefix: 'credit',
    document: 'credit_note',
    parent: {
      path: 'creditnotes',
      type: 'refund',
      list: 'creditnotes',
      root: 'creditnote',
      id: 'creditnote_id',
    },
    contact: 'customer_id',
    root: 'creditnote_refund',
    list: 'creditnote_refunds',
    id: 'creditnote_refund_id',
    account: 'from_account_id',
  },
  payments: {
    prefix: 'payment',
    document: 'payment',
    parent: {
      path: 'customerpayments',
      type: 'refund',
      list: 'customer_payments',
      root: 'payment',
      id: 'payment_id',
    },
    contact: 'customer_id',
    root: 'payment_refund',
    list: 'payment_refunds',
    id: 'payment_refund_id',
    account: 'from_account_id',
  },
};
export const FROM_VENDORS: Side<VendorRefund> = {
  type: 'vendor_refund',
  schema: VendorRefund,
  credits: {
    prefix: 'credit',
    document: 'vendor_credit',
    parent: {
      path: 'vendorcredits',
      type: 'vendor_refund',
      list: 'vendor_credits',
      root: 'vendor_credit',
      id: 'vendor_credit_id',
    },
    contact: 'vendor_id',
    root: 'vendor_credit_refund',
    list: 'vendor_credit_refunds',
    id: 'vendor_credit_refund_id',
    account: 'account_id',
  },
  payments: {
    prefix: 'payment',
    document: 'bill_payment',
    parent: {
      path: 'vendorpayments',
      type: 'vendor_refund',
      list: 'vendorpayments',
      root: 'vendorpayment',
      id: 'payment_id',
    },
    contact: 'vendor_id',
    root: 'vendorpayment_refund',
    list: 'vendorpayment_refunds',
    id: 'vendorpayment_refund_id',
    account: 'to_account_id',
  },
};
