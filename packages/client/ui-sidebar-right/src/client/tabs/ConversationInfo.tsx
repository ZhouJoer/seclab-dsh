/** Read-only details from the native conversation and its workspace. @module */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ConversationInfo.module.css'

/** Registration key for the built-in conversation information tab. */
export const CONVERSATION_INFO_ID = '@deepseek-ai/dsh-client-ui-sidebar-right/conversation-info'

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
