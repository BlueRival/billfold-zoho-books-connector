// Reads, creates, changes, publishes and deletes the journals. What is mapped is in map/journal.ts. The
// calls are from https://www.zoho.com/books/api/v3/journals/ (read 2026-12-27):
// - no page says that a new journal is published, so one that comes back as a draft is published when it
//   belongs in the books;
// - no call makes a published journal a draft again or voids it.

import { JournalEntry } from '@billfold/server';
import type { JournalEntryCreate, JournalEntryUpdate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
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

/** What a change sends over what the entry has. An entry that cannot be read is not changed. */
function changesTo(now: Raw, changes: JournalEntryUpdate): Result<Body> {
  const { data: journal } = Journal.safeParse(now);
  return journal === undefined
    ? err(createError('response_invalid'))
    : ok(entryTo(changes, journal.currency_code));
}

const isPosted = (now: Raw): boolean => now['status'] === 'published';

interface Change {
  readonly id: string;
  readonly now: Raw;
  readonly changes: JournalEntryUpdate;
}

/** Sends the changes of an entry that was just read, and publishes it when it is to be in the books. */
async function changed(
  ctx: CallContext,
  { id, now, changes }: Change,
): Promise<Result<undefined>> {
  const body = changesTo(now, changes);
  if (!body.ok) {
    return body;
  }
  const sent = await change(ctx, SOURCE, {
    id,
    now,
    names: AGAIN,
    body: body.value,
  });
  return sent.ok && changes.post === true && !isPosted(now)
    ? await act(ctx, SOURCE, { id, action: PUBLISH })
    : sent;
}

const update =
  (changes: JournalEntryUpdate): Get<JournalEntry> =>
  async (ctx, id) => {
    const now = await rawOf(ctx, SOURCE, id);
    if (!now.ok) {
      return now;
    }
    if (changes.post === false && isPosted(now.value)) {
      return refused('post', 'An entry in the books cannot be a draft again.');
    }
    const done = await changed(ctx, { id, now: now.value, changes });
    return done.ok ? await getOf(JOURNALS)(ctx, id) : done;
  };

export const journalEntries = {
  ...readsOf(JOURNALS),
  create,
  update: async (ctx, id, changes) => await update(changes)(ctx, id),
  delete: deleteOf(SOURCE),
} satisfies HandlerOf<'journal_entry'>;
