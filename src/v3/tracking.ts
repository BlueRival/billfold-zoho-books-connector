// Reads the reporting tags as tracking categories, and their options. Written from
// https://www.zoho.com/books/api/v3/reporting-tags/ (read 2026-12-27).
// - The list of tags has no pages. The options of a tag come 200 at a time, as a tree.
// - An option does not say which tag it belongs to, and there is no read of one, so all options are read.
// - A tag that is the class of the organization is a class, and any other is custom.
// - Neither one has a time.

import { TrackingCategory, TrackingOption } from '@billfold/server';
import type { ListQuery } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { Id, Raw } from './map/common';
import type { Mapped } from './map/common';
import { allOf, inTurn, mapped } from './reads';
import { read } from './request';

const Tag = z.object({
  tag_id: Id,
  tag_name: z.string(),
  is_active: z.boolean(),
  is_class: z.boolean().nullish(),
});
type Tag = z.infer<typeof Tag>;

const Option = z.object({
  option_id: Id,
  option_name: z.string(),
  is_active: z.boolean(),
  children: z.array(Raw).readonly().nullish(),
});

const statusOf = (isActive: boolean) => (isActive ? 'active' : 'archived');

async function tagsOf(ctx: CallContext): Promise<Result<readonly Tag[]>> {
  const answer = await ctx.http.json(
    read(ctx, { operation: 'tracking_category.list', path: 'reportingtags' }),
    z.object({ reporting_tags: z.array(Tag).readonly() }),
  );
  return answer.ok ? ok(answer.value.value.reporting_tags) : answer;
}

const categoryFrom = (tag: Tag) =>
  TrackingCategory.safeParse({
    id: tag.tag_id,
    status: statusOf(tag.is_active),
    name: tag.tag_name,
    kind: tag.is_class === true ? 'class' : 'custom',
  }).data;

interface Waiting {
  readonly raw: Raw;
  /** Missing for an option at the top. */
  readonly parentId?: string;
}

/** An option, and the ones right under it. */
function optionFrom(
  { tag_id: categoryId, is_active: isUsed }: Tag,
  { raw, ...parent }: Waiting,
): Mapped<{
  readonly option: TrackingOption;
  readonly under: readonly Waiting[];
}> {
  const own = Option.safeParse(raw);
  if (!own.success) {
    return undefined;
  }
  const { option_id: id, option_name: name, children } = own.data;
  const option = TrackingOption.parse({
    id,
    status: statusOf(isUsed && own.data.is_active),
    categoryId,
    name,
    ...parent,
  });
  const under = (children ?? []).map(child => ({ raw: child, parentId: id }));
  return { option, under };
}

/** The options of a tag, each one after the one that it is under. */
function optionsIn(
  tag: Tag,
  tree: readonly Raw[],
): Result<readonly TrackingOption[]> {
  const waiting: Waiting[] = tree.map(raw => ({ raw }));
  const options: Mapped<TrackingOption>[] = [];
  for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
    const found = optionFrom(tag, next);
    options.push(found?.option);
    waiting.push(...(found?.under ?? []));
  }
  return mapped(options);
}

async function categoriesOf(
  ctx: CallContext,
): Promise<Result<readonly TrackingCategory[]>> {
  const tags = await tagsOf(ctx);
  return tags.ok ? mapped(tags.value.map(tag => categoryFrom(tag))) : tags;
}

async function optionsOf(
  ctx: CallContext,
): Promise<Result<readonly TrackingOption[]>> {
  const tags = await tagsOf(ctx);
  if (!tags.ok) {
    return tags;
  }
  const found = await inTurn(tags.value, async tag => {
    const tree = await allOf(
      ctx,
      {
        path: 'reportingtags/options',
        type: 'tracking_option',
        list: 'options',
      },
      { tag_id: tag.tag_id },
    );
    return tree.ok ? optionsIn(tag, tree.value) : tree;
  });
  return found.ok ? ok(found.value.flat()) : found;
}

type Kept = { readonly id: string; readonly status: 'active' | 'archived' };
type ReadOnly<R> = Required<
  Pick<ObjectHandler<R, never, never>, 'list' | 'get'>
>;

/** The list and the read of records that are all read at once. */
const wholeReads = <R extends Kept>(
  all: (ctx: CallContext) => Promise<Result<readonly R[]>>,
): ReadOnly<R> => ({
  list: async (ctx, { includeArchived }: ListQuery) => {
    const found = await all(ctx);
    return found.ok
      ? ok({
          items: found.value.filter(
            ({ status }) => includeArchived === true || status === 'active',
          ),
        })
      : found;
  },
  get: async (ctx, id) => {
    const found = await all(ctx);
    if (!found.ok) {
      return found;
    }
    const one = found.value.find(({ id: own }) => own === id);
    return one === undefined ? err(createError('not_found')) : ok(one);
  },
});

export const trackingCategories = wholeReads(categoriesOf);
export const trackingOptions = wholeReads(optionsOf);
