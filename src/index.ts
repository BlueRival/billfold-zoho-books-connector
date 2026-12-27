// The Zoho Books connector for Billfold. This package exports this one value.

import { ConnectorId, ok } from '@billfold/server/connector';
import type { Connector } from '@billfold/server/connector';
import { authOf } from './auth';
import { configFields, readSettings } from './options';
import { adapterOf } from './v3';
import { inspect } from './v3/inspect';

export const zohoBooks: Connector = {
  manifest: {
    id: ConnectorId.parse('zoho-books'),
    name: 'Zoho Books',
    pkce: false,
  },
  configFields,
  configure: options => {
    const settings = readSettings(options);
    if (!settings.ok) {
      return settings;
    }
    const adapter = adapterOf();
    return ok({
      auth: authOf(settings.value),
      adapters: [adapter],
      inspect: async () => await inspect(adapter),
    });
  },
};
