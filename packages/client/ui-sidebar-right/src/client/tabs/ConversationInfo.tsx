/** Read-only details from the native conversation and its workspace. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CONVERSATION_KIND } from './conversation-layout.ts'
import css from './ConversationInfo.module.css'

/** Registration key for the built-in conversation information tab. */
export const CONVERSATION_INFO_ID = '@deepseek-ai/dsh-client-ui-sidebar-right/conversation-info'

/**
 * Register the page and its body for the lifetime of the sidebar plugin.
 * @param ctx - client context with the sidebar tab registry and seats installed.
 */
export function registerConversationInfo(ctx: Context): void {
  const t = ctx.locale.bind('sidebarRight')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: CONVERSATION_INFO_ID, kind: CONVERSATION_KIND, priority: 'builtin',
    title: () => t('conversation.title'), collapseOnNarrowEntry: true,
  }), 'sidebar: conversation information')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: CONVERSATION_INFO_ID, locale: 'sidebarRight' }, ConversationInfo,
  )), 'sidebar: conversation information body')
}

/** Render only the visible tab's Session. No message body or draft is copied into the layout.
 * @param props - Session-scoped native catalog readers and labels.
 * @returns current conversation metadata, or no content for an inactive tab.
 */
export function ConversationInfo(props: PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'sidebarRight'>) {
  const { sessionId, t } = props
  const { tab } = props.useTabInfo()
  const session = props.useSessions(list => list.byId[sessionId])
  const workspace = props.useWorkspaces(list => list.items.find(item => item.sessionIds.includes(sessionId))?.title)
  if (!tab.visible || !session) return null
  return <section className={css.info} aria-label={t('conversation.title')}>
    <h2>{session.displayTitle || t('conversation.untitled')}</h2>
    {session.blank && <p>{t('conversation.empty')}</p>}
    <dl>
      {workspace && <><dt>{t('conversation.workspace')}</dt><dd>{workspace}</dd></>}
      {!session.blank && session.updatedAt > 0 && <>
        <dt>{t('conversation.updated')}</dt>
        <dd>{new Date(session.updatedAt).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' })}</dd>
      </>}
    </dl>
  </section>
}
