/** A concise research timeline backed by committed project and invocation streams. @module */
import { requirementProgress } from '@deepseek-ai/dsh-experimental-security-analysis/client'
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
import { latestDirection, requirementStates } from './investigation.ts'
import { environmentRuntimeLabelKey } from './environment-runtime.ts'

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

const programLabels = { node: 'activityNode', python: 'activityPython', wsl: 'activityWsl' } as const

function interpreterLabel(shell: SecurityToolUsage['shell'], t: TimelineProps['t']) {
  if (!shell) return t('activityUnattributed')
  return t(shell === 'pwsh' ? 'activityPowerShell' : 'activityBash')
}

function shellLabel(item: Pick<SecurityActivityPage['items'][number], 'shell' | 'requestedProgram'>, t: TimelineProps['t']) {
  const shell = interpreterLabel(item.shell, t)
  if (!item.requestedProgram) return shell
  return t(programLabels[item.requestedProgram]) + ' · ' + shell
}

function ToolCard({ item, t }: { item: SecurityToolUsage; t: TimelineProps['t'] }) {
  const label = item.verified ? item.tool : shellLabel(item, t)
  const program = item.requestedProgram && t(programLabels[item.requestedProgram])
  const { requestErrors = 0, truncated = 0, withStderr = 0 } = item
  const failed = item.failed - requestErrors
  const unverified = item.incomplete - requestErrors - truncated
  return <div className={css.toolCard} role="group" aria-label={`${label} ×${item.total}`}>
    <div className={css.toolName}>
      <strong>{program ?? label}</strong><span className={css.toolCount}>×{item.total}</span>
    </div>
    {program && <div className={css.toolShell}>{interpreterLabel(item.shell, t)}</div>}
    {!item.verified && !item.shell && <p className={css.muted}>{t('activityCandidates')}</p>}
    <div className={css.toolStates}>
      {item.running > 0 && <span data-state="running">{t('running')} <b>{item.running}</b></span>}
      {item.completed > 0 && <span data-state="completed">{t('completed')} <b>{item.completed}</b></span>}
      {failed > 0 && <span data-state="failed">{t('failed')} <b>{failed}</b></span>}
      {requestErrors > 0 && <span data-state="failed">{t('activityRequestError')} <b>{requestErrors}</b></span>}
      {item.cancelled > 0 && <span>{t('activityCancelled')} <b>{item.cancelled}</b></span>}
      {item.unknown > 0 && <span>{t('activityUnknown')} <b>{item.unknown}</b></span>}
    </div>
    {(truncated > 0 || unverified > 0 || withStderr > 0) && <div className={css.toolStates}>
      {truncated > 0 && <span>{t('activityTruncated')} <b>{truncated}</b></span>}
      {unverified > 0 && <span>{t('activityPartial')} <b>{unverified}</b></span>}
      {withStderr > 0 && <span>{t('activityStderr')} <b>{withStderr}</b></span>}
    </div>}
  </div>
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
  const requirements = requirementProgress(props.view)
  const mandatory = requirements.filter(row => row.required)
  const listed = new Set(requirements.map(row => row.checkId))
  const milestones = requirements.length ? [] : props.view.records.flatMap(item =>
    item.kind === 'check' && (item.value.status !== 'planned' || item.value.rationale) ? [item.value] : [])
  const task = props.view.records.find(item => item.kind === 'engagement')?.value
  const outcome = task?.completion
  const pending = props.view.records.filter(item => item.kind === 'plan' && item.value.status === 'pending').length
  const blocked = props.view.records.filter(item => item.kind === 'check'
    && (item.value.status === 'blocked' || item.value.status === 'interrupted')).length
  const attention = usage.some(item => item.failed || item.unknown || item.incomplete)
  const checkpoints = props.view.records.filter(item => item.kind === 'checkpoint').map(item => item.value)
  const currentDirection = checkpoints.length ? checkpoints.reduce(latestDirection) : undefined
  const hasJudgments = props.view.records.some(item => item.kind === 'judgment')
  const delegations = props.view.records.filter(item => item.kind === 'delegation').map(item => item.value)
    .sort((left, right) => left.createdAt - right.createdAt)
  const byDirection = delegations.filter(item => !item.checkId || !listed.has(item.checkId))
  const directions = [
    ...(totals.some(item => !item.checkpointId) || usage.some(item => !item.checkpointId) || briefs.some(item => !item.checkpointId)
      || byDirection.some(item => !item.checkpointId) ? [{ id: '', title: t('activityCurrent'), phase: undefined,
        updatedAt: 0, reason: '', summary: '', next: '', evidenceIds: [] as string[], findings: [] as (typeof checkpoints)[number]['findings'] }] : []),
    ...checkpoints,
  ]
  const latest = new Map<string, (typeof checkpoints)[number]>()
  for (const direction of checkpoints) {
    if (!direction.checkId) continue
    const previous = latest.get(direction.checkId)
    latest.set(direction.checkId, previous ? latestDirection(previous, direction) : direction)
  }
  const acceptedSources = new Map(props.view.records.flatMap(item =>
    item.kind === 'check' && item.value.status === 'completed' ? [[item.value.id, item.value.evidenceIds] as const] : []))
  const embedded = new Set<string>()
  const rows = requirements.map((row) => {
    const direction = latest.get(row.checkId)
    const sources = acceptedSources.get(row.checkId) ?? direction?.evidenceIds
    const cited = sources && new Set(sources).size
    if (direction && direction.title === row.title.slice(0, 100).trim() && direction.reason === row.criterion.slice(0, 300) &&
      direction.summary === row.rationale.slice(0, 300) && direction.next === (row.next ?? '')) {
      embedded.add(direction.id)
      return { row, direction, cited }
    }
    return { row, direction: undefined, cited }
  })

  function renderDirection(direction: (typeof directions)[number], criterion?: string) {
    const tools = usage.filter(item => item.checkpointId === direction.id)
    const calls = totals.find(item => item.checkpointId === direction.id)
    const children = byDirection.filter(item => item.checkpointId === direction.id)
    const brief = briefs.find(item => item.checkpointId === direction.id)
    const laterNext = brief && brief.updatedAt > direction.updatedAt ? brief.next : undefined
    const next = laterNext && laterNext !== direction.next ? laterNext : criterion ? '' : direction.next
    const summary = criterion ? '' : direction.summary
    const heading = <>
      {direction.phase && <span className={css.phase}>{direction === currentDirection && <>{t('activityFocus')} · </>}{t(direction.phase)}</span>}
      {!criterion && <h4>{direction.title}</h4>}
      {calls && <span className={css.muted}> {t('activityCalls')} · {calls.total}</span>}
    </>
    const content = <>
      {criterion ? <p><span>{t('criterion')}</span> {criterion}</p>
        : direction.reason && <p><span className={css.briefLabel}>{t('activityReason')}</span> {direction.reason}</p>}
      {!direction.id && calls && requirements.length > 0 && <p className={css.muted}>{t('activityUnlinkedHint')}</p>}
      {tools.some(item => item.shell) && <p className={css.muted}>{t('activityShellHint')}</p>}
      {tools.length > 0 && <div className={css.toolGrid} aria-label={t('activityTools')}>
        {tools.map(item => <ToolCard key={JSON.stringify([item.tool, item.shell, item.requestedProgram, item.verified])}
          item={item} t={t} />)}
      </div>}
      {(direction.findings.length > 0 || summary) && <div className={css.brief}>
        <span className={css.briefLabel}>{t(hasJudgments ? 'judgmentStage' : 'activityConclusion')}</span>
        {direction.findings.map((item) => {
          const current = props.view.records.find(record => record.kind === 'finding' && record.value.id === item.id)
          return <p key={item.id}>{current?.kind === 'finding'
            ? <><span className={css.badge}>{t(current.value.status)}</span> {props.openFinding ? <button onClick={() =>
            {  props.openFinding?.(item.id) }}>{current.value.title}</button> : current.value.title}</>
            : t('unavailableReference')}</p>
        })}
        {hasJudgments && (summary || brief?.text) && <p className={css.muted}>{t('judgmentStageHint')}</p>}
        {summary && <><span className={css.observation}>{t('activityObservation')}</span><MarkdownText text={summary} labels={markdownLabels} /></>}
      </div>}
      {'activityCursor' in direction && direction.activityCursor !== undefined && calls && calls.latestStart > direction.activityCursor &&
        <p className={css.muted}>{t('activitySince')}</p>}
      <CheckpointNotes checkpoint={direction} brief={brief} t={t} />
      {brief?.budget && <p className={css.muted}>{t('activityTurnBudget')} {brief.budget.used} / {brief.budget.limit}
        {' · '}{t(brief.budget.countCacheReads ? 'activityWithCache' : 'activityWithoutCache')}
        {brief.budget.used >= brief.budget.limit && <> · <strong>{t('activityBudgetReached')}</strong></>}</p>}
      {next && <div className={css.nextAction}><span className={css.briefLabel}>{t('activityNext')}</span>
        <MarkdownText text={next} labels={markdownLabels} /></div>}
      {children.length > 0 && <DelegationList items={children} view={props.view} openChild={props.openChild} t={t} />}
      {(calls || tools.length > 0 || direction.evidenceIds.length > 0) &&
        <DirectionDetails key={JSON.stringify([project, direction.id])} {...props} id={direction.id}
          evidenceIds={direction.evidenceIds} latestChange={calls?.latestChange ?? 0} />}
    </>
    return criterion
      ? <details key={direction.id}><summary>{heading}</summary>{content}</details>
      : <article className={css.stage} key={direction.id}><header className={css.stageHeader}>{heading}</header>{content}</article>
  }

  return <section className={css.timeline} aria-label={t('activityTitle')}>
    <div className={css.timelineHeader}><h3>{t('activityTitle')}</h3><span className={css.connection} data-live={connected} role="status">{t(connected ? 'activityLive' : 'activityDisconnected')}</span>
      {!connected && <button onClick={() => { props.activity.retry() }}>{t('dashboardRetry')}</button>}</div>
    {props.activity.error && <p role="alert" className={css.error}>{props.activity.error}</p>}
    {task && <div className={css.taskBrief}>
      {task.objective && <p><span>{t('objective')}</span> {task.objective}</p>}
      {outcome && !requirements.length && <p><span>{t('graphOutcome')}</span>
        {' '}{outcome.verdict ?? outcome.summary ?? outcome.results.map(result => result.title).join(', ')}</p>}
      {outcome?.limitations && <details>
        <summary>{t('activityVerificationScope')}</summary>
        <p>{outcome.limitations}</p>
      </details>}
      {!!requirements.length && <details open>
        <summary>{t('requiredProgress')} {mandatory.filter(row => row.state === 'passed').length} / {mandatory.length}</summary>
        <ol className={css.deliverables} aria-label={t('requiredProgress')}>
          {rows.map(({ row, direction, cited }) => {
            const linked = delegations.filter(item => item.checkId === row.checkId)
            const waiting = requirements.filter(parent => row.waiting.includes(parent.checkId))
            return <li key={row.checkId}>
              <div>{row.title}{!row.required && <> · {t('itemOptional')}</>}</div>
              <div className={css.muted}>
                <span>{t(requirementStates[row.state])}</span>
                {cited !== undefined && <span> · {t('delegationEvidence')} {cited}</span>}
                {waiting.length > 0 && <> · {waiting.map(parent => parent.title).join(', ')}</>}
              </div>
              {row.rationale && <div>{row.rationale}</div>}
              {row.next && <div><span className={css.muted}>{t('activityNext')}</span> {row.next}</div>}
              {direction && renderDirection(direction, row.criterion)}
              {linked.length > 0 && <details>
                <summary>{t('delegationTitle')} · {linked.length}</summary>
                <DelegationList items={linked} view={props.view} openChild={props.openChild} t={t} />
              </details>}
            </li>
          })}
        </ol>
      </details>}
      {milestones.length > 0 && <details open>
        <summary>{t('checks')} · {milestones.length}</summary>
        {milestones.map(check => <p key={check.id}><span>{t(check.status)}</span> {check.title}
          {check.rationale && <> · {check.rationale}</>}</p>)}
      </details>}
      {task.environmentIds.map((id, index) => {
        const env = placement?.environments.find(item => item.id === id)
        const platform = env?.platform
        return <p key={id}><span>{t(index ? 'additionalEnvironment' : 'runOn')}</span> {env?.label ?? id}
          {platform && <> · {platform === 'win32' ? t('toolWindows') : platform === 'linux' ? t('toolLinux')
            : platform === 'darwin' ? t('toolMacOS') : platform}</>}
          {env ? <> · {t(environmentRuntimeLabelKey(env.runtime, env.management))}</>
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
    {!outcome && !directions.length && !requirements.length && !milestones.length && !hasJudgments && connected &&
      <p className={css.emptyActivity}>{t('activityNoConclusion')}</p>}
    {directions.filter(direction => !embedded.has(direction.id)).map(direction => renderDirection(direction))}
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
      <strong>{item.verified ? item.tools.join(', ') : shellLabel(item, t)} · {t(item.outputIssue === 'request-error'
        ? 'activityRequestError' : item.status === 'cancelled' ? 'activityCancelled' : item.status === 'unknown' ? 'activityUnknown' : item.status)}</strong>
      {!item.verified && item.tools.some(name => name !== 'script') &&
        <p className={css.muted}>{t('activityMentions')} · {item.tools.join(', ')}</p>}
      {item.requestEnvironmentId && <p>{t('activityRequestEnvironment')} · <code>{item.requestEnvironmentId}</code></p>}
      {item.finishedAt !== undefined && item.finishedAt >= item.startedAt &&
        <p className={css.muted}>{t('activityElapsed')} · {item.finishedAt - item.startedAt} {t('activityMillis')}</p>}
      {item.incomplete && item.outputIssue !== 'request-error' &&
        <p>{t(item.outputIssue === 'truncated' ? 'activityTruncated' : 'activityIncomplete')}</p>}
      {item.hasStderr && item.status === 'completed' && <p>{t('activityStderr')}</p>}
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
