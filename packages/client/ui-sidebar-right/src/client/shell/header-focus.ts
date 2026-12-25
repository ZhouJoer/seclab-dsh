/** Focus transfer between one conversation's header and docked panes. */
import { useCallback, type MouseEvent } from 'react'
import { activeDockPaneId, type PaneId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { openWithPaneFocus } from './close-focus.ts'
import type { ExpandButtonProps } from './ExpandButton.tsx'

/**
 * Restore the selected pane on keyboard activation from the focused header button.
 * @param props - header button's Session and sidebar store.
 * @returns an expansion handler that transfers keyboard focus only on explicit activation.
 */
export function useHeaderExpansion(
  props: Pick<ExpandButtonProps, 'sessionId' | 'useStore' | 'actions'>,
): (event: MouseEvent<HTMLButtonElement>) => void {
  const { sessionId, useStore, actions } = props
  const dock = useStore((state) => {
    const layout = state.bySession[sessionId]?.layout
    return layout && !layout.expanded ? activeDockPaneId(layout) : undefined
  })
  return useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget
    const open = () => { actions.setExpanded(sessionId, true) }
    if (event.detail !== 0 || button.ownerDocument.activeElement !== button) {
      open()
      return
    }
    openWithPaneFocus(button.ownerDocument, sessionId, () => {
      open()
      return dock
    })
  }, [actions, sessionId, dock])
}

/**
 * Return focus to the same Session's header if closing the dock would leave focus in a hidden pane.
 * @param document - document containing the dock and conversation header.
 * @param sessionId - Session owning the command.
 * @param change - synchronous layout update, optionally selecting a pane to focus.
 */
export function updateWithPaneFocus(document: Document, sessionId: SessionId, change: () => PaneId | void): void {
  const before = document.activeElement
  const dock = before?.closest<HTMLElement>('[data-dockkit-pane]')?.closest<HTMLElement>('[data-sidebar-right-panel]')
  const inDock = dock?.dataset.sidebarRightSession === sessionId && dock.hasAttribute('data-sidebar-right-open')
  openWithPaneFocus(document, sessionId, () => change() ?? undefined)
  if (!inDock || dock.hasAttribute('data-sidebar-right-open')
    || (document.activeElement !== document.body && document.activeElement !== before)) return
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-sidebar-right-expand]:enabled')
  const header = [...buttons].find(button => button.dataset.sidebarRightExpand === sessionId
    && !button.closest('[hidden], [inert], [aria-hidden="true"]'))
  header?.focus({ preventScroll: true })
}
