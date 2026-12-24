/** Inspect a restored column without disturbing unrelated tabs or floating windows. */
import type { LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'

/**
 * @param layout - dock and floating windows for one Session.
 * @returns the only tab kind when collapsing the column would hide just that tab.
 */
export function soleDockedKind(layout: LayoutState): string | undefined {
  if (layout.floats.length) return undefined
  const [only, ...others] = Object.values(layout.tabs)
  return others.length ? undefined : only?.kind
}
