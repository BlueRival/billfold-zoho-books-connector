// A user's file that loads the connector with require. It is type checked, never run.

import type { Connector } from '@billfold/server';
import { zohoBooks } from '@billfold/zoho-books';

export const connector: Connector = zohoBooks;
