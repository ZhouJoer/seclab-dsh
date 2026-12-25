/** Read-only workbench record associated with the visible conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DirectoryHooks } from './directory.ts'
import { NS } from './locales.ts'
import css from './RecordSummary.module.css'

type SummaryProps = PropsLocale<typeof NS> & InjectFace<{ hooks: DirectoryHooks }>
  & Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'sessionId' | 'useTabInfo' | 'useWorkspaces' | 'useSessions'>
  & { retry(): void }

function RecordTitle({ t }: PropsLocale<typeof NS>) {
  return <>{t('recordTitle')}</>
}

function RecordSummary({ sessionId, useTabInfo, useDirectory, useSessions, useWorkspaces, retry, t }: SummaryProps) {
  const { tab } = useTabInfo()
  const directory = useDirectory(value => value)
  const chat = useSessions(list => list.byId[sessionId])
  const workspace = useWorkspaces(list => list.items.find(item => item.sessionIds.includes(sessionId))?.title)
  if (!tab.visible) return null

  if (directory.failed) return <div className={css.notice}>
    <span role="status">{t('recordUnavailable')}</span>
    <button type="button" onClick={retry}>{t('dashboardRetry')}</button>
  </div>
  if (!directory.received) return <p className={css.notice} role="status">{t('dashboardLoading')}</p>

  // A restored tab's navigation parameters can belong to an earlier selection.
  const [match, ...others] = directory.projects.filter(item => item.sessions.some(binding => binding.sessionId === sessionId))
  if (!chat?.reserved || !match || others.length > 0) {
    return <p className={css.notice} role="status">{t('unavailableReference')}</p>
  }
  const { project, sessions } = match
  const primary = project.mainSessionId === sessionId
  const count = new Set(sessions.map(binding => binding.sessionId)).size
  return <section className={css.summary} aria-label={t('recordTitle')}>
    <header>
      {project.archived && <span className={css.archive}>{t('recordArchived')}</span>}
      <h2 dir="auto">{project.title}</h2>
    </header>
    <dl>
      {workspace && <div><dt>{t('dashboardWorkspace')}</dt><dd dir="auto">{workspace}</dd></div>}
      <div><dt>{t('recordConversations')}</dt><dd>{count}</dd></div>
      <div><dt>{t('recordCurrent')}</dt><dd>
        {t(primary ? 'recordPrimary' : 'recordRelated')}
        {chat.displayTitle && chat.displayTitle !== project.title && <bdi>{chat.displayTitle}</bdi>}
        {chat.blank && <bdi>{t('recordEmpty')}</bdi>}
      </dd></div>
      {!chat.blank && chat.updatedAt > 0 && <div>
        <dt>{t('recordUpdated')}</dt>
        <dd>{new Date(chat.updatedAt).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' })}</dd>
      </div>}
    </dl>
  </section>
}

/**
 * Override the saved information page for the lifetime of the workbench.
 * @param ctx - workbench client scope with the right sidebar registry.
 * @param directory - shared catalog and its read-only refresh operation.
 */
export function registerRecordSummary(ctx: Context, directory: DirectoryHooks['directory'] & { start(): void }): void {
  const id = '@deepseek-ai/dsh-experimental-client-ui-security-analysis/record-summary'
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: id, locale: NS,
    inject: () => ({ hooks: { directory }, retry: () => { directory.start() } }),
  }, RecordSummary))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: id, locale: NS,
  }, RecordTitle))
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id, kind: 'conversation-info', priority: 'extension', title: () => t('recordTitle'),
    initialForReservedSession: true, collapseOnNarrowEntry: true,
  }), 'workbench: linked record summary')
}
