// What one organization lets this connection use. No page names a way to ask what the user may do, so the
// adapter's own capabilities are given.

import { capabilitiesOf, ok } from '@billfold/server/connector';
import type { Adapter, Inspection, Result } from '@billfold/server/connector';

export const inspect = async (adapter: Adapter): Promise<Result<Inspection>> =>
  await Promise.resolve(
    ok({ adapterId: adapter.id, capabilities: capabilitiesOf(adapter) }),
  );
