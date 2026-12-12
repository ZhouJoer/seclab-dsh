/** UTF-8 accounting for adapter artifacts and their evidence pages. @module */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Select a contiguous prefix without serializing the accumulated result for every candidate.
 * @param items - ordered JSON records eligible for this result.
 * @param available - bytes remaining after encoding the response with an empty items array.
 * @param cursor - continuation field for each prefix, including the empty one.
 * @returns whole records that fit, leaving final metadata validation to the caller.
 */
export function fitAdapterItems(items: JsonValue[], available: number, cursor?: (count: number) => number | null): JsonValue[] {
  const cursorBytes = (count: number) => cursor ? String(cursor(count)).length : 0
  let remaining = available + cursorBytes(0)
  let count = 0
  for (const item of items) {
    remaining -= Buffer.byteLength(JSON.stringify(item)) + (count ? 1 : 0)
    if (remaining < cursorBytes(count + 1)) break
    count++
  }
  return count === items.length ? items : items.slice(0, count)
}
