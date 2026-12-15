/** Live tool-count entry and Session-selected progress in the native right sidebar. @module */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SecurityToolUsage, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { ActivityPanel, type ActivityActions } from './ActivityPanel.tsx'
import { latestDirection } from './investigation.ts'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'

/** Read-only Session selection and workbench navigation injected by the plugin. */
export interface ConversationProgressActions extends ActivityActions {
  followSessionView(session: SessionId, signal: AbortSignal): AsyncIterable<WorkbenchView>
  openDashboard(projectId?: string, sessionId?: SessionId): void
}

type Props = ConversationProgressActions & PropsLocale<typeof NS> & { sessionId: SessionId }
type SelectionProps = Pick<Props, 'sessionId' | 'followSessionView' | 'subscribeReset' | 't'>

function useSelection(props: SelectionProps) {
  const { sessionId, t } = props
  const [view, setView] = useState<WorkbenchView>({ revision: 0, records: [] })
  const updateView = useCallback((next: WorkbenchView) => {
    setView(previous => next.revision >= previous.revision ? next : previous)
  }, [])
  const [loaded, setLoaded] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [error, setError] = useState('')
  const current = useRef(props)
  current.current = props
  useEffect(() => props.subscribeReset(() => { setEpoch(value => value + 1) }), [props.subscribeReset])
  useEffect(() => {
    const abort = new AbortController()
    setLoaded(false); setError('')
    void (async () => {
      try {
        for await (const next of current.current.followSessionView(sessionId, abort.signal)) {
          if (abort.signal.aborted) break
          updateView(next)
          setLoaded(true)
        }
        if (!abort.signal.aborted) setError(t('activityDisconnected'))
      } catch (error) { if (!abort.signal.aborted) setError(String(error)) }
    })()
    return () => { abort.abort() }
  }, [sessionId, epoch, updateView])
  return { view, updateView, loaded, epoch, setEpoch, error }
}

/** Read-only tool-count streams and sidebar navigation for the compact chat entry. */
export interface ConversationProgressEntryActions extends Pick<ConversationProgressActions, 'followSessionView' | 'subscribeReset' | 'followActivity' | 'openDashboard'> {
  openProgress(): void
}
type EntryProps = ConversationProgressEntryActions & PropsLocale<typeof NS> & { sessionId: SessionId }

/** Show the latest saved work in the selected task without reviving a retired assessment.
 * @param view - Project records for the selected conversation.
 * @returns A saved note, or no preview before the first save or after completion.
 */
export function progressPreview(view: WorkbenchView) {
  const task = view.records.find(row => row.kind === 'engagement')?.value
  if (!task || task.completion || view.records.some(row => row.kind === 'report' && row.value.engagementId === task.id)) return
  const directions = view.records.flatMap(row =>
    row.kind === 'checkpoint' && row.value.engagementId === task.id ? [row.value] : [])
  if (!directions.length) return
  const latest = directions.reduce(latestDirection)
  const retired = view.records.some(row => row.kind === 'judgment' && row.value.checkpoint?.id === latest.id
    && row.value.checkpoint.updatedAt === latest.updatedAt
    && (row.value.status !== 'active' || row.value.comparison?.outcome === 'contradicts'))
  if (!retired) return { text: latest.summary.trim() || latest.title, next: latest.next.trim() }
}

/** Compact progress entry that opens the native sidebar.
 * @param props - Session selection and read-only activity subscriptions.
 * @returns a small badge without occupying transcript space.
 */
