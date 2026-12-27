// Reads, creates, changes, publishes and deletes the journals. What is mapped is in map/journal.ts. The
// calls are from https://www.zoho.com/books/api/v3/journals/ (read 2026-12-27):
// - no page says that a new journal is published, so one that comes back as a draft is published when it
//   belongs in the books;
// - no call makes a published journal a draft again or voids it.

import { JournalEntry } from '@billfold/server';
import type { JournalEntryCreate, JournalEntryUpdate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { CallContext, HandlerOf } from '@billfold/server/connector';
import { Journal, entryFrom, entryTo } from './map/journal';
import type { Body } from './map/body';
import type { Raw } from './map/common';
import { each, getOf, rawOf, readsOf } from './reads';
import type { Get, Target } from './reads';
import { act, change, currencyIdOf, deleteOf, make, refused } from './writes';

const JOURNALS: Target<Journal, JournalEntry> = {
  source: {
    path: 'journals',
    type: 'journal_entry',
    list: 'journals',
    root: 'journal',
    id: 'journal_id',
  },
  schema: Journal,
  isTimed: true,
  complete: each(journal => JournalEntry.safeParse(entryFrom(journal)).data),
};
const { source: SOURCE } = JOURNALS;

const PUBLISH = 'status/publish';

const AGAIN = [
  'journal_date',
  'reference_number',
  'notes',
  'journal_type',
  'currency_id',
  'exchange_rate',
  'location_id',
  'line_items',
  'custom_fields',
];

async function create(ctx: CallContext, input: JournalEntryCreate) {
  const currency = await currencyIdOf(ctx, input.currency);
  if (!currency.ok) {
    return currency;
  }
  const made = await make(ctx, SOURCE, {
    body: {
      ...entryTo(input, input.currency),
      currency_id: currency.value,
      status: input.post ? 'published' : 'draft',
    },
  });
  if (!made.ok) {
    return made;
  }
  const { id, record } = made.value;
  const posted =
    input.post && record['status'] === 'draft'
      ? await act(ctx, SOURCE, { id, action: PUBLISH })
      : ok(undefined);
  return posted.ok ? await getOf(JOURNALS)(ctx, id) : posted;
}

/** What a change sends over what the entry has. */
function changesTo(now: Raw, changes: JournalEntryUpdate): Body {
  const journal = Journal.safeParse(now).data;
  return journal === undefined ? {} : entryTo(changes, journal.currency_code);
}

const update =
  (changes: JournalEntryUpdate): Get<JournalEntry> =>
  async (ctx, id) => {
    const now = await rawOf(ctx, SOURCE, id);
    if (!now.ok) {
      return now;
    }
    const isPosted = now.value['status'] === 'published';
    if (changes.post === false && isPosted) {
      return refused('post', 'An entry in the books cannot be a draft again.');
    }
    const changed = await change(ctx, SOURCE, {
      id,
      now: now.value,
      names: AGAIN,
      body: changesTo(now.value, changes),
    });
    const isLeaving = changes.post === true && !isPosted;
    const done =
      changed.ok && isLeaving
        ? await act(ctx, SOURCE, { id, action: PUBLISH })
        : changed;
    return done.ok ? await getOf(JOURNALS)(ctx, id) : done;
  };

export const journalEntries = {
  ...readsOf(JOURNALS),
  create,
  update: async (ctx, id, changes) => await update(changes)(ctx, id),
  delete: deleteOf(SOURCE),
} satisfies HandlerOf<'journal_entry'>;
