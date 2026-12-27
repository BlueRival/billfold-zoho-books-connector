// What this adapter can do with each type of record, in the unified model's terms.
// The reasons for each field are in the header of its handler.

import type { FieldCapability } from '@billfold/server';
import { NEW_TYPES } from './account';

const READ = {
  read: true,
  create: 'unsupported',
  update: 'unsupported',
} as const;

const UNREAD = { ...READ, read: false } as const;

/** Fields that are read and never written, apart from those that are never filled. */
function readOnly(
  read: readonly string[],
  unread: readonly string[],
): Readonly<Record<string, FieldCapability>> {
  return Object.fromEntries([
    ...read.map((name): [string, FieldCapability] => [name, READ]),
    ...unread.map((name): [string, FieldCapability] => [name, UNREAD]),
  ]);
}

type Written = readonly (readonly [string, Partial<FieldCapability>])[];

/** Fields that are written too, over those that are only read. */
const written = (
  fields: Readonly<Record<string, FieldCapability>>,
  writes: Written,
): Readonly<Record<string, FieldCapability>> => ({
  ...fields,
  ...Object.fromEntries(
    writes.map(([name, how]): [string, FieldCapability] => [
      name,
      { ...READ, create: 'optional', update: 'optional', ...how },
    ]),
  ),
});

const NEEDED = { create: 'required' } as const;
const ON_CREATE = { create: 'required', update: 'unsupported' } as const;
const CREATE_ONLY = { update: 'unsupported' } as const;
const ON_UPDATE = { create: 'unsupported' } as const;

const READS = {
  createModes: [],
  // The manual does not say that every change of a record moves its time.
  modifiedSince: 'best_effort',
  optimisticConcurrency: false,
} as const;

const text = (maxLength: number) => ({ maxLength });

/** The list has no filter for the time of the last change, and the records do not all have it. */
const UNTIMED = { ...READS, modifiedSince: 'none' } as const;

export const ACCOUNT = {
  ...READS,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'code',
        'name',
        'type',
        'parentId',
        'createdAt',
        'updatedAt',
      ],
      ['version', 'description', 'currency', 'taxRateId'],
    ),
    [
      ['status', ON_UPDATE],
      ['code', {}],
      ['name', NEEDED],
      ['type', { ...NEEDED, values: NEW_TYPES }],
      ['parentId', {}],
    ],
  ),
} as const;

export const ITEM = {
  ...UNTIMED,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'code',
        'name',
        'type',
        'sales',
        'sales.unitPrice',
        'sales.accountId',
        'sales.taxRateId',
        'sales.description',
        'purchase',
        'purchase.unitPrice',
        'purchase.accountId',
        'purchase.description',
        'quantityOnHand',
        'createdAt',
        'updatedAt',
      ],
      ['version', 'description', 'purchase.taxRateId'],
    ),
    [
      ['status', ON_UPDATE],
      ['code', {}],
      ['name', { ...NEEDED, ...text(100) }],
      ['type', { ...ON_CREATE, values: ['non_inventory', 'service'] }],
      ['sales', NEEDED],
      ['sales.unitPrice', NEEDED],
      ['sales.accountId', {}],
      ['sales.taxRateId', {}],
      ['sales.description', text(2000)],
      ['purchase', {}],
      ['purchase.unitPrice', {}],
      ['purchase.accountId', NEEDED],
      ['purchase.description', {}],
    ],
  ),
} as const;

export const CONTACT = {
  ...READS,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'name',
        'companyName',
        'isCustomer',
        'isVendor',
        'firstName',
        'lastName',
        'email',
        'phone',
        'website',
        'currency',
        'accountNumber',
        'addresses',
        'addresses.kind',
        'addresses.line1',
        'addresses.line2',
        'addresses.city',
        'addresses.region',
        'addresses.postalCode',
        'addresses.country',
        'createdAt',
        'updatedAt',
      ],
      ['version', 'taxNumber', 'addresses.line3', 'addresses.countryCode'],
    ),
    [
      ['status', ON_UPDATE],
      ['name', NEEDED],
      ['companyName', {}],
      ['isCustomer', ON_CREATE],
      ['isVendor', ON_CREATE],
      ['firstName', {}],
      ['lastName', {}],
      ['email', {}],
      ['phone', {}],
      ['website', {}],
      ['currency', {}],
      ['accountNumber', {}],
      ['addresses', { ...NEEDED, maxItems: 2 }],
      ['addresses.kind', { ...NEEDED, values: ['billing', 'shipping'] }],
      ['addresses.line1', {}],
      ['addresses.line2', {}],
      ['addresses.city', {}],
      ['addresses.region', {}],
      ['addresses.postalCode', {}],
      ['addresses.country', {}],
    ],
  ),
} as const;

