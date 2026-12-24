/** Apply conversation defaults only while entering the active Session. */
import { useLayoutEffect, useRef, useState } from 'react'
import { dockPaneIds, getPane, type LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { RightbarSeatProps } from '../shell/SidebarRight.tsx'
import { pageAddress } from '../contract/seed.ts'
import { soleDockedKind } from './conversation-layout.ts'

type EntryProps = Pick<RightbarSeatProps,
  'active' | 'sessionId' | 'viewportWidth' | 'canShow' | 'actions' | 'useSessions' | 'useTabTypes'>

/**
 * @param props - Session-scoped readers and sidebar actions.
 * @param layout - current layout, if the seat has mounted before.
 * @param narrow - whether the frame would cover the conversation on open.
 * @returns whether the first render must withhold the dock while it collapses.
 */
export function useConversationEntry(
  { active, sessionId, viewportWidth, canShow, actions, useSessions, useTabTypes }: EntryProps,
  layout: LayoutState | undefined,
  narrow: boolean,
): boolean {
  const page = useTabTypes(types => types.find(type => type.initialForReservedSession))
  const only = layout && soleDockedKind(layout)
  const reserved = useSessions(list => list.byId[sessionId]?.reserved === true)
  const linked = reserved && page !== undefined
  const ready = active && linked && viewportWidth > 0 && (narrow || canShow)
  const [entered, setEntered] = useState(false)
  const collapse = useTabTypes((types) => {
    if (!active || entered || !layout?.expanded) return false
    if (!reserved && types.some(type => type.kind === only && type.initialForReservedSession)) return true
    if (!narrow) return false
    return dockPaneIds(layout).some((id) => {
      const tabId = getPane(layout, id).activeTabId
      return tabId !== undefined && types.some(type => type.kind === layout.tabs[tabId]?.kind && type.collapseOnNarrowEntry)
    })
  })
  useLayoutEffect(() => {
    if (ready) actions.initializePage(sessionId, { kind: page.kind, title: page.title(pageAddress(page.kind)) }, !narrow)
  }, [actions, sessionId, ready, narrow, page])

  const initialKind = linked ? page.kind : undefined
  const previousKind = useRef(initialKind)
  useLayoutEffect(() => {
    const lost = only !== undefined && previousKind.current === only && initialKind !== only
    previousKind.current = initialKind
    if (active !== entered) setEntered(active)
    if (collapse || (lost && layout?.expanded)) actions.setExpanded(sessionId, false)
  }, [actions, sessionId, active, entered, collapse, initialKind, only, layout?.expanded])
  return collapse
}
