// Opens a trial organization of Zoho Books for the live tests. The variables it needs are listed in
// CONTRIBUTING.md.

import type { Connection } from '@billfold/server';
import { openLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { CENTERS } from '../../src/centers';
import { zohoBooks } from '../../src/index';

export const Env = z.object({
  ZOHO_BOOKS_CLIENT_ID: z.string().min(1),
  ZOHO_BOOKS_CLIENT_SECRET: z.string().min(1),
  ZOHO_BOOKS_DATA_CENTER: z.string().min(1),
  // Live tests may write records, so they run against a test account only.
  ZOHO_BOOKS_TENANT_ID: z.string().min(1),
  // The file that `npm run sign-in` wrote. Each refresh writes it again.
  ZOHO_BOOKS_CREDENTIALS_FILE: z.string().min(1),
  // Optional: a file to add each request and its answer to.
  ZOHO_BOOKS_RECORD_TO: z.string().min(1).optional(),
});

// The addresses of the token calls in src/auth.ts. They carry tokens.
const signInUrls = Object.values(CENTERS).map(({ accounts }) => `${accounts}/`);

export async function open(env: z.infer<typeof Env>): Promise<Connection> {
  const path = env.ZOHO_BOOKS_RECORD_TO;
  return await openLive({
    connector: zohoBooks,
    options: {
      clientId: env.ZOHO_BOOKS_CLIENT_ID,
      clientSecret: env.ZOHO_BOOKS_CLIENT_SECRET,
      dataCenter: env.ZOHO_BOOKS_DATA_CENTER,
    },
    companyId: env.ZOHO_BOOKS_TENANT_ID,
    credentialsFile: env.ZOHO_BOOKS_CREDENTIALS_FILE,
    record: path === undefined ? undefined : { path, signInUrls },
  });
}
