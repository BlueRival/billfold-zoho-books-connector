// Amounts of records in one currency. The API has them as numbers.

import { fromMinorUnits, toMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import type { Num } from './common';

/** Reads an amount. Without a value it is zero. One that cannot be read is NaN, which no unified schema takes. */
export type Amount = (value: Num) => number;

export const amountsIn =
  (currency: CurrencyCode): Amount =>
  value => {
    const read = toMinorUnits(value ?? '0', currency);
    return read.ok ? read.value : Number.NaN;
  };

export const sum = (amounts: readonly number[]): number =>
  amounts.reduce((total, amount) => total + amount, 0);

/** An amount in minor units as the number that the API takes. */
export function amountTo(minor: number, currency: CurrencyCode): number {
  const text = fromMinorUnits(minor, currency);
  return text.ok ? Number(text.value) : Number.NaN;
}