export function ConversationProgressEntry(props: EntryProps) {
  const { view, updateView, epoch, error } = useSelection(props)
  const project = view.records.find(item => item.kind === 'engagement')?.value.id
  const [count, setCount] = useState<number>()
  const [running, setRunning] = useState<SecurityToolUsage[]>([])
  const preview = !error && progressPreview(view)
  const activeTools = [...new Set(running.filter(item => item.verified).map(item => item.tool))]
  const childRunning = view.records.some(item => item.kind === 'delegation' && (item.value.status === 'pending' || item.value.status === 'running'))
  const current = useRef(props)
  current.current = props
  useEffect(() => {
    const abort = new AbortController()
    setCount(project ? undefined : 0); setRunning([])
    if (project) void (async () => {
      try {
        for await (const frame of current.current.followActivity(project, abort.signal)) {
          if (abort.signal.aborted) break
          if (frame.type === 'project' || frame.type === 'snapshot') updateView(frame.view)
          if (frame.type === 'project') continue
          setCount(frame.calls.reduce((sum, row) => sum + row.total, 0))
          setRunning(frame.usage.filter(row => row.running > 0))
        }
        if (!abort.signal.aborted) { setCount(undefined); setRunning([]) }
      } catch (_error) { if (!abort.signal.aborted) { setCount(undefined); setRunning([]) } }
    })()
    return () => { abort.abort() }
  }, [project, epoch, updateView])
  if (!project && !error) return null
  return <div className={css.progressLauncher}>
    {preview && <button className={css.progressNote} onClick={() => { props.openProgress() }}
      title={[preview.text, preview.next && props.t('activityNext') + ' · ' + preview.next].filter(Boolean).join('\n')}>
      <span>{props.t('recentNote')}</span> <span>{preview.text}</span>
    </button>}
    <button title={props.t('activityEntry')} onClick={() => { props.openProgress() }}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 12V8m5 4V3m5 9V6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      {props.t('activityCalls')} <span className={css.countBadge}>{error ? '—' : count ?? '—'}</span>
      {(running.length > 0 || childRunning) && <span className={css.runningDot} role="img" aria-label={props.t('running')} />}
      {activeTools.length > 0 && <span className={css.activeTools}> {activeTools.join(' · ')}</span>}
    </button>
    <button onClick={() => { props.openDashboard(project, props.sessionId) }}>{props.t('dashboardEntry')}</button>
  </div>
}

/** Keep a visible progress entry in the native conversation.
 * @param props - session-scoped framework seats and security actions.
 * @returns a compact tool-count entry in the native conversation.
 */
export function ConversationProgressLauncher(props: ConversationProgressEntryActions & PropsLocale<typeof NS> & PropsRuntime<'conversation.input.dock'>) {
  const panel = props.usePanelInfo(value => value.activePanelId)
  return panel === 'security-projects' ? null : <ConversationProgressEntry key={props.sessionId} {...props} />
}

/** Localized title of the Session's progress tab.
 * @param props - namespace-bound translator.
 * @returns the tab label.
 */
export function ConversationProgressTitle(props: PropsLocale<typeof NS>) { return <>{props.t('activityEntry')}</> }

/** Isolate sidebar state when its owning Session changes.
 * @param props - Session-selected activity actions.
 * @returns the current Session's progress.
 */
export function ConversationProgressTab(props: Props) { return <ConversationProgress key={props.sessionId} {...props} /> }

/** Follow selection before subscribing to project activity; keep the native input mounted.
 * @param props - localized actions for the currently displayed Session.
 * @returns a read-only sidebar timeline.
 */
export function ConversationProgress(props: Props) {
  const { t } = props
  const { view, updateView, loaded, setEpoch, error } = useSelection(props)
  const project = view.records.find(item => item.kind === 'engagement')?.value
  return <section className={css.progressDock} aria-label={t('activityEntry')}>
    <div className={css.progressControls}>
      {project && <span className={css.progressName} title={project.title}>{project.title}</span>}
      {!project && <button onClick={() => { props.openDashboard() }}>{t('dashboardEntry')} ↗</button>}
    </div>
    {error && <p role="alert">{error} <button onClick={() => { setEpoch(value => value + 1) }}>{t('dashboardRetry')}</button></p>}
    <div className={css.progressBody}>
      {project ? <ActivityPanel key={project.id} {...props} project={project.id} view={view} changed={updateView} />
        : !error && <p className={css.muted}>{t(loaded ? 'activityNoProject' : 'dashboardLoading')}</p>}
    </div>
  </section>
}
