/**
 * Reopens the collapsed panel from the conversation header without reserving sidebar width. On mobile keep
 * the hidden button mounted during the slide so the title width stays stable.
 * @see [The expand button](../../../README.md#the-expand-button)
 */
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { InjectFace, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCallback, type MouseEvent, type ReactNode } from 'react'
import { activeDockPaneId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import clsx from 'clsx'
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: the `useMobile` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type { createSidebarRightStore } from '../stores.ts'
import { updateWithPaneFocus } from './close-focus.ts'
import css from './ExpandButton.module.css'

/** The button's props: the header corner seat, the shared store, and copy. */
export type ExpandButtonProps =
  & PropsRuntime<'conversation.session.header.corner'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>
  & InjectFace<{ hooks: { shortcuts: HostObservable<readonly ShortcutCatalogEntry[]> } }>

/** Keyboard activation moves focus into the dock. An open panel only retains the disabled button on mobile. */
export function ExpandButton({ sessionId, useStore, actions, t, useShortcuts, useMobile }: ExpandButtonProps): ReactNode {
  // A session with no surface yet is collapsed: the panel seat materializes the
  // surface on its own mount, and until then there is nothing expanded.
  const shortcut = useShortcuts(entries => entries.find(entry => entry.id === 'sidebar.right.toggle'))
  const expanded = useStore(state => state.bySession[sessionId]?.layout.expanded ?? false)
  const dock = useStore((state) => {
    const layout = state.bySession[sessionId]?.layout
    return layout && !layout.expanded ? activeDockPaneId(layout) : undefined
  })
  const mobile = useMobile()
  const expand = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget
    const open = () => { actions.setExpanded(sessionId, true) }
    if (event.detail !== 0 || button.ownerDocument.activeElement !== button) {
      open()
      return
    }
    updateWithPaneFocus(button.ownerDocument, sessionId, () => {
      open()
      return dock
    })
  }, [actions, sessionId, dock])
  if (expanded && !mobile) return null
  return (
    <Tooltip label={t('chrome.expand')} shortcutKeys={shortcut?.keys} side="bottom" delayMs={500} disabled={expanded}>
      <Button
        size="sm"
        className={clsx(css.button, expanded && css.expanded)}
        disabled={expanded}
        aria-label={t('chrome.expandAria')}
        aria-keyshortcuts={shortcut?.aria}
        data-sidebar-right-expand={sessionId}
        onClick={expand}
      >
        <IconPanelLeftOutlineRegular className={css.icon} />
      </Button>
    </Tooltip>
  )
}
