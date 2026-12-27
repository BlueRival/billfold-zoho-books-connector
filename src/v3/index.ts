// The adapter for version 3 of the Zoho Books API.
// Limits, from https://www.zoho.com/books/api/v3/introduction/ (read 2026-12-27): 100 requests a minute for
// an organization, and 5 at the same time in the smallest plan. The limit of a day depends on the plan, which
// the API does not tell, so only an answer says that it is used up.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
import {
  ACCOUNT,
  BILL,
  BILL_PAYMENT,
  CONTACT,
  CREDIT_NOTE,
  INVOICE,
  ITEM,
  JOURNAL_ENTRY,
  LEDGER_LINE,
  PAYMENT,
  REFUND,
  TAX_RATE,
  TRACKING_CATEGORY,
  TRACKING_OPTION,
  VENDOR_CREDIT,
  VENDOR_REFUND,
} from './capabilities';
import { classify } from './classify';
import { company } from './company';
import { contacts } from './contact';
import { bills, creditNotes, invoices, vendorCredits } from './document';
import { items } from './item';
import { journalEntries } from './journal';
import { ledger } from './ledger';
import { billPayments, payments } from './payment';
import { refunds, vendorRefunds } from './refund';
import { taxRates } from './tax';
import { trackingCategories, trackingOptions } from './tracking';

// Core computes the reports from the ledger entries and the documents.
const ACCRUAL = { basis: ['accrual'] } as const;

const CAPABILITIES: Adapter['capabilities'] = {
  // A contact is a customer or a vendor.
  contactRoles: 'separate',
  currencies: 'any',
  objects: {
    account: ACCOUNT,
    contact: CONTACT,
    item: ITEM,
    tax_rate: TAX_RATE,
    tracking_category: TRACKING_CATEGORY,
    tracking_option: TRACKING_OPTION,
    invoice: INVOICE,
    credit_note: CREDIT_NOTE,
    payment: PAYMENT,
    bill: BILL,
    vendor_credit: VENDOR_CREDIT,
    bill_payment: BILL_PAYMENT,
    refund: REFUND,
    vendor_refund: VENDOR_REFUND,
    journal_entry: JOURNAL_ENTRY,
    ledger_line: LEDGER_LINE,
  },
  reports: {
    trial_balance: ACCRUAL,
    profit_and_loss: ACCRUAL,
    balance_sheet: ACCRUAL,
    general_ledger: ACCRUAL,
    aged_receivables: ACCRUAL,
    aged_payables: ACCRUAL,
  },
};

const LIMITS: Adapter['limits'] = [
  { kind: 'rate', scope: 'tenant', limit: 100, windowMs: 60_000 },
  { kind: 'concurrency', scope: 'tenant', limit: 5 },
];

export const adapterOf = (): Adapter => ({
  id: AdapterId.parse('v3'),
  capabilities: CAPABILITIES,
  limits: LIMITS,
  classify,
  company,
  objects: {
    account: accounts,
    contact: contacts,
    item: items,
    tax_rate: taxRates,
    tracking_category: trackingCategories,
    tracking_option: trackingOptions,
    invoice: invoices,
    credit_note: creditNotes,
    payment: payments,
    bill: bills,
    vendor_credit: vendorCredits,
    bill_payment: billPayments,
    refund: refunds,
    vendor_refund: vendorRefunds,
    journal_entry: journalEntries,
  },
  ledger,
});
