/** Apply conversation defaults only while entering the active Session. */
import { useLayoutEffect, useRef, useState } from 'react'
import type { LayoutState } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { RightbarSeatProps } from '../shell/SidebarRight.tsx'
import { pageAddress } from '../contract/seed.ts'
import { collapseOnNarrowEntry, soleDockedKind } from './conversation-layout.ts'

type EntryProps = Pick<RightbarSeatProps,
  'active' | 'sessionId' | 'viewportWidth' | 'canShow' | 'actions' | 'useSessions' | 'useTabTypes'>

/**
 * Initialize the linked page on entry and keep the chat visible while a restored column collapses.
 * @param props - Session-scoped readers and sidebar actions.
 * @param layout - current layout, if the seat has mounted before.
 * @param narrow - whether the frame would cover the conversation on open.
 * @returns whether the first render must withhold the dock while it collapses.
 */
export function useConversationEntry(
  props: EntryProps,
  layout: LayoutState | undefined,
  narrow: boolean,
): boolean {
  const { active, sessionId, viewportWidth, canShow, actions, useSessions, useTabTypes } = props
  const page = useTabTypes(types => types.find(type => type.initialForReservedSession))
  const only = layout && soleDockedKind(layout)
  const reserved = useSessions(list => list.byId[sessionId]?.reserved === true)
  const linked = reserved && page !== undefined
  const ready = active && linked && viewportWidth > 0 && (narrow || canShow)
  const [entered, setEntered] = useState(false)
  const entering = active && !entered
  const collapse = useTabTypes(types => entering && viewportWidth > 0 && layout?.expanded === true
    && ((!reserved && types.some(type => type.kind === only && type.initialForReservedSession))
      || (narrow && collapseOnNarrowEntry(layout, types))))
  useLayoutEffect(() => {
    if (ready) actions.initializePage(sessionId, { kind: page.kind, title: page.title(pageAddress(page.kind)) }, !narrow)
  }, [actions, sessionId, ready, narrow, page])

  const initialKind = linked ? page.kind : undefined
  const previousKind = useRef(initialKind)
  useLayoutEffect(() => {
    const lost = only !== undefined && previousKind.current === only && initialKind !== only
    previousKind.current = initialKind
    if (!active || viewportWidth > 0) setEntered(active)
    if (collapse || (lost && layout?.expanded)) actions.setExpanded(sessionId, false)
  }, [actions, sessionId, active, viewportWidth, collapse, initialKind, only, layout?.expanded])
  return collapse || (entering && viewportWidth <= 0)
}
