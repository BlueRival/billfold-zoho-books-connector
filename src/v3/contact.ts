// Reads, creates, changes, archives and deletes the contacts. Written from
// https://www.zoho.com/books/api/v3/contacts/ (read 2026-12-27).
// - A contact is a customer or a vendor.
// - The list leaves out the addresses, so each contact is read on its own.
// - The names, the email address and the phone number belong to the primary contact person.
// - A country is a name and not a code, for example U.S.A.
// - The tax number has another name in each country's edition, so it is not read.
// - The list has no filter for the time of the last change. It has the time, so it is filtered here.

import { Contact, CurrencyCode } from '@billfold/server';
import type { ContactCreate, ContactUpdate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { again, given } from './map/body';
import type { Body } from './map/body';
import {
  Id,
  Raw,
  Text,
  Time,
  Times,
  group,
  metaOf,
  named,
  present,
} from './map/common';
import type { Mapped } from './map/common';
import { each, rawOf, readsOf } from './reads';
import type { Target } from './reads';
import { changeOne, createOne, currencyIdOf, deleteOf } from './writes';

const Address = z
  .object({
    address: Text,
    street2: Text,
    city: Text,
    state: Text,
    zip: Text,
    country: Text,
  })
  .nullish();

const Person = z.object({
  first_name: Text,
  last_name: Text,
  email: Text,
  phone: Text,
  mobile: Text,
  is_primary_contact: z.boolean().nullish(),
});

const Party = named(
  { id: 'contact_id' },
  z.object({
    id: Id,
    ...Times,
    contact_name: z.string(),
    company_name: Text,
    contact_type: z.enum(['customer', 'vendor']),
    contact_number: Text,
    status: Text,
    website: Text,
    currency_code: Text,
    billing_address: Address,
    shipping_address: Address,
    contact_persons: z.array(Person).readonly().nullish(),
  }),
);
type Party = z.infer<typeof Party>;

/** The address in a list of its own, or an empty list when it says nothing. */
function addressOf(
  kind: 'billing' | 'shipping',
  address: z.infer<typeof Address>,
): readonly object[] {
  const filled = group({
    line1: address?.address,
    line2: address?.street2,
    city: address?.city,
    region: address?.state,
    postalCode: address?.zip,
    country: address?.country,
  });
  return filled === undefined ? [] : [{ kind, ...filled }];
}

/** What the primary contact person says. */
function personFrom(persons: Party['contact_persons']): object {
  const person = persons?.find(
    ({ is_primary_contact: isMain }) => isMain === true,
  );
  return {
    firstName: person?.first_name,
    lastName: person?.last_name,
    email: person?.email,
    phone: person?.phone ?? person?.mobile,
  };
}

function contactFrom(party: Party): Mapped<Contact> {
  return Contact.safeParse(
    present({
      ...metaOf(party),
      status: party.status === 'inactive' ? 'archived' : 'active',
      name: party.contact_name,
      companyName: party.company_name,
      isCustomer: party.contact_type === 'customer',
      isVendor: party.contact_type === 'vendor',
      ...personFrom(party.contact_persons),
      website: party.website,
      currency: party.currency_code,
      accountNumber: party.contact_number,
      addresses: [
        ...addressOf('billing', party.billing_address),
        ...addressOf('shipping', party.shipping_address),
      ],
    }),
  ).data;
}

const CONTACTS: Target<Party, Contact> = {
  source: {
    path: 'contacts',
    type: 'contact',
    list: 'contacts',
    root: 'contact',
    id: 'contact_id',
  },
  schema: Party,
  queryOf: ({ includeArchived }) => ({
    filter_by: includeArchived === true ? 'Status.All' : 'Status.Active',
  }),
  isListed: ({ last_modified_time: time }, { modifiedSince }) =>
    modifiedSince === undefined ||
    Date.parse(Time.safeParse(time).data ?? '') >= Date.parse(modifiedSince),
  complete: each(contactFrom),
};

/** The currency of a contact that a write names. */
export async function contactCurrency(
  ctx: CallContext,
  id: string,
): Promise<Result<CurrencyCode>> {
  const found = await rawOf(ctx, CONTACTS.source, id);
  if (!found.ok) {
    return found.error.code === 'not_found'
      ? err(
          createError('rejected', {
            reason: 'other',
            issues: [
              { path: 'contactId', message: 'There is no such contact.' },
            ],
          }),
        )
      : found;
  }
  const code = CurrencyCode.safeParse(found.value['currency_code']).data;
  return code === undefined ? err(createError('response_invalid')) : ok(code);
}

const AGAIN = [
  'contact_name',
  'company_name',
  'contact_type',
  'customer_sub_type',
  'contact_number',
  'website',
  'currency_id',
  'payment_terms',
  'payment_terms_label',
  'credit_limit',
  'pricebook_id',
  'language_code',
  'notes',
  'tags',
  'owner_id',
  'billing_address',
  'shipping_address',
  'contact_persons',
];

const PERSON_AGAIN = [
  'contact_person_id',
  'salutation',
  'first_name',
  'last_name',
  'email',
  'phone',
  'mobile',
  'designation',
  'department',
  'skype',
  'is_primary_contact',
];

type Addresses = NonNullable<ContactUpdate['addresses']>;
type Kind = 'billing' | 'shipping';

const NO_ADDRESS = {
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
};

/** The address of one kind. What it does not say is emptied, and so is one that is not in the list. */
function addressTo(addresses: Addresses, kind: Kind): Body {
  const address = {
    ...NO_ADDRESS,
    ...addresses.find(one => one.kind === kind),
  };
  return {
    address: address.line1,
    street2: address.line2,
    city: address.city,
    state: address.region,
    zip: address.postalCode,
    country: address.country,
  };
}

const addressesTo = (addresses?: Addresses): Body =>
  addresses === undefined
    ? {}
    : {
        billing_address: addressTo(addresses, 'billing'),
        shipping_address: addressTo(addresses, 'shipping'),
      };

const personTo = (fields: ContactUpdate): Body =>
  given({
    first_name: fields.firstName,
    last_name: fields.lastName,
    email: fields.email,
    phone: fields.phone,
    // The mobile number is read when there is no phone, so it is cleared too.
    mobile: fields.phone === '' ? '' : undefined,
  });

const isPrimary = (person: Raw): boolean =>
  person['is_primary_contact'] === true;

const Persons = z.array(Raw).readonly().nullish();

/** Everyone the contact has, with the changes in the primary one. */
function personsTo(now: Raw, changes: Body): JsonValue {
  const persons = Persons.parse(now['contact_persons']) ?? [];
  const others = persons.filter(one => !isPrimary(one));
  return [
    {
      ...again(persons.find(one => isPrimary(one)) ?? {}, PERSON_AGAIN),
      ...changes,
      is_primary_contact: true,
    },
    ...others.map(one => again(one, PERSON_AGAIN)),
  ];
}

const isEmpty = (body: Body): boolean => Object.keys(body).length === 0;

/** What a create and a change have in common. */
async function headTo(
  ctx: CallContext,
  fields: ContactUpdate,
): Promise<Result<Body>> {
  const currency =
    fields.currency === undefined
      ? ok(undefined)
      : await currencyIdOf(ctx, fields.currency);
  return currency.ok
    ? ok(
        given({
          contact_name: fields.name,
          company_name: fields.companyName,
          website: fields.website,
          contact_number: fields.accountNumber,
          currency_id: currency.value,
        }),
      )
    : currency;
}

const newBody = (input: ContactCreate, head: Body): Body => {
  const person = personTo(input);
  return {
    contact_type: input.isCustomer ? 'customer' : 'vendor',
    ...head,
    ...(input.accountNumber === undefined
      ? {}
      : { ignore_auto_number_generation: true }),
    ...(input.addresses.length === 0 ? {} : addressesTo(input.addresses)),
    ...(isEmpty(person)
      ? {}
      : { contact_persons: [{ ...person, is_primary_contact: true }] }),
  };
};

const changedBody =
  (changes: ContactUpdate, head: Body) =>
  (now: Raw): Body => {
    const person = personTo(changes);
    return {
      ...head,
      ...addressesTo(changes.addresses),
      ...(isEmpty(person) ? {} : { contact_persons: personsTo(now, person) }),
    };
  };

export const contacts = {
  ...readsOf(CONTACTS),
  create: async (ctx, input) => {
    const head = await headTo(ctx, input);
    return head.ok
      ? await createOne(ctx, CONTACTS, { body: newBody(input, head.value) })
      : head;
  },
  update: async (ctx, id, changes) => {
    const head = await headTo(ctx, changes);
    return head.ok
      ? await changeOne(CONTACTS, {
          body: changedBody(changes, head.value),
          names: AGAIN,
          status: changes.status,
        })(ctx, id)
      : head;
  },
  delete: deleteOf(CONTACTS.source),
} satisfies HandlerOf<'contact'>;
