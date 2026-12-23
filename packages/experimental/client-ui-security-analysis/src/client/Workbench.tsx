import { TaskReportStatus } from './TaskReportStatus.tsx'
/** Security project workbench presented inside the existing conversation shell. @module */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ModuleSelection, SecurityCommand, TaskContext, WorkbenchView, WorkbenchConfiguration } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { NS, SecurityKey } from './locales.ts'
import css from './Workbench.module.css'
import { ToolPreferences, type ToolPreferenceActions } from './ToolPreferences.tsx'
import { AnalysisStart, type AnalysisStartProps } from './AnalysisStart.tsx'
import { WorkspaceResources } from './WorkspaceResources.tsx'
import { MaterialPanel, type MaterialSelection } from './MaterialPanel.tsx'
import { ProjectManagement, projectLabel, type ProjectAction, type ProjectUpdate } from './ProjectManagement.tsx'
import { ProjectModules, ProjectUnseal } from './ModuleSelection.tsx'
import { ProjectTaskContext } from './ProjectTaskContext.tsx'
import { KnowledgePanel } from './KnowledgePanel.tsx'
import { ActivityPanel, type ActivityActions } from './ActivityPanel.tsx'
import { PlanReview } from './PlanReview.tsx'
import { TechnicalDetails } from './TechnicalDetails.tsx'
import { isLegacyMiningProject, legacyMiningSuccessor } from './legacy-mining.ts'
import type { LegacyMiningSuccessor } from './mining-slots.ts'

/** Service actions injected by the Cordis browser plugin. */
export interface WorkbenchActions extends ActivityActions, ToolPreferenceActions {
  sendAnalysis(this: void, sessionId: SessionId, objective: string): Promise<void>
  /** Open the native composer with an objective draft, preserving any existing draft and attachments. */
  openAnalysisChat(this: void, sessionId: SessionId, objective: string): Promise<void>
  /** Re-pull authoritative records after a new connection generation. */
  subscribeReset(this: void, listener: () => void): () => void
  manageProject(this: void, projectId: string, input: string): Promise<void>
  importMaterials(this: void, sessionId: SessionId, input: string): Promise<WorkbenchView>
  load(this: void, sessionId: SessionId): Promise<WorkbenchView>
  refine(this: void, sessionId: SessionId): Promise<WorkbenchView>
  command(this: void, sessionId: SessionId, command: string): Promise<WorkbenchView>
  configuration(this: void, sessionId: SessionId): Promise<WorkbenchConfiguration>
  configureWorkspace(this: void, sessionId: SessionId, input: string): Promise<WorkbenchConfiguration>
  environment(sessionId: SessionId, id: string, action: 'inspect' | 'start' | 'stop'): Promise<string>
  execute(this: void, sessionId: SessionId, planId: string, operationId: string, revision: number): Promise<WorkbenchView>
  artifact(this: void, sessionId: SessionId, sha256: string): Promise<string>
  report(projectId: string, reportId: string,
    format: 'markdown' | 'json' | 'findingsMarkdown' | 'recommendationsMarkdown'): Promise<string>
}
/** Project settings for a retained workbench Session. */
export type WorkbenchProps = Pick<PropsRuntime<'security.workbench.session'>, 'sessionId' | 'useSession'> &
  PropsLocale<typeof NS> &
  WorkbenchActions & {
    snapshot?: WorkbenchView
    initialTab: 'overview' | 'planApprovals' | 'checks' | 'environments'
    focusCheckId?: string | undefined
    /** Open the mining creation page; supplied where the host owns task navigation. */
    beginMining?: ((successor?: LegacyMiningSuccessor) => void) | undefined
  }
const settingsTabKeys = ['environments', 'checks', 'planApprovals', 'reviews', 'knowledge'] as const
type Tab = typeof settingsTabKeys[number] | 'overview' | 'findings' | 'reports'

type PlanRowProps = Omit<ComponentProps<typeof PlanReview>, 'approve' | 'revoke' | 'preview' | 'execute'> & {
  decide(this: void, kind: 'approve' | 'revoke', planId: string): void
  previewScript(this: void, sha256: string | undefined): void
  executePlan(this: void, planId: string): void
}

function PlanRow({ decide, previewScript, executePlan, ...props }: PlanRowProps) {
  const { id, operation } = props.plan
  const hash = operation.script?.sha256
  const approve = useCallback(() => { decide('approve', id) }, [decide, id])
  const revoke = useCallback(() => { decide('revoke', id) }, [decide, id])
  const preview = useCallback(() => { previewScript(hash) }, [previewScript, hash])
  const execute = useCallback(() => { executePlan(id) }, [executePlan, id])
  return <PlanReview {...props} approve={approve} revoke={revoke} preview={preview} execute={execute} />
}

const ids = (text: string): string[] =>
  text
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)

