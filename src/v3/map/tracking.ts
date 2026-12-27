// The reporting tags of a line, as tracking.

import type { TrackingRef } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { z } from 'zod';
import { Key } from './common';

export const Tags = z
  .array(z.object({ tag_id: Key, tag_option_id: Key }))
  .readonly()
  .nullish();

export const trackingOf = (tags: z.infer<typeof Tags>): readonly object[] =>
  (tags ?? []).flatMap(({ tag_id: categoryId, tag_option_id: optionId }) =>
    categoryId === undefined || optionId === undefined
      ? []
      : [{ categoryId, optionId }],
  );

export const tagsTo = (
  tracking: readonly TrackingRef[],
): readonly JsonValue[] =>
  tracking.map(({ categoryId, optionId }) => ({
    tag_id: categoryId,
    tag_option_id: optionId,
  }));
