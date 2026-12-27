import { describe, expect, it } from 'vitest';
import * as zohoBooksModule from '../src';
import { runConnectorContract } from '@billfold/server/testkit';
import { ATTRIBUTES, SETTINGS } from './mock';

describe('the Zoho Books connector', () => {
  it('keeps the connector contract', async () => {
    const faults = await runConnectorContract({
      module: zohoBooksModule,
      options: SETTINGS,
      fixtures: 'test/fixtures',
      credentialAttributes: ATTRIBUTES,
    });
    expect(faults).toEqual([]);
  });
});