export const TAX_RATE = {
  ...UNTIMED,
  fields: readOnly(
    ['id', 'status', 'name', 'ratePercent'],
    [
      'version',
      'code',
      'appliesTo',
      'createdAt',
      'updatedAt',
      'reportedLikeId',
    ],
  ),
} as const;

export const TRACKING_CATEGORY = {
  ...UNTIMED,
  fields: readOnly(
    ['id', 'status', 'name', 'kind'],
    ['version', 'createdAt', 'updatedAt'],
  ),
} as const;

export const TRACKING_OPTION = {
  ...UNTIMED,
  fields: readOnly(
    ['id', 'status', 'categoryId', 'name', 'parentId'],
    ['version', 'createdAt', 'updatedAt'],
  ),
} as const;

const DOCUMENT = [
  'id',
  'createdAt',
  'updatedAt',
  'number',
  'contactId',
  'issueDate',
  'status',
  'currency',
  'exchangeRate',
  'taxMode',
  'reference',
  'memo',
  'lines',
  'lines.id',
  'lines.description',
  'lines.itemId',
  'lines.accountId',
  'lines.quantity',
  'lines.unitPrice',
  'lines.amount',
  'lines.taxRateId',
  'lines.tracking',
  'lines.tracking.categoryId',
  'lines.tracking.optionId',
  'subtotal',
  'taxTotal',
  'total',
  'balance',
] as const;

const ALLOCATIONS = [
  'allocations',
  'allocations.documentId',
  'allocations.amount',
  'allocations.date',
] as const;

/** What the writes of every document have. */
const DOCUMENT_WRITES: Written = [
  ['contactId', NEEDED],
  ['number', {}],
  ['issueDate', NEEDED],
  ['currency', ON_CREATE],
  ['exchangeRate', {}],
  ['taxMode', { ...NEEDED, values: ['exclusive', 'none'] }],
  ['reference', {}],
  ['memo', {}],
  ['lines', NEEDED],
  ['lines.description', {}],
  ['lines.itemId', {}],
  ['lines.accountId', {}],
  ['lines.quantity', {}],
  ['lines.unitPrice', {}],
  ['lines.amount', NEEDED],
  ['lines.taxRateId', {}],
  ['lines.tracking', NEEDED],
  ['lines.tracking.categoryId', NEEDED],
  ['lines.tracking.optionId', NEEDED],
];

const BOTH = { createModes: ['draft', 'posted'] } as const;
const POSTED = { createModes: ['posted'] } as const;

/** The fields of one type of document. */
const documentOf = (
  read: readonly string[],
  unread: readonly string[],
  writes: Written,
) =>
  written(
    readOnly(
      [...DOCUMENT.filter(name => !unread.includes(name)), ...read],
      ['version', ...unread],
    ),
    [...DOCUMENT_WRITES, ...writes],
  );

// A line of an invoice names an item, whose account it takes. It is the only one with a discount.
export const INVOICE = {
  ...READS,
  ...BOTH,
  fields: documentOf(
    ['dueDate', 'lines.discountPercent'],
    ['lines.accountId', 'lines.taxAmount'],
    [
      ['dueDate', {}],
      ['lines.itemId', NEEDED],
      [
        'lines.accountId',
        { read: false, create: 'unsupported', update: 'unsupported' },
      ],
      ['lines.discountPercent', {}],
    ],
  ),
} as const;
export const CREDIT_NOTE = {
  ...READS,
  ...BOTH,
  fields: documentOf(
    ALLOCATIONS,
    ['lines.discountPercent', 'lines.taxAmount'],
    [['number', NEEDED]],
  ),
} as const;
export const BILL = {
  ...READS,
  ...POSTED,
  fields: documentOf(
    ['dueDate', 'lines.taxAmount'],
    ['lines.discountPercent'],
    [
      ['number', NEEDED],
      ['dueDate', {}],
    ],
  ),
} as const;
export const VENDOR_CREDIT = {
  ...READS,
  ...POSTED,
  fields: documentOf(
    ALLOCATIONS,
    ['lines.discountPercent', 'lines.taxAmount'],
    [],
  ),
} as const;

