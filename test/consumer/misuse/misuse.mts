// Wrong uses of the connector that must not compile. Each ends with a comment that says so, and
// lint/must-not-compile.mts checks that the compiler reports an error on each such line and
// on no other. It is type checked, never run.

import * as everything from '@billfold/zoho-books';
import { zohoBooks } from '@billfold/zoho-books';

export const only: 'zohoBooks' = 'zohoBooks' satisfies keyof typeof everything;

export const more: keyof typeof everything = 'classify'; // does not compile: the package exports the connector and nothing else

export function edit(): void {
  zohoBooks.manifest = { ...zohoBooks.manifest, name: 'Books' }; // does not compile: a connector cannot be changed
}

export const chosen = zohoBooks.configure('client-1'); // does not compile: options are named
