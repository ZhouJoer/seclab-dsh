/** A concise research timeline backed by committed project and invocation streams. @module */
import { useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SecuritySkillUsagePage, SecurityActivityFrame, SecurityActivityPage, SecurityDelegation, SecurityToolUsage, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { NS } from './locales.ts'
import { DelegationList } from './DelegationList.tsx'
import { SkillUsage } from './SkillUsage.tsx'
import { CheckpointNotes, ObservationHistory } from './CheckpointNotes.tsx'
import { JudgmentList } from './Judgments.tsx'
import css from './Dashboard.module.css'
import { useProjectActivity, type ProjectActivity } from './useProjectActivity.ts'
import { latestDirection } from './investigation.ts'

/** Project-scoped activity reads and child-history navigation shared by progress views. */
export interface ActivityActions {
  skillUsage(this: void, project: string): Promise<SecuritySkillUsagePage>
  /** Open the recorded one-shot child without continuing it.
   * @param address - committed direct-parent history address.
   */
  openChild(this: void, address: NonNullable<SecurityDelegation['child']>): void
  followActivity(this: void, project: string, signal: AbortSignal): AsyncIterable<SecurityActivityFrame>
  activityDetails(this: void, project: string, checkpoint: string, offset: number, through?: number): Promise<SecurityActivityPage>
  subscribeReset(this: void, listener: () => void): () => void
}
type TimelineProps = Pick<ActivityActions, 'skillUsage' | 'openChild' | 'activityDetails'> & PropsLocale<typeof NS> & {
  project: string
  view: WorkbenchView
  openEvidence?: (id: string) => void
  openFinding?: (id: string) => void
  openPlans?: () => void
}

/** Render research directions without adding a new milestone for every call or turn.
 * @param props - localized project data, streaming reads and committed-view consumer.
 * @returns three-line briefs with on-demand execution and evidence details.
 */
export function ActivityPanel(props: TimelineProps & Pick<ActivityActions, 'followActivity' | 'subscribeReset'> & {
  changed(view: WorkbenchView): void
}) {
  const activity = useProjectActivity(props)
  return <ActivityTimeline {...props} activity={activity} />
}

/** Render execution details using the project owner's subscription.
 * @param props - committed view and shared activity state.
 * @returns research briefs and lazily loaded calls.
 */
export function ActivityTimeline(props: TimelineProps & { activity: ProjectActivity }) {
  const { t, project } = props
  const markdownLabels = { code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') }, footnotes: t('markdownFootnotes') }
  const { usage, briefs, connected } = props.activity
  const { calls: totals, placement } = props.activity
  const task = props.view.records.find(item => item.kind === 'engagement')?.value
  const pending = props.view.records.filter(item => item.kind === 'plan' && item.value.status === 'pending').length
  const blocked = props.view.records.filter(item => item.kind === 'check'
    && (item.value.status === 'blocked' || item.value.status === 'interrupted')).length
  const attention = usage.some(item => item.failed || item.unknown || item.incomplete)
  const checkpoints = props.view.records.filter(item => item.kind === 'checkpoint').map(item => item.value)
  const hasJudgments = props.view.records.some(item => item.kind === 'judgment')
  const delegations = props.view.records.filter(item => item.kind === 'delegation').map(item => item.value)
    .sort((left, right) => left.createdAt - right.createdAt)
  const directions = [
    ...(!checkpoints.length || usage.some(item => !item.checkpointId) || briefs.some(item => !item.checkpointId)
      || delegations.some(item => !item.checkpointId) ? [{ id: '', title: t('activityCurrent'), phase: undefined,
        updatedAt: 0, reason: '', summary: '', next: '', evidenceIds: [] as string[], findings: [] as (typeof checkpoints)[number]['findings'] }] : []),
    ...checkpoints,
  ]
  return <section className={css.timeline} aria-label={t('activityTitle')}>
    <div className={css.timelineHeader}><h3>{t('activityTitle')}</h3><span className={css.connection} data-live={connected} role="status">{t(connected ? 'activityLive' : 'activityDisconnected')}</span>
      {!connected && <button onClick={() => { props.activity.retry() }}>{t('dashboardRetry')}</button>}</div>
    {props.activity.error && <p role="alert" className={css.error}>{props.activity.error}</p>}
    {task && <div className={css.taskBrief}>
      {task.objective && <p><span>{t('objective')}</span> {task.objective}</p>}
      {!!checkpoints.length && <p><span>{t('activityFocus')}</span> {checkpoints.reduce(latestDirection).title}</p>}
      {task.environmentIds.map((id, index) => {
        const env = placement?.environments.find(item => item.id === id)
        const platform = env?.platform
        return <p key={id}><span>{t(index ? 'additionalEnvironment' : 'runOn')}</span> {env?.label ?? id}
          {platform && <> · {platform === 'win32' ? t('toolWindows') : platform === 'linux' ? t('toolLinux')
            : platform === 'darwin' ? t('toolMacOS') : platform}</>}
          {env ? <> · {t(env.runtime === 'ready' ? 'toolRuntimeReady' : env.runtime === 'stopped' ? 'toolRuntimeStopped'
            : env.runtime === 'unavailable' ? 'toolRuntimeUnavailable' : 'toolUnchecked')}</>
            : connected && <> · {t('activityEnvironmentMissing')}</>}
        </p>
      })}
      {connected && !!placement?.routes.length && <details><summary>{t('activityRoutes')}</summary>
        <p>{t('activityRouteHint')}</p>
        {placement.routes.map(route => <p key={route.tool}><code>{route.tool} → {route.environmentId}</code>
          {' · '}{t(route.fixed ? 'activityFixed' : 'activityAuto')}</p>)}
      </details>}
      {(!!pending || !!blocked || attention) && <p><span>{t('activityPendingItems')}</span>
        {pending > 0 && <> {props.openPlans ? <button onClick={props.openPlans}>{t('planApprovals')} {pending}</button>
          : <>{t('planApprovals')} {pending}</>}</>}
        {blocked > 0 && <> {t('blockedChecks')} {blocked}</>}
        {attention && <> {t('activityCheckCalls')}</>}
      </p>}
    </div>}
    <SkillUsage key={project} project={project} skillUsage={props.skillUsage} t={t} />
    <JudgmentList key={project + ':judgments'} view={props.view} openEvidence={props.openEvidence} t={t} />
    <ObservationHistory key={project + ':history'} history={props.view.observationHistory} checkpoints={checkpoints} t={t} />
    {directions.map((direction, index) => {
      const tools = new Map<string, SecurityToolUsage & { confirmed: number; unverified: number }>()
      for (const item of usage.filter(item => item.checkpointId === direction.id)) {
        const previous = tools.get(item.tool)
        tools.set(item.tool, previous ? { ...previous, total: previous.total + item.total,
          confirmed: previous.confirmed + (item.verified ? item.total : 0),
          unverified: previous.unverified + (item.verified ? 0 : item.total),
          running: previous.running + item.running, completed: previous.completed + item.completed,
          failed: previous.failed + item.failed, cancelled: previous.cancelled + item.cancelled,
          unknown: previous.unknown + item.unknown, incomplete: previous.incomplete + item.incomplete }
          : { ...item, confirmed: item.verified ? item.total : 0, unverified: item.verified ? 0 : item.total })
      }
      const calls = totals.find(item => item.checkpointId === direction.id)
      const brief = briefs.find(item => item.checkpointId === direction.id)
      const next = brief && brief.updatedAt > direction.updatedAt && brief.next ? brief.next : direction.next
      return <article className={css.stage} key={direction.id}>
        <header className={css.stageHeader}><span className={css.stageNumber} aria-hidden="true">{index + 1}</span><div>
          {direction.phase && <span className={css.phase}>{t(direction.phase)}</span>}<h4>{direction.title}</h4>
          {calls && <span className={css.muted}>{t('activityCalls')} · {calls.total}</span>}
        </div></header>
        {direction.reason && <p><span className={css.briefLabel}>{t('activityReason')}</span> {direction.reason}</p>}
        <div className={css.toolGrid} aria-label={t('activityTools')}>
          {tools.size ? [...tools.values()].map(item => <div className={css.toolCard} key={item.tool} role="group"
            aria-label={`${item.tool === 'script' ? t('activityScriptShort') : item.tool} ×${item.total}`}>
            <div className={css.toolName}><strong>{item.tool === 'script' ? t('activityScriptShort') : item.tool}</strong><span className={css.toolCount}>×{item.total}</span></div>
            <p>{t('activityConfirmedTool')} {item.confirmed} · {t('activityUnverifiedTool')} {item.unverified}</p>
            <div className={css.toolStates}>
              {item.running > 0 && <span data-state="running">{t('running')} <b>{item.running}</b></span>}
              {item.completed > 0 && <span data-state="completed">{t('completed')} <b>{item.completed}</b></span>}
              {item.failed > 0 && <span data-state="failed">{t('failed')} <b>{item.failed}</b></span>}
              {item.cancelled > 0 && <span>{t('activityCancelled')} <b>{item.cancelled}</b></span>}
              {item.unknown > 0 && <span>{t('activityUnknown')} <b>{item.unknown}</b></span>}
              {item.incomplete > 0 && <span>{t('activityPartial')} <b>{item.incomplete}</b></span>}
            </div>
          </div>) : <span className={css.emptyActivity}>{t('activityNoRecords')}</span>}
        </div>
        <div className={css.brief}><span className={css.briefLabel}>{t(hasJudgments ? 'judgmentStage' : 'activityConclusion')}</span>
          {direction.findings.map((item) => {
            const current = props.view.records.find(record => record.kind === 'finding' && record.value.id === item.id)
            return <p key={item.id}>{current?.kind === 'finding'
              ? <><span className={css.badge}>{t(current.value.status)}</span> {props.openFinding ? <button onClick={() =>
              {  props.openFinding?.(item.id) }}>{current.value.title}</button> : current.value.title}</>
              : t('unavailableReference')}</p>
          })}
          {hasJudgments && (direction.summary || brief?.text) && <p className={css.muted}>{t('judgmentStageHint')}</p>}
          {direction.summary && <><span className={css.observation}>{t('activityObservation')}</span><MarkdownText text={direction.summary} labels={markdownLabels} /></>}
          {!direction.findings.length && !direction.summary && !brief?.text && <p className={css.emptyActivity}>{t('activityNoConclusion')}</p>}
        </div>
        {'activityCursor' in direction && direction.activityCursor !== undefined && calls && calls.latestStart > direction.activityCursor &&
          <p className={css.muted}>{t('activitySince')}</p>}
        <CheckpointNotes checkpoint={direction} brief={brief} t={t} />
        <div className={css.nextAction}><span className={css.briefLabel}>{t('activityNext')}</span><MarkdownText text={next || t('activityPending')} labels={markdownLabels} /></div>
        <DelegationList items={delegations.filter(item => item.checkpointId === direction.id)} view={props.view}
          openChild={props.openChild} t={t} />
        <DirectionDetails key={JSON.stringify([project, direction.id])} {...props} id={direction.id}
          evidenceIds={direction.evidenceIds} latestChange={calls?.latestChange ?? 0} />
      </article>
    })}
  </section>
}

function DirectionDetails(props: TimelineProps & { id: string; evidenceIds: readonly string[]; latestChange: number }) {
  const { t } = props
  const [page, setPage] = useState<SecurityActivityPage>()
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(false)
  const read = async (more = false) => {
    setLoading(true); setError(false)
    try {
      const previous = more ? page : undefined
      const next = await props.activityDetails(props.project, props.id, previous?.next ?? 0, previous?.through)
      setPage(previous ? { ...next, items: [...previous.items, ...next.items] } : next)
    } catch (_error) { setError(true) }
    finally { setLoading(false) }
  }
  return <details onToggle={(event) => { if (event.currentTarget.open && !loading) void read() }}>
    <summary>{t('activityDetails')}</summary>
    {props.evidenceIds.map((id) => {
      const evidence = props.view.records.find(item => item.kind === 'evidence' && item.value.id === id)
      return <p key={id}>{evidence?.kind === 'evidence' ? props.openEvidence ? <button onClick={() =>{  props.openEvidence?.(id) }}>{evidence.value.title}</button> : evidence.value.title : t('unavailableReference')}</p>
    })}
    {error && <p className={css.error} role="alert">{t('activityDetailsFailed')}</p>}
    {page && props.latestChange > page.through && <p role="status">{t('activityStale')}</p>}
    <button disabled={loading} onClick={() => void read()}>{t('activityRefresh')}</button>
    {page?.items.map(item => <article className={css.record} key={item.id}>
      <strong>{item.tools.join(', ')} · {t(item.status === 'cancelled' ? 'activityCancelled' : item.status === 'unknown' ? 'activityUnknown' : item.status)}</strong>
      {!item.verified && <p className={css.muted}>{t('activityCandidates')}</p>}
      {item.requestEnvironmentId && <p>{t('activityRequestEnvironment')} · <code>{item.requestEnvironmentId}</code></p>}
      {item.finishedAt !== undefined && item.finishedAt >= item.startedAt &&
        <p className={css.muted}>{t('activityElapsed')} · {item.finishedAt - item.startedAt} {t('activityMillis')}</p>}
      {item.incomplete && <p>{t('activityIncomplete')}</p>}
      <details><summary>{t('toolDetails')}</summary><pre className={css.artifact}>{item.parameters}</pre><pre className={css.artifact}>{item.detail}</pre>
        <p>{t('activityCall')}: {item.sessionId} / {item.callId}</p></details>
      {props.view.records.filter(record => record.kind === 'evidence' && (item.evidenceIds.includes(record.value.id)
        || (record.value.source.sessionId === item.sessionId && record.value.source.callId === item.callId))).map(record => record.kind === 'evidence'
        ? <p key={record.value.id}>{props.openEvidence ? <button onClick={() =>
        { props.openEvidence?.(record.value.id) }}>{record.value.title}</button>
          : record.value.title} · {record.value.summary}</p> : null)}
      {props.openPlans && item.tools.some(tool => tool === 'security_execute' || tool === 'security_command') &&
        <button onClick={props.openPlans}>{t('planApprovals')}</button>}
    </article>)}
    {loading && <p role="status">{t('dashboardLoading')}</p>}
    {page?.next !== null && page?.next !== undefined && <button disabled={loading} onClick={() => void read(true)}>{t('activityMore')}</button>}
  </details>
}
