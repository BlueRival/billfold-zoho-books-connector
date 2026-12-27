// Signs in to a trial organization of Zoho Books once, and writes the credentials file of the live tests.
// It prints the companies of the sign-in with their ids. CONTRIBUTING.md lists the variables.
//
//   npm run sign-in

import { signInLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { zohoBooks } from '../dist/index.mjs';

const env = z
  .object({
    ZOHO_BOOKS_CLIENT_ID: z.string().min(1),
    ZOHO_BOOKS_CLIENT_SECRET: z.string().min(1),
    ZOHO_BOOKS_DATA_CENTER: z.string().min(1),
    ZOHO_BOOKS_REDIRECT_URI: z.url(),
    ZOHO_BOOKS_CREDENTIALS_FILE: z.string().min(1),
  })
  .parse(process.env);

console.log(
  await signInLive({
    connector: zohoBooks,
    options: {
      clientId: env.ZOHO_BOOKS_CLIENT_ID,
      clientSecret: env.ZOHO_BOOKS_CLIENT_SECRET,
      dataCenter: env.ZOHO_BOOKS_DATA_CENTER,
    },
    redirectUri: env.ZOHO_BOOKS_REDIRECT_URI,
    credentialsFile: env.ZOHO_BOOKS_CREDENTIALS_FILE,
  }),
);
