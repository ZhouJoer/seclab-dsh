/** Apply conversation defaults only while entering the active Session. */
import { useLayoutEffect, useRef, useState } from 'react'
import { dockPaneIds, getPane, type LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { RightbarSeatProps } from '../shell/SidebarRight.tsx'
import { isConversationOnly } from './conversation-layout.ts'

type EntryProps = Pick<RightbarSeatProps,
  'active' | 'sessionId' | 'viewportWidth' | 'canShow' | 'actions' | 'useSessions' | 'useTabTypes' | 't'>

/**
 * @param props - Session-scoped readers and sidebar actions.
 * @param layout - current layout, if the seat has mounted before.
 * @param narrow - whether the frame would cover the conversation on open.
 * @returns whether the first render must withhold the dock while it collapses.
 */
export function useConversationEntry(
  { active, sessionId, viewportWidth, canShow, actions, useSessions, useTabTypes, t }: EntryProps,
  layout: LayoutState | undefined,
  narrow: boolean,
): boolean {
  const linked = useSessions(list => list.byId[sessionId]?.reserved === true)
  const ready = active && linked && viewportWidth > 0 && (narrow || canShow)
  const [entered, setEntered] = useState(false)
  const collapse = useTabTypes((types) => {
    if (!active || entered || !layout?.expanded) return false
    if (!linked && isConversationOnly(layout)) return true
    if (!narrow) return false
    return dockPaneIds(layout).some((id) => {
      const tabId = getPane(layout, id).activeTabId
      return tabId !== undefined && types.some(type => type.kind === layout.tabs[tabId]?.kind && type.collapseOnNarrowEntry)
    })
  })
  useLayoutEffect(() => {
    if (ready) actions.initializeConversation(sessionId, t('conversation.title'), !narrow)
  }, [actions, sessionId, ready, narrow, t])

  const wasLinked = useRef(linked)
  useLayoutEffect(() => {
    const lost = wasLinked.current && !linked
    wasLinked.current = linked
    if (active !== entered) setEntered(active)
    if (collapse || (lost && layout?.expanded && isConversationOnly(layout))) actions.setExpanded(sessionId, false)
  }, [actions, sessionId, active, entered, collapse, linked, layout])
  return collapse
}
