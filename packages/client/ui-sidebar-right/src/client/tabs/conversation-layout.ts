/** Inspect a restored column without disturbing unrelated tabs or floating windows. */
import { dockPaneIds, getPane, type LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SidebarRightTabDefinition } from '../tab-registry.ts'

/**
 * The frame and the mounted seat must agree before the conversation restores focus.
 * @param layout - arriving Session's saved surface.
 * @param types - active tab registrations.
 * @returns whether a selected docked tab should yield to the chat on narrow entry.
 */
export function collapseOnNarrowEntry(
  layout: LayoutState, types: readonly SidebarRightTabDefinition[],
): boolean {
  return dockPaneIds(layout).some((id) => {
    const selected = getPane(layout, id).activeTabId
    return selected !== undefined && types.some(type => type.kind === layout.tabs[selected]?.kind && type.collapseOnNarrowEntry)
  })
}

/**
 * Floating windows and additional tabs prevent automatic collapse of the whole column.
 * @param layout - dock and floating windows for one Session.
 * @returns the only tab kind when collapsing the column would hide just that tab.
 */
export function soleDockedKind(layout: LayoutState): string | undefined {
  if (layout.floats.length) return undefined
  const [only, ...others] = Object.values(layout.tabs)
  return others.length ? undefined : only?.kind
}