/** What a payment has. */
const PAID_READ = [
  'id',
  'createdAt',
  'updatedAt',
  'contactId',
  'date',
  'status',
  'currency',
  'exchangeRate',
  'amount',
  'accountId',
  'reference',
  'memo',
  'allocations',
  'allocations.documentType',
  'allocations.documentId',
  'allocations.amount',
  'unallocated',
];

/** A payment does not change once it is made: the unified model has no change of one. */
const paidFor = (document: 'invoice' | 'bill') =>
  written(readOnly(PAID_READ, ['version', 'allocations.date']), [
    ['contactId', ON_CREATE],
    ['date', ON_CREATE],
    ['currency', ON_CREATE],
    ['exchangeRate', CREATE_ONLY],
    ['amount', ON_CREATE],
    ['accountId', CREATE_ONLY],
    ['reference', CREATE_ONLY],
    ['memo', CREATE_ONLY],
    ['allocations', ON_CREATE],
    ['allocations.documentType', { ...ON_CREATE, values: [document] }],
    ['allocations.documentId', ON_CREATE],
    ['allocations.amount', ON_CREATE],
  ]);

export const PAYMENT = {
  ...UNTIMED,
  ...POSTED,
  fields: paidFor('invoice'),
} as const;
export const BILL_PAYMENT = {
  ...READS,
  ...POSTED,
  fields: paidFor('bill'),
} as const;

/** A refund takes no change either. It has no times. */
const paidBack = (credit: string, payment: string) => ({
  ...UNTIMED,
  ...POSTED,
  fields: written(
    readOnly(
      PAID_READ.filter(name => name !== 'createdAt' && name !== 'updatedAt'),
      ['version', 'createdAt', 'updatedAt'],
    ),
    [
      ['contactId', ON_CREATE],
      ['date', ON_CREATE],
      ['currency', ON_CREATE],
      ['exchangeRate', CREATE_ONLY],
      ['amount', ON_CREATE],
      ['accountId', ON_CREATE],
      ['reference', { ...CREATE_ONLY, ...text(100) }],
      ['memo', CREATE_ONLY],
      ['allocations', { ...ON_CREATE, maxItems: 1 }],
      ['allocations.documentType', { ...ON_CREATE, values: [credit, payment] }],
      ['allocations.documentId', ON_CREATE],
      ['allocations.amount', ON_CREATE],
    ],
  ),
});
export const REFUND = paidBack('credit_note', 'payment');
export const VENDOR_REFUND = paidBack('vendor_credit', 'bill_payment');

export const JOURNAL_ENTRY = {
  ...READS,
  ...BOTH,
  fields: written(
    readOnly(
      [
        'id',
        'createdAt',
        'updatedAt',
        'number',
        'date',
        'currency',
        'exchangeRate',
        'memo',
        'status',
        'lines',
        'lines.id',
        'lines.accountId',
        'lines.side',
        'lines.amount',
        'lines.description',
        'lines.contactId',
        'lines.taxRateId',
        'lines.tracking',
        'lines.tracking.categoryId',
        'lines.tracking.optionId',
      ],
      ['version', 'lines.taxAmount'],
    ),
    [
      ['date', NEEDED],
      ['currency', ON_CREATE],
      ['exchangeRate', {}],
      ['memo', {}],
      ['lines', NEEDED],
      ['lines.accountId', NEEDED],
      ['lines.side', NEEDED],
      ['lines.amount', NEEDED],
      ['lines.description', {}],
      ['lines.contactId', {}],
      ['lines.taxRateId', {}],
      ['lines.tracking', NEEDED],
      ['lines.tracking.categoryId', NEEDED],
      ['lines.tracking.optionId', NEEDED],
    ],
  ),
} as const;

export const LEDGER_LINE = {
  operations: ['list'],
  // It is asked for by its date.
  ...UNTIMED,
  fields: readOnly(
    [
      'id',
      'sourceType',
      'sourceId',
      'date',
      'accountId',
      'side',
      'amount',
      'currency',
      'homeAmount',
      'description',
      'contactId',
    ],
    ['tracking', 'tracking.categoryId', 'tracking.optionId'],
  ),
} as const;
