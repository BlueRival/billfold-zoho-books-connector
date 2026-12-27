import { checkConnector } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { zohoBooks } from '../src';
import { SETTINGS } from './mock';

describe('the options of the Zoho Books connector', () => {
  it('describe the connector without a fault', () => {
    expect(checkConnector(zohoBooks, SETTINGS)).toEqual([]);
  });

  it('configure the connector with one adapter', () => {
    const configured = zohoBooks.configure(SETTINGS);
    expect(
      configured.ok && configured.value.adapters.map(({ id }) => id),
    ).toEqual(['v3']);
  });

  it('name each option that is missing or not known', () => {
    const configured = zohoBooks.configure({
      clientId: 'client-1',
      dataCenter: 'mars',
      extra: 'x',
    });
    expect(configured.ok ? [] : configured.error.issues).toEqual([
      {
        path: 'clientSecret',
        message: 'It is missing, or it is not one of the values allowed.',
      },
      {
        path: 'dataCenter',
        message: 'It is missing, or it is not one of the values allowed.',
      },
      { path: 'extra', message: 'There is no such option.' },
    ]);
  });
});