/** Render project facts and explicit operator actions; provider output remains escaped text. */
export function Workbench(props: WorkbenchProps) {
  const { sessionId, t } = props
  const running = props.useSession(snapshot => snapshot.running)
  const [open, setOpen] = useState(true)
  const [tab, setTab] = useState<Tab>(props.initialTab)
  const [view, setView] = useState<WorkbenchView>({ revision: 0, records: [] })
  const [configuration, setConfiguration] = useState<WorkbenchConfiguration>()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [detail, setDetail] = useState('')
  const [detailFormat, setDetailFormat] = useState<'raw' | 'markdown'>('raw')
  const [busy, setBusy] = useState(0)
  const generation = useRef(0)
  const activeSession = useRef(sessionId)
  const priorActivity = useRef({ sessionId, running, open })
  const refreshPending = useRef(false)
  const checkElements = useRef(new Map<string, HTMLElement>())
  const focusedCheck = useRef<string | undefined>(undefined)
  activeSession.current = sessionId
  useEffect(() => {
    generation.current++
    setOpen(true)
    setView({ revision: 0, records: [] })
    setConfiguration(undefined)
    setDraft({})
    setError('')
    setDetail('')
  }, [sessionId])
  useEffect(() => {
    const snapshot = props.snapshot
    if (snapshot) setView(previous => snapshot.revision >= previous.revision ? snapshot : previous)
  }, [sessionId, props.snapshot])
  useEffect(() => {
    setTab(props.initialTab)
  }, [sessionId, props.initialTab])
  useEffect(() => {
    const target = `${sessionId}:${props.focusCheckId ?? ''}`
    if (tab !== 'checks' || !props.focusCheckId || focusedCheck.current === target) return
    const element = checkElements.current.get(props.focusCheckId)
    if (!element) return
    const frame = requestAnimationFrame(() => {
      element.scrollIntoView({ block: 'nearest' }); element.focus()
      if (document.activeElement === element) focusedCheck.current = target
    })
    return () => { cancelAnimationFrame(frame) }
  }, [sessionId, tab, props.focusCheckId, view.revision, configuration, open])
  const perform = useCallback(async (action: () => Promise<void>) => {
    setBusy(count => count + 1)
    setError('')
    try {
      await action()
    } catch (error) {
      if (activeSession.current === sessionId) setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(count => count - 1)
    }
  }, [sessionId])
  const updateView = useCallback((next: WorkbenchView) => {
    setView(previous => next.revision >= previous.revision ? next : previous)
  }, [])
  const load = useCallback(async () => {
    const current = ++generation.current
    const [next, config] = await Promise.all([props.load(sessionId), props.configuration(sessionId)])
    if (generation.current === current && activeSession.current === sessionId) {
      updateView(next)
      setConfiguration(config)
    }
  }, [sessionId, props.load, props.configuration, updateView])
  useEffect(() => { void perform(load) }, [sessionId])
  useEffect(() => {
    const previous = priorActivity.current
    priorActivity.current = { sessionId, running, open }
    if (previous.sessionId !== sessionId || !open) refreshPending.current = false
    else if (previous.open && previous.running && !running) refreshPending.current = true
    if (refreshPending.current && busy === 0) {
      refreshPending.current = false
      void perform(load)
    }
  }, [sessionId, running, open, busy])
  useEffect(() => props.subscribeReset(() => {
    generation.current++
    setView({ revision: 0, records: [] })
    setConfiguration(undefined)
    setDetail('')
    if (open) void perform(load)
  }), [props.subscribeReset, sessionId, open])
  const command = useCallback(async (action: SecurityCommand['action']) => {
    const current = ++generation.current
    const next = await props.command(
      sessionId,
      JSON.stringify({ operationId: randomUUID(), expectedRevision: view.revision, action }),
    )
    if (activeSession.current === sessionId && generation.current === current) {
      setView(next)
      if (action.kind === 'create' || action.kind === 'select' || action.kind === 'leave') {
        setTab('overview')
        setDraft({})
        setDetail('')
      }
    }
  }, [sessionId, props.command, view.revision])
  const preview = useCallback(async (request: Promise<string>, format: 'raw' | 'markdown' = 'raw') => {
    const detail = await request
    if (activeSession.current === sessionId) { setDetail(detail); setDetailFormat(format) }
  }, [sessionId])
  const field = (key: SecurityKey, multiline = false) => (
    <label className={css.field}>
      {t(key)}
      {multiline ? (
        <textarea
          value={draft[key] ?? ''}
          onChange={(event) => {
            setDraft(old => ({ ...old, [key]: event.target.value }))
          }}
        />
      ) : (
        <input
          value={draft[key] ?? ''}
          onChange={(event) => {
            setDraft(old => ({ ...old, [key]: event.target.value }))
          }}
        />
      )}
    </label>
  )
  const select = (key: SecurityKey, options: { id: string; label: string }[]) => (
    <label className={css.field}>
      {t(key)}
      <select
        aria-label={t(key)}
        value={draft[key] ?? ''}
        onChange={(event) => {
          setDraft(old => ({ ...old, [key]: event.target.value }))
        }}
      >
        <option value="">{t('notSelected')}</option>
        {options.map(item => (
          <option key={item.id} value={item.id} title={item.label}>
            {projectLabel(item.label, item.id)}
          </option>
        ))}
      </select>
    </label>
  )
  const workspace = configuration?.workspace
  const maxAttempts = workspace?.maxAttempts
  const saveWorkspace = useCallback<ComponentProps<typeof WorkspaceResources>['save']>(input => perform(async () => {
    const current = ++generation.current
    const configured = await props.configureWorkspace(sessionId, JSON.stringify(input))
    if (activeSession.current === sessionId && generation.current === current) setConfiguration(configured)
  }), [perform, props.configureWorkspace, sessionId])
  const workspaceControls = workspace && <WorkspaceResources
    key={`${workspace.cwd}:${workspace.revision}`} workspace={workspace} environments={configuration.environments}
    modules={configuration.modules}
    taskContextMaxBytes={configuration.taskContextMaxBytes}
    disabled={busy > 0} t={t} save={saveWorkspace} />
  const assets = view.records.filter(item => item.kind === 'asset')
  const checks = view.records.filter(item => item.kind === 'check')
  const project = view.records.find(item => item.kind === 'engagement')
  const legacyMining = project?.kind === 'engagement' && isLegacyMiningProject(project.value)
  const findings = view.records.filter(item => item.kind === 'finding')
  const evidence = view.records.filter(item => item.kind === 'evidence')
  const blockedChecks = checks.filter(item => item.value.status === 'blocked' || item.value.status === 'interrupted')
  const childReports = view.records.filter(item => item.kind === 'binding' && item.value.report)
  const pendingPlans = view.records.filter(item => item.kind === 'plan' && item.value.status === 'pending')
  const projectId = project?.value.id
  const updateProject = useCallback(async (action: ProjectUpdate, clearDraft = false) => {
    if (projectId === undefined) return false
    await props.manageProject(projectId, JSON.stringify({ operationId: randomUUID(), expectedRevision: view.revision, action }))
    if (activeSession.current !== sessionId) return false
    if (clearDraft) setDraft({})
    await load()
    return true
  }, [projectId, props.manageProject, view.revision, sessionId, load])
  const saveUnsealed = useCallback(async (unsealed: boolean) => {
    await updateProject({ kind: 'unseal', unsealed })
  }, [updateProject])
  const saveModules = useCallback(async (selection: ModuleSelection) => {
    await updateProject({ kind: 'modules', selection })
  }, [updateProject])
  const manage = useCallback(async (action: ProjectAction, clearDraft = true) => {
    let saved = false
    await perform(async () => { saved = await updateProject(action, clearDraft) })
    return saved
  }, [perform, updateProject])
  const saveTaskContext = useCallback((taskContext: TaskContext | null) =>
    manage({ kind: 'task-context', taskContext }, false), [manage])
  const saveDefaults = useCallback(async (taskContext: TaskContext | null) => {
    if (workspace?.maxAttempts === undefined) return false
    let saved = false
    await perform(async () => {
      const next = await props.configureWorkspace(sessionId, JSON.stringify({
        expectedRevision: workspace.revision, environmentIds: workspace.environmentIds,
        maxAttempts: workspace.maxAttempts, taskContext }))
      if (activeSession.current === sessionId) { setConfiguration(next); saved = true }
    })
    return saved
  }, [workspace, perform, props.configureWorkspace, sessionId])

  const submitMaterials = useCallback(async (material: MaterialSelection, title: string) => {
    setBusy(count => count + 1)
    const current = ++generation.current
    try {
      const next = await props.importMaterials(sessionId, JSON.stringify({
        operationId: randomUUID(), expectedRevision: view.revision,
        material, title, objective: t('materialObjective') }))
      if (activeSession.current === sessionId && generation.current === current) { setView(next); await load() }
    } finally { setBusy(count => count - 1) }
  }, [props.importMaterials, sessionId, view.revision, t, load])
  const prepareAnalysis = useCallback<AnalysisStartProps['prepare']>(async (input) => {
    if (maxAttempts === undefined) throw new Error(t(workspace ? 'missingAttemptLimit' : 'missingAnalysisWorkspace'))
    await props.importMaterials(sessionId, JSON.stringify({
      operationId: input.operationId, expectedRevision: view.revision,
      material: input.material, target: input.target ? { ...input.target,
        environmentId: input.environmentId, label: input.title } : undefined,
      title: input.title, objective: input.objective,
      taskContext: input.taskContext, moduleSelection: input.moduleSelection,
      resources: { environmentIds: input.environmentIds, maxAttempts },
    }))
  }, [maxAttempts, workspace, t, props.importMaterials, sessionId, view.revision])
  const sendAnalysis = useCallback(async (objective: string) => {
    if (activeSession.current !== sessionId) throw new Error(t('analysisSessionChanged'))
    await props.sendAnalysis(sessionId, objective)
  }, [sessionId, t, props.sendAnalysis])
  const continueInChat = useCallback((objective: string) => {
    if (activeSession.current !== sessionId) throw new Error(t('analysisSessionChanged'))
    return props.openAnalysisChat(sessionId, objective)
  }, [sessionId, t, props.openAnalysisChat])
  const analysisStarted = useCallback(() => {
    if (activeSession.current === sessionId) setOpen(false)
  }, [sessionId])
  const retryReport = useCallback(() => { void perform(() => command({ kind: 'report' })) }, [perform, command])

  const decidePlan = useCallback((kind: 'approve' | 'revoke', planId: string) => {
    void perform(() => command({ kind, planId }))
  }, [perform, command])
  const previewScript = useCallback((sha256: string | undefined) => {
    void perform(async () => {
      if (sha256 !== undefined) await preview(props.artifact(sessionId, sha256))
    })
  }, [perform, preview, props.artifact, sessionId])
  const executePlan = useCallback((planId: string) => {
    void perform(async () => {
      const operationId = randomUUID()
      let next: WorkbenchView
      try { next = await props.execute(sessionId, planId, operationId, view.revision) }
      catch (error) {
        const refreshed = await props.load(sessionId)
        if (activeSession.current === sessionId) setView(refreshed)
        const execution = refreshed.records.find(record => record.kind === 'execution' && record.value.id === operationId)
        if (execution?.kind === 'execution' && ['failed', 'interrupted'].includes(execution.value.status))
          throw new Error(t('planExecutionFailed'), { cause: error })
        throw error
      }
      if (activeSession.current === sessionId) setView(next)
    })
  }, [perform, props.execute, props.load, sessionId, view.revision, t])
  const saveKnowledge = useCallback(async (action: SecurityCommand['action']) => {
    let saved = false
    await perform(async () => { await command(action); saved = true })
    return saved
  }, [perform, command])
  const refineKnowledge = useCallback(() => perform(async () => {
    const current = ++generation.current
    const next = await props.refine(sessionId)
    if (generation.current === current && activeSession.current === sessionId) {
      setView(next)
    }
  }), [perform, props.refine, sessionId])

  return (
    <>
      {open && !configuration && (error ? <p role="alert">{error}
        <button disabled={busy > 0} onClick={() => void perform(load)}>{t('refresh')}</button>
      </p> : <progress aria-label={t('dashboardLoading')} />)}
      {open && configuration && legacyMining ? <section className={css.panel} role="region" aria-label={t('legacyMiningReadOnly')}>
        <header className={css.header}><strong>{t('legacyMiningReadOnly')} · {project.value.title}</strong>
          <button disabled={busy > 0} onClick={() => void perform(load)}>{t('refresh')}</button></header>
        <div className={css.body}><p role="status">{t('legacyMiningReadOnlyHint')}</p>
          <p>{project.value.objective}</p>
          {props.beginMining && <button onClick={() => { props.beginMining?.(legacyMiningSuccessor(project.value)) }}>
            {t('newMiningTask')}</button>}
          {view.records.filter(item => item.kind === 'report').map(item => <article key={item.value.id} className={css.card}>
            <strong>{t('revision')} {item.value.revision}</strong>
            <button onClick={() => void perform(() => preview(
              props.report(item.value.engagementId, item.value.id, 'markdown'), 'markdown'))}>{t('markdownReport')}</button>
            <button onClick={() => void perform(() => preview(
              props.report(item.value.engagementId, item.value.id, 'json')))}>{t('jsonReport')}</button>
          </article>)}
          {detail && (detailFormat === 'markdown'
            ? <div className={css.report}><MarkdownText text={detail} labels={{ code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') }, footnotes: t('markdownFootnotes') }} /></div>
            : <pre className={css.detail}>{detail}</pre>)}
        </div>
      </section> : open && configuration && (
        <section className={`${css.panel} ${project?.kind === 'engagement' && project.value.unsealed ? css.unsealed : ''}`} role="region"
          aria-label={t('advancedDetails')}>
          <header className={css.header}>
            <strong title={project?.kind === 'engagement' ? project.value.title : undefined}>
              {t('title')}
              {project?.kind === 'engagement' ? ' · ' + project.value.title : ''}
            </strong>
            {project?.kind === 'engagement' && project.value.unsealed
              && <span className={css.unsealedChip} role="status"><span className={css.unsealedDot} aria-hidden="true" />{t('unsealBanner')}</span>}
            {project?.kind === 'engagement' && <ProjectUnseal key={`unseal:${project.value.id}`}
              t={t} value={project.value.unsealed} disabled={busy > 0 || !!project.value.archived}
              save={saveUnsealed} />}
            {tab !== 'overview' && <button onClick={() => { setTab('overview'); setDetail('') }}>{t('dashboardOverview')}</button>}
            <button disabled={busy > 0} onClick={() => void perform(load)}>{t('refresh')}</button>
            {project?.kind === 'engagement' && (
              <button disabled={busy > 0} onClick={() => void perform(() => command({ kind: 'leave' }))}>{t('leaveProject')}</button>
            )}
            {project?.kind === 'engagement' && (
              <button
                className={css.stop}
                onClick={() => void perform(() => command({ kind: project.value.stopped ? 'resume' : 'stop' }))}
              >
                {t(project.value.stopped ? 'resume' : 'stop')}
              </button>
            )}
          </header>
          <div className={css.workspace}>
            <nav className={css.tabs} aria-label={t('title')}>
              <div className={css.primaryTabs}>
                {settingsTabKeys.map(item => (
                  <button
                    key={item}
                    aria-pressed={tab === item}
                    onClick={() => {
                      setTab(item)
                      setDetail('')
                    }}
                  >
                    {t(item)}
                  </button>
                ))}
              </div>
            </nav>
            <div className={css.main}>
              {error && (
                <p role="alert" className={css.error}>
                  {error}
                </p>
              )}
              {busy > 0 && <p role="status">{t('loading')}</p>}
              <div className={css.body}>
                {project?.kind === 'engagement' && <ProjectModules key={`modules:${project.value.id}:${JSON.stringify(project.value.moduleSelection)}`}
                  t={t} value={project.value.moduleSelection} modules={configuration.modules}
                  disabled={busy > 0 || !!project.value.archived}
                  save={saveModules} />}
                {project?.kind === 'engagement' && <ProjectTaskContext
                  key={`context:${project.value.id}:${JSON.stringify(project.value.taskContext)}`} t={t}
                  value={project.value.taskContext} maxBytes={configuration.taskContextMaxBytes}
                  workspace={configuration.workspace ?? undefined}
                  saveDefaults={workspace?.maxAttempts === undefined ? undefined : saveDefaults}
                  disabled={busy > 0 || !!project.value.archived} save={saveTaskContext} />}
                {tab !== 'planApprovals' && <ToolPreferences key={sessionId} {...props} />}
                {project && tab === 'overview' && <MaterialPanel key={sessionId + project.value.id} t={t}
                  disabled={busy > 0 || project.value.stopped}
                  limits={configuration.materialLimits}
                  submit={submitMaterials} />}
                {tab === 'overview' && assets.length > 0 && <section className={css.card}><h3>{t('addedMaterials')}</h3>
                  <ul>{assets.map(item => <li key={item.value.id}>{item.value.label}</li>)}</ul>
                </section>}
                {tab === 'overview' && project?.kind === 'engagement' && <ProjectManagement key={project.value.id + project.value.title} t={t}
                  title={project.value.title} disabled={busy > 0} manage={manage} />}
                {tab === 'overview' && (
                  <>
                    {project?.kind === 'engagement' && <ActivityPanel key={project.value.id} {...props} project={project.value.id} view={view}
                      changed={updateView} />}
                    {project?.kind === 'engagement' ? (
                      <>
                        <section className={css.taskSummary}>
                          <span className={css.eyebrow}>{t('objective')}</span>
                          <h2 className={css.objectiveSummary}>{project.value.objective}</h2>
                          <details className={css.objectiveDetails}>
                            <summary>{t('fullObjective')}</summary>
                            <p>{project.value.objective}</p>
                          </details>
                          <p>{t('taskSummaryHint')}</p>
                          <div className={css.taskActions}>
                            <button className={css.primaryAction} disabled={busy > 0} onClick={() => void perform(async () => {
                              await command({ kind: 'report' })
                              if (activeSession.current === sessionId) setTab('reports')
                            })}>{t('generateReport')}</button>
                            {props.beginMining && <button disabled={busy > 0} onClick={() => { props.beginMining?.() }}>{t('newMiningTask')}</button>}
                            <button onClick={() => { setOpen(false) }}>{t('backToConversation')}</button>
                          </div>
                        </section>
                        {pendingPlans.length > 0 && <section className={css.blockedCard} role="status">
                          <div className={css.sectionHeading}><h3>{t('pendingPlanHint')} ({pendingPlans.length})</h3>
                            <button disabled={busy > 0} onClick={() => { setTab('planApprovals'); setDetail('') }}>{t('planApprovals')}</button></div>
                        </section>}
                        <div className={css.metrics}>
                          <article><span>{t('confirmedFindings')}</span><strong>{findings.filter(item => item.value.status === 'confirmed').length}</strong></article>
                          <article><span>{t('pendingFindings')}</span><strong>{findings.filter(item => ['suspected', 'inconclusive'].includes(item.value.status)).length}</strong></article>
                          <article><span>{t('savedEvidence')}</span><strong>{evidence.length}</strong></article>
                          <article><span>{t('blockedChecks')}</span><strong>{blockedChecks.length}</strong></article>
                        </div>
                        <section className={css.resultSection}>
                          <div className={css.sectionHeading}><h3>{t('findingSummary')}</h3>
                            <button onClick={() => { setTab('findings') }}>{t('viewFindings')}</button></div>
                          {findings.length === 0 ? <p className={css.summaryHint}>{t('noFindingsYet')}</p>
                            : findings.slice(0, 3).map(item => (
                              <article className={css.card} key={item.value.id}>
                                <div className={css.sectionHeading}>
                                  <strong>{item.value.title}</strong><span>{t(item.value.status)}</span>
                                </div>
                                <p className={css.findingSummary}>{item.value.explanation}</p>
                              </article>
                            ))}
                        </section>
                        {blockedChecks.length > 0 && <section className={css.resultSection}>
                          <div className={css.sectionHeading}><h3>{t('validationLimits')}</h3></div>
                          {blockedChecks.map(item => <article className={css.blockedCard} key={item.value.id}>
                            <strong>{item.value.title}</strong><span>{t(item.value.status)}</span>
                            <p>{item.value.rationale || item.value.criterion}</p>
                          </article>)}
                        </section>}
                        {childReports.length > 0 && <details className={css.secondaryDetails}>
                          <summary>{t('analysisDetails')}</summary>
                          {childReports.map(item => item.kind === 'binding' && item.value.report && (
                            <article className={css.card} key={item.value.sessionId}>
                              <strong>{t('childSummary')} · {item.value.role}</strong><small>{item.value.sessionId}</small>
                              <p>{item.value.report.summary}</p><p>{item.value.report.uncertainty}</p>
                              <p>{item.value.report.evidenceIds.join(', ')}</p>
                            </article>
                          ))}
                        </details>}
                      </>
                    ) : (
                      <>
                        {maxAttempts === undefined && <p role="alert" className={css.error}>{t(workspace ? 'missingAttemptLimit' : 'missingAnalysisWorkspace')}</p>}
                        <AnalysisStart key={sessionId} t={t} disabled={busy > 0 || running || maxAttempts === undefined}
                          workspaceEnvironmentIds={workspace?.environmentIds}
                          defaultTaskContext={workspace?.taskContext} taskContextMaxBytes={configuration.taskContextMaxBytes}
                          limits={configuration.materialLimits} environments={configuration.environments} modules={configuration.modules}
                          prepare={prepareAnalysis} send={sendAnalysis} continueInChat={continueInChat} started={analysisStarted} />
                        <details className={css.secondaryDetails}>
                          <summary>{t('miningTaskTitle')}</summary>
                          <p>{t('miningInPlaceHint')}</p>
                          {props.beginMining && <button disabled={busy > 0} onClick={() => { props.beginMining?.() }}>{t('newMiningTask')}</button>}
                        </details>
                        <button onClick={() => { setOpen(false) }}>{t('backToConversation')}</button>
                      </>
                    )}
                    <details className={css.secondaryDetails} open={maxAttempts === undefined}>
                      <summary>{t('manualSetup')}</summary>
                      <p>{t('leftProjectHint')}</p>
                      {workspace && <details open={maxAttempts === undefined}><summary>{t('editWorkspaceResources')}</summary>
                        {workspace.configured && workspace.environmentIds.length === 0 && <p>{t('workspaceIntakeDisabled')}</p>}
                        {workspaceControls}</details>}
                      <div className={css.form}>
                        {select('project', configuration.projects.map(item => ({ id: item.id, label: item.title })))}
                        <button disabled={busy > 0 || !draft.project}
                          onClick={() => void perform(() => command({ kind: 'select', engagementId: draft.project ?? '' }))}>
                          {t('selectProject')}
                        </button>
                      </div>
                      {project?.kind === 'engagement' ? (
                        <button disabled={busy > 0} onClick={() => void perform(() => command({ kind: 'leave' }))}>{t('newProject')}</button>
                      ) : (
                        <div className={css.form}>
                          {field('name')}
                          {field('objective', true)}
                          {select('environment', configuration.environments.map(item => ({ id: item.id, label: item.label })))}
                          <button
                            disabled={busy > 0 || maxAttempts === undefined
                              || !draft.name?.trim() || !draft.objective?.trim() || !draft.environment}
                            onClick={() => void perform(async () => {
                              if (maxAttempts === undefined) throw new Error(t(workspace ? 'missingAttemptLimit' : 'missingAnalysisWorkspace'))
                              await command({
                                kind: 'create', title: draft.name ?? '', objective: draft.objective ?? '',
                                environmentIds: [draft.environment ?? ''], maxAttempts,
                              })
                            })}>{t('create')}</button>
                        </div>
                      )}
                    </details>
                  </>
                )}
                {tab === 'reviews' && view.records.filter(item => item.kind === 'review').map(item => (
                  <article key={item.value.id} className={css.card}>
                    <strong>{t(item.value.verdict)}</strong>
                    <p>{item.value.explanation}</p><p>{item.value.uncertainty}</p>
                    <p>{findings.find(finding => finding.value.id === item.value.findingId)?.value.title ?? t('unavailableReference')}</p>
                    <p>{t('supportingEvidence')}: {item.value.supportingEvidenceIds.map(id => evidence.find(entry => entry.value.id === id)?.value.title ?? t('unavailableReference')).join(', ')}</p>
                    <p>{t('opposingEvidence')}: {item.value.opposingEvidenceIds.map(id => evidence.find(entry => entry.value.id === id)?.value.title ?? t('unavailableReference')).join(', ')}</p>
                    <TechnicalDetails t={t} value={item.value} />
                    <button disabled={busy > 0} onClick={() => void perform(() => command({ kind: 'conclude', reviewId: item.value.id }))}>{t('applyReview')}</button>
                  </article>
                ))}
                {tab === 'reports' && <>
                  <TaskReportStatus completion={project?.value.completion} t={t} disabled={busy > 0 || !project || project.value.stopped}
                    retry={retryReport} />
                  {(!project?.value.completion || project.value.completion.status === 'completed') &&
                    <button disabled={busy > 0 || !project || project.value.stopped} onClick={retryReport}>{t('generateReport')}</button>}
                  {view.records.filter(item => item.kind === 'report').map(item => <article key={item.value.id} className={css.card}>
                    <strong>{t('revision')} {item.value.revision}</strong>
                    <button onClick={() => void perform(() => preview(props.report(item.value.engagementId, item.value.id, 'markdown'), 'markdown'))}>{t('markdownReport')}</button>
                    {item.value.findingsMarkdown && <button onClick={() => void perform(() => preview(props.report(item.value.engagementId, item.value.id, 'findingsMarkdown'), 'markdown'))}>{t('findingsReport')}</button>}
                    {item.value.recommendationsMarkdown && <button onClick={() => void perform(() => preview(props.report(item.value.engagementId, item.value.id, 'recommendationsMarkdown'), 'markdown'))}>{t('recommendationsReport')}</button>}
                    <button onClick={() => void perform(() => preview(props.report(item.value.engagementId, item.value.id, 'json')))}>{t('jsonReport')}</button>
                  </article>)}
                </>}
                {tab === 'checks' && (
                  <>
                    {props.focusCheckId && view.revision > 0 && !checks.some(item => item.value.id === props.focusCheckId)
                      && <p role="status">{t('coverageCheckUnavailable')}</p>}
                    <div className={css.form}>
                      {select(
                        'asset',
                        assets.map(item => ({ id: item.value.id, label: item.value.label })),
                      )}
                      {field('name')}
                      {field('criterion', true)}
                      {select(
                        'phase',
                        ['recon', 'surface', 'assessment', 'validation'].map(id => ({ id, label: t(id as SecurityKey) })),
                      )}
                      {field('dependencies')}
                      <button
                        disabled={busy > 0}
                        onClick={() =>
                          void perform(() =>
                            command({
                              kind: 'check',
                              check: {
                                assetId: draft.asset ?? '',
                                title: draft.name ?? '',
                                phase: (draft.phase ?? 'recon') as 'recon',
                                criterion: draft.criterion ?? '',
                                dependencies: ids(draft.dependencies ?? ''),
                                evidenceIds: [],
                              },
                            }),
                          )
                        }
                      >
                        {t('addCheck')}
                      </button>
                    </div>
                    {checks.map(item => (
                      <article className={css.card} key={item.value.id} tabIndex={-1}
                        ref={(element) => {
                          if (element) checkElements.current.set(item.value.id, element)
                          else checkElements.current.delete(item.value.id)
                        }}>
                        <strong>{item.value.title}</strong>
                        <p>
                          {t(item.value.phase)} · {t(item.value.status)}
                        </p>
                        <p>{item.value.criterion}</p>
                        <p>{item.value.rationale}</p>
                        <TechnicalDetails t={t} value={item.value} />
                        {field('rationale', true)}
                        {field('evidenceIds')}
                        <button
                          disabled={busy > 0}
                          onClick={() =>
                            void perform(() =>
                              command({
                                kind: 'finish',
                                checkId: item.value.id,
                                evidenceIds: ids(draft.evidenceIds ?? ''),
                                rationale: draft.rationale ?? '',
                              }),
                            )
                          }
                        >
                          {t('complete')}
                        </button>
                        {item.value.status === 'completed' && (
                          <button disabled={busy > 0} onClick={() => void perform(() => command({ kind: 'reopen', checkId: item.value.id, rationale: draft.rationale ?? '' }))}>{t('reopen')}</button>
                        )}
                        {['blocked', 'interrupted'].includes(item.value.status) && (
                          <button
                            disabled={busy > 0}
                            onClick={() =>
                              void perform(() =>
                                command({ kind: 'reconcile', checkId: item.value.id, rationale: draft.rationale ?? '' }),
                              )
                            }
                          >
                            {t('reconcile')}
                          </button>
                        )}
                      </article>
                    ))}
                  </>
                )}
                {(tab === 'findings' || tab === 'planApprovals') && (
                  <>
                    {tab === 'planApprovals' && !view.records.some(item => item.kind === 'plan') && <p role="status">{t('noPlansHint')}</p>}
                    {tab === 'findings' && <details className={css.form}>
                      <summary>{t('recordFinding')}</summary>
                      {select(
                        'asset',
                        assets.map(item => ({ id: item.value.id, label: item.value.label })),
                      )}
                      {field('name')}
                      {field('explanation', true)}
                      {field('conditions', true)}
                      {field('review', true)}
                      {field('evidenceIds')}
                      {select(
                        'status',
                        ['suspected', 'inconclusive'].map(id => ({
                          id,
                          label: t(id as SecurityKey),
                        })),
                      )}
                      <button
                        disabled={busy > 0}
                        onClick={() =>
                          void perform(() =>
                            command({
                              kind: 'finding',
                              finding: {
                                assetId: draft.asset ?? '',
                                title: draft.name ?? '',
                                explanation: draft.explanation ?? '',
                                conditions: draft.conditions ?? '',
                                review: draft.review ?? '',
                                status: (draft.status ?? 'suspected') as 'suspected',
                                evidenceIds: ids(draft.evidenceIds ?? ''),
                              },
                            }),
                          )
                        }
                      >
                        {t('recordFinding')}
                      </button>
                    </details>}
                    {tab === 'findings' && <details className={css.form}>
                      <summary>{t('prepare')}</summary>
                      {select(
                        'check',
                        checks.map(item => ({ id: item.value.id, label: item.value.title })),
                      )}
                      {select(
                        'environment',
                        configuration.environments.map(item => ({ id: item.id, label: item.label })),
                      )}
                      {select(
                        'provider',
                        configuration.providers.map(item => ({ id: item.id, label: item.id === 'native' ? t('planNativeRuntime') : item.id === 'offline' ? t('planOfflineRuntime') : item.id })),
                      )}
                      {select(
                        'operation',
                        (configuration.providers.find(item => item.id === draft.provider)?.operations ?? []).map(
                          id => ({ id, label: id }),
                        ),
                      )}
                      {field('parameters', true)}
                      {field('script', true)}
                      {field('hypothesis', true)}
                      {field('expected', true)}
                      {field('impact', true)}
                      {field('cleanup', true)}
                      {field('duration')}
                      <button
                        disabled={busy > 0}
                        onClick={() =>
                          void perform(async () => {
                            const check = checks.find(item => item.value.id === draft.check)
                            if (!check) throw new Error(t('notSelected'))
                            await command({
                              kind: 'plan',
                              checkId: check.value.id,
                              operation: {
                                provider: draft.provider ?? '',
                                operation: draft.operation ?? '',
                                environmentId: draft.environment ?? '',
                                assetId: check.value.assetId,
                                parameters: JSON.parse(draft.parameters || '{}') as Record<string, string>,
                                impact: 'observe',
                              },
                              ...(draft.script ? { script: draft.script } : {}),
                              hypothesis: draft.hypothesis ?? '',
                              expectedObservation: draft.expected ?? '',
                              impact: draft.impact ?? '',
                              cleanup: draft.cleanup ?? '',
                              durationMs: Number(draft.duration),
                            })
                          })
                        }
                      >
                        {t('prepare')}
                      </button>
                    </details>}
                    {view.records
                      .filter(item => item.kind === 'finding' || item.kind === 'plan')
                      .filter(item => tab !== 'planApprovals' || item.kind === 'plan')
                      .map(item => (
                        item.kind === 'finding' ? <article key={item.value.id} className={css.card}>
                          <strong>{item.value.title}</strong>
                          <p>{t(item.value.status)}</p>
                          <p>{item.value.explanation}</p>
                          <p>{item.value.conditions}</p>
                          <p>{item.value.review}</p>
                        </article> : <PlanRow key={item.value.id} t={t} plan={item.value} view={view}
                          environment={configuration.environments.find(env => env.id === item.value.operation.environmentId)?.label
                            ?? item.value.operation.environmentId}
                          busy={busy > 0} disabled={Boolean(project?.value.stopped || project?.value.archived)}
                          decide={decidePlan} previewScript={previewScript} executePlan={executePlan} />
                      ))}
                  </>
                )}
                {tab === 'environments' &&
              configuration.environments.map(item => (
                <article key={item.id} className={css.card}>
                  <strong>{item.label}</strong>
                  <p>{item.kind}</p>
                  <p>{item.tools.join(', ')}</p>
                  {(['inspect', 'start', 'stop'] as const).map(action => (
                    <button
                      key={action}
                      disabled={busy > 0}
                      onClick={() =>
                        void perform(async () => {
                          await preview(props.environment(sessionId, item.id, action))
                        })
                      }
                    >
                      {t(action === 'stop' ? 'shutdown' : action)}
                    </button>
                  ))}
                </article>
              ))}
                {tab === 'knowledge' && project?.kind === 'engagement' && <KnowledgePanel
                  key={project.value.id} t={t} view={view} busy={busy > 0} intervalMs={configuration.knowledgeIntervalMs}
                  command={saveKnowledge} refine={refineKnowledge}
                />}
                {tab === 'knowledge' && !project && <p className={css.emptyState}>{t('notSelected')}</p>}
                {detail && (detailFormat === 'markdown' ? <div className={css.report}><MarkdownText text={detail} labels={{ code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') }, footnotes: t('markdownFootnotes') }} /></div> : <pre className={css.detail}>{detail}</pre>)}
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  )
}
