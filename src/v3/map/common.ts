// What every mapping needs. The manual shows an id, an amount or a postal code as text in one place and as a
// number in another, and a text without a value as "", " " or null. So each is read in every form.

import type { JsonValue } from '@billfold/server/connector';
import { z } from 'zod';

/** A mapped record, or nothing when a value of the record cannot be mapped. */
export type Mapped<R> = R | undefined;

/** Any object of the API, with the fields that it has. */
export type Raw = Readonly<Record<string, JsonValue>>;
export const Raw: z.ZodType<Raw> = z.record(z.string(), z.json());

const Plain = z.union([z.string(), z.number()]).nullish();

const textOf = (value: z.infer<typeof Plain>): string | undefined => {
  const text = String(value ?? '').trim();
  return text === '' ? undefined : text;
};

/** A text, or nothing when it says nothing. */
export const Text = Plain.transform(value => textOf(value));

/** The id of a record that a record names, or nothing. A number that is not exact is not an id. */
export const Key = z
  .union([z.string(), z.int()])
  .nullish()
  .transform(value => textOf(value));

/** The id that a record always has. */
export const Id = Key.pipe(z.string());

/** The digits without zeros at the end of the fraction. */
export const withoutZeros = (digits: string): string => {
  const [whole = '', fraction = ''] = digits.split('.');
  const last = Array.from(fraction).findLastIndex(digit => digit !== '0');
  return last < 0 ? whole : `${whole}.${fraction.slice(0, last + 1)}`;
};

/** A number as the text that the unified model has for it, or nothing. */
export const Num = Plain.transform(value => {
  const text = textOf(value);
  return text === undefined ? undefined : withoutZeros(text);
});
export type Num = z.infer<typeof Num>;

/** The same time as an ISO text with a time zone. The API has `2013-11-18T02:17:40-0800`. */
export const Time = Text.transform(value => {
  const at = Date.parse((value ?? '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(at) ? undefined : new Date(at).toISOString();
});

/** The same fields without those that have no value, since an optional field is left out. */
export const present = (fields: object): object =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

/** One side of a record, or nothing when it says nothing. */
export function group(fields: object): object | undefined {
  const side = present(fields);
  return Object.keys(side).length === 0 ? undefined : side;
}

/** The times that most records have. */
export const Times = { created_time: Time, last_modified_time: Time };
const TimesObject = z.object(Times);

/** The unified id and times of a record. */
export const metaOf = (
  record: z.infer<typeof TimesObject> & { readonly id: string },
): object => ({
  id: record.id,
  createdAt: record.created_time,
  updatedAt: record.last_modified_time,
});

/**
 * Reads a record whose fields have names of their own under common names, for example `invoice_id` as `id`.
 * The pairs are the common name and the name in the API.
 */
export const named = <R>(
  names: Readonly<Record<string, string>>,
  schema: z.ZodType<R>,
): z.ZodType<R> =>
  Raw.transform((record, { issues }) => {
    const own = Object.entries(names).map(([name, from]) => [
      name,
      record[from],
    ]);
    const read = schema.safeParse({ ...record, ...Object.fromEntries(own) });
    if (read.success) {
      return read.data;
    }
    issues.push({ code: 'custom', input: record });
    return z.NEVER;
  });
