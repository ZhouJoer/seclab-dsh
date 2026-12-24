/** Entry and restoration rules for read-only conversation information. */
import type { LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'

/** Stable key for the read-only page in saved layouts. */
export const CONVERSATION_KIND = 'conversation-info'

/**
 * @param layout - dock and floating windows for one Session.
 * @returns whether hiding the column affects only the conversation information page.
 */
export function isConversationOnly(layout: LayoutState): boolean {
  if (layout.floats.length) return false
  const [only, ...others] = Object.values(layout.tabs)
  return only?.kind === CONVERSATION_KIND && !others.length
}
