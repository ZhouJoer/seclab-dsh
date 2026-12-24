/** Focus continuity after page operations replace docked or floating pane elements. */
import { flushSync } from 'react-dom'
import type { PaneId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { visibleSidebarPane } from '../focus.ts'

/**
 * Focus the selected pane after an open or split, or the header control when its dock closes.
 * @param document - product document owning the input focus.
 * @param sessionId - Session owning the dock and header.
 * @param change - synchronous operation returning a pane to focus when one was selected.
 */
export function updateWithPaneFocus(document: Document, sessionId: SessionId, change: () => PaneId | void): void {
  const before = document.activeElement
  const dock = before?.closest<HTMLElement>('[data-dockkit-pane]')?.closest<HTMLElement>('[data-sidebar-right-panel]')
  const inDock = dock?.dataset.sidebarRightSession === sessionId && dock.hasAttribute('data-sidebar-right-open')
  const paneId = flushSync(change)
  if (paneId !== undefined) {
    visibleSidebarPane(document, sessionId, paneId)?.focus({ preventScroll: true })
    return
  }
  if (!inDock || dock.hasAttribute('data-sidebar-right-open')
    || (document.activeElement !== document.body && document.activeElement !== before)) return
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-sidebar-right-expand]:enabled')
  const header = [...buttons].find(button => button.dataset.sidebarRightExpand === sessionId
    && !button.closest('[hidden], [inert], [aria-hidden="true"]'))
  header?.focus({ preventScroll: true })
}

/**
 * Commit a focused page's removal before focusing a surviving visible pane.
 * @param document - product document owning the input focus.
 * @param sessionId - Session whose page is closing.
 * @param paneId - pane whose page is closing; preferred if it survives.
 * @param close - synchronous cleanup and layout removal; errors preserve focus.
 */
export function closeWithPaneFocus(document: Document, sessionId: SessionId, paneId: PaneId, close: () => void): void {
  const before = document.activeElement
  const owner = before?.closest<HTMLElement>('[data-sidebar-right-session]')
  const source = before?.closest<HTMLElement>('[data-dockkit-pane], [data-dockkit-float]')
  const retain = owner?.dataset.sidebarRightSession === sessionId
    && (source?.dataset.dockkitPane ?? source?.dataset.dockkitFloat) === paneId
  flushSync(close)
  if (!retain || (document.activeElement !== document.body && document.activeElement !== before)) return
  visibleSidebarPane(document, sessionId, paneId)?.focus({ preventScroll: true })
}
