// A real run of the installed package: import and require give the same connector, and core
// starts a sign-in with it. Nothing here reaches a network. Any difference ends the run with an
// error. bin/real-run.mts runs it where the packed package is installed.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startSignIn } from '@billfold/server';
import { zohoBooks } from '@billfold/zoho-books';

const required = createRequire(import.meta.url)('@billfold/zoho-books');
assert.deepEqual(Object.keys(required), ['zohoBooks']);
assert.equal(zohoBooks, required.zohoBooks);
console.log('import and require give the same connector');

const started = await startSignIn({
  connector: zohoBooks,
  options: {
    clientId: 'client-1',
    clientSecret: 'secret-1',
    dataCenter: 'us',
  },
  access: 'read',
  redirectUri: 'https://app.test/callback',
  state: 'state-1',
});
assert.equal(started.ok, true);
const url = new URL(started.value.url);
assert.equal(url.origin, 'https://accounts.zoho.com');
assert.equal(url.searchParams.get('client_id'), 'client-1');
assert.equal(url.searchParams.get('state'), 'state-1');
console.log('core starts a sign-in with the installed connector');
