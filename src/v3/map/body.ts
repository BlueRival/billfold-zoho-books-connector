// What every body of a write needs. An empty text clears a field.

import type { JsonValue } from '@billfold/server/connector';
import type { Raw } from './common';

export type Body = Readonly<Record<string, JsonValue>>;

type Fields = Readonly<Record<string, JsonValue | undefined>>;

/** The fields that have a value. */
export const given = (fields: Fields): Body =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  );

/** A decimal as the number that the API takes. */
export const numberTo = (decimal?: string): number | undefined =>
  decimal === undefined ? undefined : Number(decimal);

/**
 * The fields with these names, as the record has them. The manual does not say what a change does to a field
 * that it leaves out, so a change sends again what the record has.
 */
export const again = (record: Raw, names: readonly string[]): Body =>
  Object.fromEntries(
    names.flatMap(name => {
      const value = record[name];
      return value === undefined || value === null ? [] : [[name, value]];
    }),
  );
