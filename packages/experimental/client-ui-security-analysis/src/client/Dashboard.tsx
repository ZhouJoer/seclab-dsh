/** Task-centered security analysis workspace with read-only historical browsing. @module */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { InjectFace, PropsRenderFactories, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DeviceDirectory, ModuleSelection, TaskContext, WorkbenchView, WorkbenchConfiguration } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { CaptureControls } from './CaptureControls.tsx'
import { IconRefreshOutlineRegular, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ProjectManagement, type ProjectAction, type ProjectUpdate } from './ProjectManagement.tsx'
import type { ToolPreferenceActions } from './ToolPreferences.tsx'
import { RestartTask } from './RestartTask.tsx'
import { ProjectModules, ProjectUnseal } from './ModuleSelection.tsx'
import { ProjectTaskContext } from './ProjectTaskContext.tsx'
import { Improvements, type ImprovementActions } from './Improvements.tsx'
import { ProjectDeletion } from './ProjectDeletion.tsx'
import type { ProjectActions } from './project-actions.tsx'
import { ProjectLaboratories } from './ProjectLaboratories.tsx'
import { Toolbox } from './Toolbox.tsx'
import { ActivityTimeline, type ActivityActions } from './ActivityPanel.tsx'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'
import { useProjectActivity } from './useProjectActivity.ts'
import { InvestigationGraph } from './InvestigationGraph.tsx'
import { MaterialBrowser } from './MaterialBrowser.tsx'
import { EvidencePreview } from './EvidencePreview.tsx'
import { CoveragePanel } from './CoveragePanel.tsx'
import { ReportExportButton } from './ReportExportButton.tsx'
import { TaskReportStatus } from './TaskReportStatus.tsx'
import { HttpWorkbench, type HttpActions } from './HttpWorkbench.tsx'
import { HttpHistory } from './HttpHistory.tsx'
import type { DirectoryHooks } from './directory.ts'
import type { DashboardSessionInput } from './DashboardSession.tsx'
import type { ComponentProps, ReactNode } from 'react'
import { isLegacyMiningProject, legacyMiningSuccessor } from './legacy-mining.ts'
import type { LegacyMiningSuccessor, SecurityMiningOverviewSlotOwner } from './mining-slots.ts'

type Project = Extract<WorkbenchView['records'][number], { kind: 'engagement' }>['value']
type Tab = 'graphTitle' | 'overview' | 'activityEntry' | 'assets' | 'findings' | 'evidence' | 'reports' | 'laboratories' | 'improvements' | 'httpTitle'
type Section = 'tasks' | 'removed' | 'toolbox' | 'improvements'
/** Native Session ownership and project-scoped reads injected by the plugin. */
export interface DashboardActions extends ProjectActions, ActivityActions, ImprovementActions, HttpActions, ToolPreferenceActions {
  beginAnalysis(): void
  beginMining(this: void, successor?: LegacyMiningSuccessor): void
  openMiningProject(this: void, sessionId: SessionId): void
  openChat(this: void, id: SessionId): void
  selectDestination(this: void, projectId: string): void
  generateReport(this: void, sessionId: SessionId, revision: number): Promise<WorkbenchView>
  /** Omission displays the task overview; supplying a destination opens that exact task. */
  destination?: { projectId: string; sessionId?: SessionId; fromList?: true } | undefined
  refreshDirectory(this: void): void
  observe(this: void, id: SessionId, input: string): Promise<WorkbenchView>
  projectArtifact(projectId: string, hash: string): Promise<string>
  findSession(this: void, projectId: string): Promise<SessionId | undefined>
  createSession(this: void, workspaceId: WorkspaceId): Promise<SessionId>
  retainSession(this: void, id: SessionId): SessionReference
  associateSession(this: void, id: SessionId, projectId: string): Promise<void>
  stopProject(id: SessionId): Promise<void>
  resumeProject(this: void, id: SessionId): Promise<void>
  createWorkspace(path: string): Promise<WorkspaceId>
  configureWorkspace(this: void, sessionId: SessionId, input: string): Promise<WorkbenchConfiguration>
  restartTask(this: void, sessionId: SessionId, paths: Record<string, string | null>):
  Promise<{ sessionId: SessionId; projectId: string; objective: string }>
  openRestartDraft(this: void, sessionId: SessionId, objective: string): Promise<void>
}
type Props = InjectFace<{ hooks: DirectoryHooks }> & PropsRenderFactories & DashboardActions & PropsLocale<typeof NS>
  & Pick<PropsRuntime<'main'>, 'useWorkspaces' | 'useResource'>
  & Pick<PropsRenderSlots<'security.workbench.session' | 'security.workbench.mining.overview' | 'security.workbench.legacy-mining.actions'>,
    'SessionProvider' | 'renderSlot'>
  & { renderSettings(input: DashboardSessionInput): ReactNode
    /** A callback closes the detail. Null marks a lost chat origin, omission means no chat origin. */
    returnToChat?: (() => void) | null | undefined
    /** Standalone workbench section selected by native navigation. */
    initialSection?: Section
    /** Environment selected by the workflow that opened the Toolbox. */
    toolboxEnvironmentId?: string
    /** Narrow Toolbox inventory to the workflow that opened it. */
    toolboxFocus?: 'mining'
    /** The native conversation beside this sidebar; omitted by the standalone workbench. */
    sidebarSessionId?: SessionId }

function TaskDeletion({ project, index, removeFromList, ...props }: PropsLocale<typeof NS> & {
  project: Project
  index: number
  disabled: boolean
  removeFromList(this: void, project: Project, index: number): Promise<boolean>
}) {
  const remove = useCallback(() => removeFromList(project, index), [removeFromList, project, index])
  return <ProjectDeletion {...props} title={project.title} permanent={!!project.archived} remove={remove} />
}

type CaptureProps = ComponentProps<typeof CaptureControls>
type AnalyzeAsset = (assetId: string, ...args: Parameters<CaptureProps['analyze']>) => Promise<void>

function AssetCapture({ assetId, analyzeAsset, ...props }: Omit<CaptureProps, 'analyze'> & {
  assetId: string
  analyzeAsset: AnalyzeAsset
}) {
  const analyze = useCallback<CaptureProps['analyze']>((...args) => analyzeAsset(assetId, ...args), [assetId, analyzeAsset])
  return <CaptureControls {...props} analyze={analyze} />
}

function restoreListPosition(column: HTMLElement, top: number, target: HTMLElement) {
  column.scrollTop = top
  target.focus({ preventScroll: true })
  const bounds = column.getBoundingClientRect()
  const rect = target.getBoundingClientRect()
  if (rect.top < bounds.top || rect.bottom > bounds.bottom) target.scrollIntoView({ block: 'nearest' })
}

/** Render project facts and explicit analysis actions.
 * @param props - project reads, retained Session lifecycle and framework slots.
 * @returns responsive security dashboard. */
export function Dashboard(props: Props) {
  const { t } = props
  const workspaces = props.useWorkspaces(state => state.items)
  const { projects: directory, failed: directoryError, received } = props.useDirectory(value => value)
  const projects = directory.map(item => item.project)
  const states = { running: 'taskRunning', stopping: 'taskStopping', stopped: 'taskStopped', interrupted: 'taskInterrupted', approval: 'taskApproval', blocked: 'taskBlocked', idle: 'taskIdle', removed: 'taskRemoved' } as const
  const [selected, setSelected] = useState('')
  const [section, setSection] = useState<Section>(props.initialSection ?? 'tasks')
  const [tab, setTab] = useState<Tab>('overview')
  const [graphOpened, setGraphOpened] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [evidenceQuery, setEvidenceQuery] = useState('')
  const [evidenceId, setEvidenceId] = useState('')
  const [view, setView] = useState<WorkbenchView>({ revision: 0, records: [] })
  const [captureEnvironments, setCaptureEnvironments] = useState<DeviceDirectory['environments']>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [contextSettings, setContextSettings] = useState<{ session: SessionId; config: WorkbenchConfiguration }>()
  const contextWorkspace = contextSettings?.config.workspace
  const [stopping, setStopping] = useState(false)
  const [loading, setLoading] = useState(false)
  const [workspace, setWorkspace] = useState<WorkspaceId>()
  const [path, setPath] = useState('')
  const [sessionId, setSessionId] = useState<SessionId>()
  const [reference, setReference] = useState<SessionReference>()
  const [restartOpen, setRestartOpen] = useState(false)
  const restartTrigger = useRef<HTMLButtonElement>(null)
  const [advanced, setAdvanced] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [focusCheckId, setFocusCheckId] = useState<string>()
  const [assistantWidth, setAssistantWidth] = useState(40)
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLElement>(null)
  const drag = useRef<{ x: number; width: number; available: number } | undefined>(undefined)
  const [missingSession, setMissingSession] = useState(false)
  const [artifact, setArtifact] = useState<{ text: string; size: number; truncated: boolean; binary?: boolean }>()
  const [reportId, setReportId] = useState('')
  const [format, setFormat] = useState<'markdown' | 'json' | 'findingsMarkdown'>('markdown')
  const [report, setReport] = useState('')
  const [recommendations, setRecommendations] = useState('')
  const [readEpoch, setReadEpoch] = useState(0)
  const [reading, setReading] = useState(false)
  const [removing, setRemoving] = useState<{ row: Project; index: number; exiting: boolean }>()
  const deleting = removing?.exiting ? removing.row.id : undefined
  const [deletedProject, setDeletedProject] = useState<Project>()
  const [purgedTitle, setPurgedTitle] = useState('')
  const listHeading = useRef<HTMLHeadingElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const sourceRow = useRef<HTMLButtonElement>(null)
  const overviewOrigin = useRef<{ button: HTMLElement | null; top: number } | undefined>(undefined)
  const [listPosition, setListPosition] = useState<{ id: string; top: number }>()
  const purgeRequests = useRef(new Map<string, string>())
  const generation = useRef(0)
  const readGeneration = useRef(0)
  const refreshGeneration = useRef(0)
  const selectedWorkspace = workspace ?? workspaces[0]?.workspaceId
  const project = view.records.find(item => item.kind === 'engagement')?.value
  const legacyMining = project !== undefined && isLegacyMiningProject(project)
  const besideAssociatedChat = props.sidebarSessionId !== undefined && directory.some(item =>
    item.project.id === selected && item.sessions.some(binding => binding.sessionId === props.sidebarSessionId))
  const updateView = useCallback((next: WorkbenchView) => {
    setView(previous => next.revision >= previous.revision ? next : previous)
  }, [])
  const activity = useProjectActivity({ ...props, project: selected, changed: updateView })
  const findings = view.records.filter(item => item.kind === 'finding')
  const evidence = view.records.filter(item => item.kind === 'evidence')
  const workspaceTarget = view.records.find(item => item.kind === 'asset' && 'kind' in item.value && item.value.kind === 'workspace')
  const assets = view.records.filter(item => item.kind === 'asset').filter((item) => {
    const source = project?.workspaceMaterials
    return workspaceTarget !== undefined || !source || !('kind' in item.value) || item.value.kind !== 'source'
      || item.value.inputSource?.kind !== 'path' || item.value.inputSource.path !== source.root || item.value.id === source.assetId
  })
  const materialAssets = assets.filter(item => !('kind' in item.value) || item.value.kind !== 'workspace')
  const workspaceRoot = workspaceTarget?.kind === 'asset' && 'root' in workspaceTarget.value
    ? workspaceTarget.value.root : project?.workspaceMaterials?.root
  const reports = view.records.filter(item => item.kind === 'report')
  const blocked = view.records.filter(item => item.kind === 'check').filter(item => ['blocked', 'interrupted'].includes(item.value.status))
  const pendingPlans = view.records.filter(item => item.kind === 'plan' && item.value.status === 'pending')
  const chosenEvidence = evidence.find(item => item.value.id === evidenceId)?.value
  const selectedReport = reportId || reports.at(-1)?.value.id || ''
  const recommendationsAvailable = Boolean(reports.find(item => item.value.id === selectedReport)?.value.recommendationsMarkdown)
  const perform = useCallback(async (action: () => Promise<void>) => {
    const current = generation.current
    setBusy(true); setError('')
    try { await action(); return current === generation.current } catch (error) {
      if (current === generation.current) {
        setError(error instanceof Error ? error.message : String(error)); setLoading(false)
      }
      return false
    }
    finally { if (current === generation.current) setBusy(false) }
  }, [])
  const refresh = useCallback(async () => {
    const current = generation.current
    const request = ++refreshGeneration.current
    if (!selected) return
    const next = await props.project(selected)
    if (current === generation.current && request === refreshGeneration.current) {
      updateView(next)
      setLoading(false); setReadEpoch(value => value + 1)
    }
  }, [selected, props.project, updateView])
  useEffect(() => {
    if (selected) { setLoading(true); void perform(refresh) }
    return () => { generation.current++; readGeneration.current++ }
  }, [selected])
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { setAdvanced(false) } }
    if (advanced) window.addEventListener('keydown', close)
    return () => { window.removeEventListener('keydown', close) }
  }, [advanced])
  useEffect(() => props.subscribeReset(() => { readGeneration.current++; void perform(refresh) }), [selected, props.subscribeReset])
  useEffect(() => {
    if (tab !== 'assets') return
    let active = true
    setCaptureEnvironments([])
    void props.deviceDirectory().then((value) => { if (active) setCaptureEnvironments(value.environments) })
      .catch((error: unknown) => { if (active) setError(String(error)) })
    return () => { active = false }
  }, [tab, selected, props.deviceDirectory])
  useEffect(() => {
    if (!sessionId) { setReference(undefined); return }
    let current = true
    const next = props.retainSession(sessionId)
    setReference(next)
    void next.ready.catch((error: unknown) => { if (current) setError(String(error)) })
    return () => { current = false; next.release() }
  }, [sessionId])
  useEffect(() => {
    const current = ++readGeneration.current
    setArtifact(undefined); setReport(''); setRecommendations(''); setReading(false)
    if (!selected || !((tab === 'evidence' && chosenEvidence && !chosenEvidence.http) || (tab === 'reports' && selectedReport))) return
    setReading(true)
    const pending = tab === 'evidence' && chosenEvidence
      ? props.projectArtifact(selected, chosenEvidence.artifact.sha256).then((value) => {
        if (current === readGeneration.current) setArtifact(JSON.parse(value) as NonNullable<typeof artifact>)
      })
      : Promise.all([
        props.report(selected, selectedReport, format).then((value) => { if (current === readGeneration.current) setReport(value) }),
        recommendationsAvailable
          ? props.report(selected, selectedReport, 'recommendationsMarkdown')
            .then((value) => { if (current === readGeneration.current) setRecommendations(value) })
          : Promise.resolve(),
      ])
    void pending.catch((error: unknown) => { if (current === readGeneration.current) setError(String(error)) })
      .finally(() => { if (current === readGeneration.current) setReading(false) })
    return () => { readGeneration.current++ }
  }, [selected, tab, evidenceId, selectedReport, format, recommendationsAvailable, view.revision, readEpoch])
  const navigate = useCallback((id = '') => {
    generation.current++; readGeneration.current++
    setSelected(id); setView({ revision: 0, records: [] }); setTab('overview'); setGraphOpened(false)
    setSessionId(undefined); setReference(undefined); setAdvanced(false)
    setMissingSession(false); setFocusCheckId(undefined)
    setContextSettings(undefined)
    setRestartOpen(false)
    setEvidenceId(''); setEvidenceQuery(''); setReportId(''); setError(''); setBusy(false); setStopping(false)
    setRemoving(undefined)
  }, [])
  useLayoutEffect(() => {
    const target = props.destination?.projectId ?? ''
    if (target !== selected) navigate(target)
    if (props.destination?.sessionId) setSessionId(props.destination.sessionId)
  }, [props.destination])
  const openOverviewDetail = useCallback((id: SessionId) => {
    const column = main.current
    const focused = column?.ownerDocument.activeElement
    overviewOrigin.current = {
      button: focused instanceof HTMLElement && column?.contains(focused) ? focused : null,
      top: column?.scrollTop ?? 0,
    }
    props.openMiningProject(id)
  }, [props.openMiningProject])
  // React restores layout effects when the separate detail yields the screen to the list.
  useLayoutEffect(() => {
    const origin = overviewOrigin.current
    const column = main.current
    if (!origin || !column) return
    overviewOrigin.current = undefined
    const target = origin.button && column.contains(origin.button) && !origin.button.matches(':disabled')
      ? origin.button : listHeading.current
    if (target) restoreListPosition(column, origin.top, target)
  }, [])
  useLayoutEffect(() => {
    const column = main.current
    if (!column) return
    if (selected && back.current) {
      column.scrollTop = 0
      back.current.focus({ preventScroll: true })
      if (listPosition && selected !== listPosition.id) setListPosition(undefined)
      return
    }
    if (!listPosition) return
    if (!selected && listHeading.current) {
      const row = sourceRow.current
      const target = row && !row.disabled ? row : listHeading.current
      restoreListPosition(column, listPosition.top, target)
    }
    setListPosition(undefined)
  }, [selected, listPosition])
  const manageDeletion = useCallback(async (item: Project, revision?: number) => {
    let request = item.archived ? purgeRequests.current.get(item.id) : undefined
    if (!request) {
      const expectedRevision = revision ?? (await props.project(item.id)).revision
      request = JSON.stringify({ operationId: randomUUID(), expectedRevision,
        action: item.archived ? { kind: 'purge' } : { kind: 'archive' } })
      if (item.archived) purgeRequests.current.set(item.id, request)
    }
    try {
      await props.manageProject(item.id, request)
      purgeRequests.current.delete(item.id)
    } catch (error) {
      if (error instanceof Error && error.message.includes('Security state changed')) purgeRequests.current.delete(item.id)
      throw error
    }
  }, [props.project, props.manageProject])
  const removeFromList = useCallback((item: Project, index: number) => {
    const current = generation.current
    setRemoving({ row: item, index, exiting: false })
    return perform(async () => {
      await manageDeletion(item)
      if (current !== generation.current) return
      setRemoving({ row: item, index, exiting: true })
    }).then((success) => {
      if (!success && current === generation.current && !purgeRequests.current.has(item.id)) setRemoving(undefined)
      return success
    })
  }, [perform, manageDeletion])
  const finishRemoval = (item: Project) => {
    setRemoving(undefined); setDeletedProject(item.archived ? undefined : item)
    setPurgedTitle(item.archived ? item.title : ''); listHeading.current?.focus()
  }
  const restoreProject = (item: Project) => perform(async () => {
    const current = generation.current
    const snapshot = await props.project(item.id)
    if (current !== generation.current) return
    await props.manageProject(item.id, JSON.stringify({ operationId: randomUUID(),
      expectedRevision: snapshot.revision, action: { kind: 'restore' } }))
    if (current !== generation.current) return
    setDeletedProject(undefined)
    props.notifyImprovement(t('restoreProjectDone')); listHeading.current?.focus()
  })
  const connect = useCallback(async (create: boolean, resume = false, showAdvanced = false, showReviews = false,
    checkId?: string, showAssistant = true) => {
    const current = generation.current
    let id = sessionId ?? await props.findSession(selected)
    if (current !== generation.current) return
    if (!id && !create) { setMissingSession(true); return }
    if (!id) {
      if (!selectedWorkspace) { setMissingSession(true); return }
      id = await props.createSession(selectedWorkspace)
      if (current !== generation.current) return
      await props.associateSession(id, selected)
    }
    if (resume) await props.resumeProject(id)
    if (current !== generation.current) return
    setSessionId(id); setAdvanced(showAdvanced); setReviewOpen(showReviews)
    if (!showAdvanced && showAssistant && !resume) props.openChat(id)
    setFocusCheckId(checkId); setMissingSession(false)
    await refresh()
  }, [sessionId, selected, selectedWorkspace, props.findSession, props.createSession, props.associateSession,
    props.resumeProject, props.openChat, refresh])
  const openPlans = useCallback(() => { void perform(() => connect(false, false, true, true)) }, [perform, connect])
  const openCheck = useCallback((id: string) => {
    void perform(() => connect(false, false, true, false, id))
  }, [perform, connect])
  const connectHttp = useCallback(() => {
    void perform(() => connect(false, false, false, false, undefined, false))
  }, [perform, connect])
  const openEvidence = useCallback((id: string) => { setEvidenceId(id); setTab('evidence') }, [])
  const openFinding = useCallback(() => { setTab('findings') }, [])
  const closeRestart = useCallback(() => { setRestartOpen(false); restartTrigger.current?.focus() }, [])
  const restart = useCallback<ComponentProps<typeof RestartTask>['restart']>(async (paths) => {
    if (!sessionId) return
    const current = generation.current
    setBusy(true)
    try {
      const next = await props.restartTask(sessionId, paths)
      if (current !== generation.current) return
      navigate(next.projectId); setSessionId(next.sessionId)
      await props.openRestartDraft(next.sessionId, next.objective)
      props.notifyImprovement(t('restartTaskReady'))
    } finally { if (current === generation.current) setBusy(false) }
  }, [sessionId, props.restartTask, navigate, props.openRestartDraft, props.notifyImprovement, t])

  const updateProject = useCallback(async (action: ProjectUpdate) => {
    const current = generation.current
    await props.manageProject(selected, JSON.stringify({ operationId: randomUUID(), expectedRevision: view.revision, action }))
    if (current === generation.current) await refresh()
  }, [props.manageProject, selected, view.revision, refresh])
  const saveUnsealed = useCallback((unsealed: boolean) => updateProject({ kind: 'unseal', unsealed }), [updateProject])
  const saveModules = useCallback((selection: ModuleSelection) => updateProject({ kind: 'modules', selection }), [updateProject])
  const saveTaskContext = useCallback((taskContext: TaskContext | null) =>
    perform(() => updateProject({ kind: 'task-context', taskContext })), [perform, updateProject])
  const prepareTaskContext = useCallback(() => {
    if (busy) return
    void perform(async () => {
      const current = generation.current
      const id = sessionId ?? await props.findSession(selected)
      if (current !== generation.current) return
      if (!id) { setMissingSession(true); return }
      const retained = props.retainSession(id)
      try {
        await retained.ready
        const config = await props.configuration(id)
        if (current === generation.current) setContextSettings({ session: id, config })
      } finally { retained.release() }
    })
  }, [busy, perform, sessionId, props.findSession, selected, props.retainSession, props.configuration])
  const saveDefaults = useMemo(() => {
    if (!contextSettings || contextWorkspace?.maxAttempts === undefined) return undefined
    return (taskContext: TaskContext | null) => perform(async () => {
      const current = generation.current
      const settings = contextWorkspace
      const retained = props.retainSession(contextSettings.session)
      try {
        await retained.ready
        const config = await props.configureWorkspace(contextSettings.session, JSON.stringify({
          expectedRevision: settings.revision, environmentIds: settings.environmentIds,
          maxAttempts: settings.maxAttempts, taskContext }))
        if (current === generation.current) setContextSettings({ session: contextSettings.session, config })
      } finally { retained.release() }
    })
  }, [contextSettings, contextWorkspace, perform, props.retainSession, props.configureWorkspace])
  const manage = useCallback((action: ProjectAction) => perform(async () => {
    if (!project) return
    const current = generation.current
    if (action.kind === 'purge') await manageDeletion(project, view.revision)
    else await props.manageProject(selected,
      JSON.stringify({ operationId: randomUUID(), expectedRevision: view.revision, action }))
    if (current !== generation.current) return
    if (action.kind === 'archive' || action.kind === 'purge') {
      setDeletedProject(action.kind === 'archive' ? project : undefined); setPurgedTitle(action.kind === 'purge' ? project.title : '')
      props.selectDestination(''); navigate()
    }
    else await refresh()
  }), [perform, project, manageDeletion, view.revision, props.manageProject, selected, props.selectDestination, navigate, refresh])

  const retryReport = useCallback(() => {
    if (sessionId) void perform(async () => {
      const current = generation.current
      const next = await props.generateReport(sessionId, view.revision)
      if (current === generation.current) { setView(next); setTab('reports') }
    })
  }, [sessionId, perform, props.generateReport, view.revision])
  const runLaboratory = useCallback(async (action: string, id: string) => {
    await perform(async () => {
      const current = generation.current
      const next = await props.laboratory(selected, action, id)
      if (current === generation.current) setView(next)
    })
  }, [perform, props.laboratory, selected])
  const projectEnvironments = useMemo(() => captureEnvironments.filter(environment =>
    project?.environmentIds.includes(environment.id)), [captureEnvironments, project?.environmentIds])
  const analyzeAsset = useCallback<AnalyzeAsset>(async (assetId, operation, protocol, environmentId) => {
    await perform(async () => {
      const current = generation.current
      const id = sessionId ?? await props.findSession(selected)
      if (current !== generation.current) return
      if (!id) { setMissingSession(true); return }
      const next = await props.observe(id, JSON.stringify({ provider: 'packet-capture', operation,
        assetId, environmentId, parameters: { protocol }, impact: 'observe' }))
      if (current === generation.current) { updateView(next); openEvidence('') }
    })
  }, [perform, sessionId, props.findSession, selected, props.observe, updateView, openEvidence])

  const rows = projects.filter(item => Boolean(item.archived) === (section === 'removed'))
  const filtered = query.trim() !== '' || status !== 'all'
  const visible = rows
    .filter(item => (item.title + ' ' + item.objective).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .filter(item => status === 'all' || directory.find(entry => entry.project.id === item.id)?.state === status)
  if (removing && Boolean(removing.row.archived) === (section === 'removed') && !visible.some(row => row.id === removing.row.id))
    visible.splice(removing.index, 0, removing.row)
  const workspacePicker = <div className={css.workspacePicker}>
    <label>{t('dashboardWorkspace')}<select value={selectedWorkspace ?? ''} disabled={busy || !!sessionId} onChange={(event) => { setWorkspace(event.target.value as WorkspaceId) }}>
      <option value="">{t('notSelected')}</option>{workspaces.map(item => <option key={item.workspaceId} value={item.workspaceId}>{item.title} · {item.path}</option>)}
    </select></label>
    {!workspaces.length && <><p>{t('dashboardNoWorkspace')}</p><label>{t('dashboardWorkspacePath')}<input value={path} onChange={(event) => { setPath(event.target.value) }} /></label>
      <button disabled={busy || !path.trim()} onClick={() => void perform(async () => { setWorkspace(await props.createWorkspace(path.trim())) })}>{t('dashboardAddWorkspace')}</button></>}
  </div>
  const toolbox = <Toolbox {...props}
    {...props.toolboxEnvironmentId ? { initialEnvironmentId: props.toolboxEnvironmentId } : {}}
    {...props.toolboxFocus ? { initialDomain: props.toolboxFocus } : {}} />
  const inChat = props.sidebarSessionId !== undefined
  if (inChat && (!besideAssociatedChat || selected !== props.destination?.projectId
    || (project !== undefined && project.id !== selected))) return null
  return <section ref={root} className={`${css.root} ${project?.unsealed ? css.unsealed : ''}`} aria-label={t('title')}>
    <div ref={main} className={css.main}>
      <header className={css.topbar}><h1>{t('dashboardTitle')}</h1>
        <div className={css.actions}><button disabled={busy} onClick={() => { props.refreshDirectory(); void perform(refresh) }}>{t('refresh')}</button>
          {!inChat && <><button className={css.primary} onClick={() => { props.beginAnalysis() }}>{t('newAnalysis')}</button>
            <button onClick={() => { props.beginMining() }}>{t('newMiningTask')}</button></>}
          {project && !legacyMining && <ProjectUnseal key={`unseal:${project.id}`} t={t} value={project.unsealed}
            disabled={busy || !!project.archived} save={saveUnsealed} />}
        </div>
      </header>
      {!selected && <nav className={css.navigation} aria-label={t('dashboardNavigation')}>{(['tasks', 'removed', 'toolbox', 'improvements'] as const).map(key => <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => { navigate(); setSection(key) }}>{t(key === 'tasks' ? 'dashboardTasks' : key === 'removed' ? 'removedProjects' : key === 'improvements' ? 'evoTitle' : 'toolbox')}</button>)}</nav>}
      {selected && project?.unsealed && <div className={css.unsealedBanner} role="status">
        <span className={css.unsealedDot} aria-hidden="true" />{t('unsealBanner')}</div>}
      {directoryError && <div role="status" className={css.directoryError}>
        <span>{t(selected || section === 'toolbox' || section === 'improvements'
          ? 'taskDirectoryUnavailable' : received ? 'dashboardListStale' : 'dashboardListFailed')}</span>
        <button onClick={props.refreshDirectory}>{t('dashboardRetry')}</button>
      </div>}
      {error && <div className={css.error} role="alert">{error}<button disabled={busy} onClick={() => void perform(refresh)}>{t('dashboardRetry')}</button></div>}
      {deletedProject && <div className={css.deletionNotice} role="status"><span>{t('deleteProjectDone')} · {deletedProject.title}</span>
        <button disabled={busy} onClick={() => void restoreProject(deletedProject)}>{t('deleteProjectUndo')}</button><button onClick={() => { setDeletedProject(undefined) }}>{t('close')}</button></div>}
      {purgedTitle && <div className={css.deletionNotice} role="status"><span>{t('purgeProjectDone')} · {purgedTitle}</span><button onClick={() => { setPurgedTitle('') }}>{t('close')}</button></div>}
      {section === 'improvements' ? <Improvements {...props} tasks={projects} /> : section === 'toolbox' ? toolbox : !selected ? <>
        {section === 'tasks' && props.renderSlot('security.workbench.mining.overview', {
          openProject: openOverviewDetail,
          openChat: props.openChat,
        } satisfies SecurityMiningOverviewSlotOwner, { fallback: null })}
        {received && <div className={css.stats}>{([['dashboardTotal', projects.length], ['dashboardStopped', projects.filter(item => !item.archived && item.stopped).length], ['dashboardRemoved', projects.filter(item => item.archived).length]] as const).map(([label, count]) => <article key={label}><span>{t(label)}</span><strong>{count}</strong></article>)}</div>}
        <section className={css.panel}>
          <div className={css.listHeader}>
            <h2 ref={listHeading} tabIndex={-1}>{t(section === 'removed' ? 'removedProjects' : 'dashboardList')}
              {received && <> <span>{visible.length}</span></>}
            </h2>
            <div className={css.filters}>
              <input ref={searchInput} aria-label={t('dashboardSearch')} placeholder={t('dashboardSearch')}
                value={query} onChange={(event) => { setQuery(event.target.value) }} />
              <select aria-label={t('dashboardStatus')} value={status} onChange={(event) => { setStatus(event.target.value) }}>
                <option value="all">{t('dashboardAll')}</option>
                {Object.entries(states).map(([state, key]) => <option key={state} value={state}>{t(key)}</option>)}
              </select>
            </div>
          </div>
          {!received && !directoryError && <p className={css.empty} role="status">{t('dashboardLoading')}</p>}
          {received && !directoryError && !visible.length && <div className={css.empty}>
            <p role="status">{t(filtered && rows.length ? 'dashboardNoResults' : 'dashboardEmpty')}</p>
            {filtered && <button type="button" onClick={() => {
              setQuery('')
              setStatus('all')
              searchInput.current?.focus()
            }}>{t('dashboardClearFilters')}</button>}
          </div>}
          {received && visible.length > 0 &&
            <div className={css.taskList}>{visible.map((item, index) => <article className={css.taskExit}
              data-deleting={deleting === item.id} key={item.id}
              onAnimationEnd={(event) => { if (event.target === event.currentTarget && deleting === item.id) finishRemoval(item) }}>
              <div className={css.taskClip}><div className={css.taskCard} data-archived={!!item.archived}>
                <button ref={listPosition?.id === item.id ? sourceRow : undefined} className={css.taskRow}
                  disabled={deleting === item.id} onClick={() => {
                    setListPosition({ id: item.id, top: main.current?.scrollTop ?? 0 })
                    navigate(item.id)
                    props.selectDestination(item.id)
                  }}><span className={css.taskIcon} aria-hidden="true">◇</span><span className={css.taskText}><strong>{item.title}</strong><span>{item.objective}</span></span><span className={item.stopped ? css.stopped : css.badge}>{directoryError ? t('dashboardStale') : t(states[directory.find(entry => entry.project.id === item.id)?.state ?? (item.stopped ? 'stopped' : 'idle')])}{!directoryError && !!directory.find(entry => entry.project.id === item.id)?.pendingPlanIds.length && <> · {t('taskApproval')}</>}</span><span aria-hidden="true">→</span></button>
                {item.archived && !isLegacyMiningProject(item)
                  && <button disabled={busy || !!deleting} onClick={() => void restoreProject(item)}>{t('restoreProject')}</button>}
                {!isLegacyMiningProject(item)
                  && <TaskDeletion t={t} project={item} index={index} disabled={busy || !!deleting} removeFromList={removeFromList} />}
              </div></div>
            </article>)}</div>}
        </section>
      </> : <>
        {!inChat && <button ref={back} className={css.back} onClick={props.returnToChat ?? (() => { props.selectDestination(''); navigate() })}>
          {t(props.returnToChat ? 'backToConversation' : listPosition || props.destination?.fromList ? 'dashboardBack' : 'viewTaskList')}
        </button>}
        {!inChat && props.returnToChat === null && <p role="status">{t('returnChatUnavailable')}</p>}
        {loading && <p role="status">{t('dashboardLoading')}</p>}
        {project && <>
          <header className={css.detailHeader}><div><span className={project.stopped ? css.stopped : css.badge}>{legacyMining ? t('legacyMiningReadOnly') : t(states[directory.find(entry => entry.project.id === project.id)?.state ?? (project.stopped ? 'stopped' : 'idle')])}</span><h2 title={project.title}>{project.title}</h2>{!!project.objective && project.objective !== project.title && <p title={project.objective}>{project.objective}</p>}</div></header>
          {legacyMining && <div className={css.notice} role="status"><strong>{t('legacyMiningReadOnly')}</strong>
            <p>{t('legacyMiningReadOnlyHint')}</p>
            {props.renderSlot('security.workbench.legacy-mining.actions', {
              successor: legacyMiningSuccessor(project),
              beginSuccessor: () => { props.beginMining(legacyMiningSuccessor(project)) },
            }, { fallback: <button onClick={() => { props.beginMining(legacyMiningSuccessor(project)) }}>{t('newMiningTask')}</button> })}
          </div>}
          {!legacyMining && <><div className={css.intervention}>
            {!project.archived && <>{project.objective && <button disabled={stopping || project.stopped} onClick={() => {
              const current = generation.current
              setStopping(true)
              void (async () => {
                try { const id = sessionId ?? await props.findSession(selected); if (current !== generation.current) return
                  if (id) { await props.stopProject(id); if (current === generation.current) await refresh() } else setMissingSession(true)
                } catch (error) { if (current === generation.current) setError(String(error)) }
                finally { if (current === generation.current) setStopping(false) }
              })()
            }}>{t(stopping ? 'activityStopping' : 'stop')}</button>}{!besideAssociatedChat && <button className={css.primary} disabled={busy} onClick={() =>{  void perform(() => connect(false)) }}>{t('openAssociatedChat')}</button>}</>}
            {!project.archived && project.objective && <><button ref={restartTrigger} className={css.restartAction}
              disabled={busy || stopping}
              aria-expanded={restartOpen} aria-controls={restartOpen ? 'security-restart-confirmation' : undefined}
              onClick={() => { if (restartOpen) setRestartOpen(false); else void perform(async () => {
                const id = sessionId ?? await props.findSession(project.id)
                if (!id) throw new Error(t('dashboardMissingSession'))
                setSessionId(id); setRestartOpen(true)
              }) }}><IconRefreshOutlineRegular size={16} />{t('restartTask')}</button>
            <button disabled={busy} onClick={openPlans}>{t('planApprovals')}</button></>}
          </div>
          {!project.archived && restartOpen && sessionId && <RestartTask key={project.id} t={t} view={view}
            disabled={busy || stopping} sessionId={sessionId}
            toolPreferences={props.toolPreferences} toolPreferenceOptions={props.toolPreferenceOptions}
            close={closeRestart} restart={restart} />}
          <details onToggle={(event) => { if (event.currentTarget.open && !contextSettings) prepareTaskContext() }}>
            <summary>{t('analysisSettings')}</summary>
            <button disabled={busy || !!project.archived} onClick={() => void perform(() => connect(false, false, true))}>{t('environments')}</button>
            <ProjectModules key={`modules:${project.id}:${JSON.stringify(project.moduleSelection)}`} t={t}
              value={project.moduleSelection} modules={contextSettings?.config.modules ?? []}
              disabled={busy || !!project.archived} save={saveModules} />
            <ProjectTaskContext key={`context:${project.id}:${JSON.stringify(project.taskContext)}`} t={t}
              value={project.taskContext} maxBytes={contextSettings?.config.taskContextMaxBytes}
              workspace={contextSettings?.config.workspace ?? undefined} disabled={busy || !!project.archived} loading={busy}
              prepare={prepareTaskContext} saveDefaults={saveDefaults} save={saveTaskContext} />
          </details></>}
          {!legacyMining && !project.archived && pendingPlans.length > 0 && <div className={css.notice}>
            <p role="status">{t('pendingPlanHint')} ({pendingPlans.length})</p>
            <button disabled={busy} onClick={openPlans}>{t('planApprovals')}</button>
          </div>}
          {!legacyMining && project.stopped && !project.archived && <div className={css.notice}><p>{t('dashboardStoppedHint')}</p><button disabled={busy} onClick={() => void perform(() => connect(true, true))}>{t('resume')}</button></div>}
          {!legacyMining && missingSession && <div className={css.notice}><p>{t('dashboardMissingSession')}</p>{workspacePicker}<button className={css.primary} disabled={busy || !selectedWorkspace} onClick={() => void perform(() => connect(true, project.stopped))}>{t('dashboardContinue')}</button></div>}
          <TaskReportStatus completion={project.completion} t={t}
            disabled={legacyMining || busy || !sessionId || project.stopped || !!project.archived}
            retry={retryReport} />
          <nav className={css.detailTabs} aria-label={t('dashboardDetailNavigation')}>{(['overview', 'assets', 'findings', 'evidence', 'reports'] as const).map(key => <button key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setEvidenceId('') }}>{t(key === 'overview' ? 'dashboardOverview' : key === 'assets' ? 'dashboardMaterials' : key)}</button>)}</nav>{!legacyMining && <details><summary>{t('analysisMore')}</summary><div className={css.actions}>{(['graphTitle', 'activityEntry', 'httpTitle', 'laboratories', 'improvements'] as const).map(key => <button key={key} onClick={() => { if (key === 'graphTitle') setGraphOpened(true); setTab(key) }}>{t(key === 'improvements' ? 'evoTitle' : key)}</button>)}</div></details>}
          {!legacyMining && tab === 'httpTitle' && <HttpWorkbench key={project.id} {...props} project={selected} session={sessionId} view={view}
            disabled={project.stopped || !!project.archived} connect={connectHttp} changed={setView} />}
          {!legacyMining && tab === 'laboratories' && <ProjectLaboratories t={t} view={view} busy={busy} run={runLaboratory} />}
          <div hidden={tab !== 'graphTitle'}>{graphOpened && <><button onClick={() => { setTab('overview'); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('#security-check-coverage')?.focus()) }}>{t('coverageTitle')}</button><InvestigationGraph key={project.id} {...props} httpRead={props} view={view} activity={activity} project={project.id}
            openPlans={openPlans} /></>}</div>
          {tab === 'activityEntry' && <ActivityTimeline key={project.id} {...props} activity={activity} project={project.id} view={view}
            openEvidence={openEvidence} openFinding={openFinding} openPlans={openPlans} />}
          {!legacyMining && tab === 'improvements' && <Improvements key={project.id} {...props} projectId={project.id} disabled={project.stopped || !!project.archived} />}
          {workspaceRoot && (tab === 'overview' || tab === 'assets') && <section className={css.workspaceSource}><h3>{t('workspaceMaterials')}</h3><span>{workspaceRoot}</span><p>{t('workspaceBrowseHint')}</p>{!legacyMining && !project.archived && <button disabled={busy} onClick={() => void perform(() => connect(false))}>{t('workspaceOpenChat')}</button>}</section>}
          {tab === 'overview' && !project.objective && <p className={css.empty}>{t('analysisEmptyHint')}</p>}
          {tab === 'overview' && <>
            {(!!project.objective || findings.length > 0 || evidence.length > 0) && <><div className={css.stats}>{([['confirmedFindings', findings.filter(item => item.value.status === 'confirmed').length], ['pendingFindings', findings.filter(item => ['suspected', 'inconclusive'].includes(item.value.status)).length], ['evidence', evidence.length], ['blockedChecks', blocked.length]] as const).map(([label, count]) => <article key={label}><span>{t(label)}</span><strong>{count}</strong></article>)}</div>
              <div className={css.overviewGrid}><section className={css.panel}><h3>{t('findings')}</h3>{findings.length ? findings.slice(0, 5).map(item => <button className={css.summaryRow} key={item.value.id} onClick={openFinding}><strong>{item.value.title}</strong><span className={css.badge}>{t(item.value.status)}</span></button>) : <p className={css.muted}>{t('dashboardNoFindings')}</p>}</section><CoveragePanel t={t} evidence={evidence} coverage={activity.coverage} revision={view.revision} disabled={legacyMining || busy || !!project.archived}
                openCheck={openCheck} openEvidence={openEvidence} /></div></>}
            {!legacyMining && <div className={css.panel}><ProjectManagement key={project.id + project.title} t={t} title={project.title}
              archived={project.archived} disabled={busy} manage={manage} /></div>}
          </>}
          {tab === 'assets' && <section className={css.panel}>{materialAssets.length ? materialAssets.map(item => <article className={css.record} key={project.workspaceMaterials?.assetId === item.value.id ? 'workspace-materials' : item.value.id}>
            {'artifact' in item.value ? <MaterialBrowser sourceRoot={project.workspaceMaterials?.assetId === item.value.id ? project.workspaceMaterials.root : undefined} renderFactorySlot={props.renderFactorySlot} sessionId={sessionId} t={t} useResource={props.useResource} project={project.id} asset={item.value.id} label={item.value.label} directory={'kind' in item.value} /> : <><h3>{item.value.label}</h3><span className={css.muted}>{item.value.kind}</span></>}
            {!('kind' in item.value) && <AssetCapture t={t} disabled={legacyMining || busy || project.stopped || Boolean(project.archived)}
              environments={projectEnvironments} assetId={item.value.id} analyzeAsset={analyzeAsset} />}
          </article>) : !workspaceRoot && <p className={css.empty}>{t('dashboardNoMaterials')}</p>}</section>}
          {tab === 'findings' && <section className={css.panel}>{findings.length ? findings.map(item => <article className={css.record} key={item.value.id}><span className={css.badge}>{t(item.value.status)}</span><h3>{item.value.title}</h3><p>{item.value.explanation}</p><details><summary>{t('advancedDetails')}</summary><p>{item.value.conditions}</p><p>{item.value.review}</p><div className={css.actions}>{item.value.evidenceIds.map(id => <button key={id} onClick={() => { setTab('evidence'); setEvidenceId(id) }}>{evidence.find(entry => entry.value.id === id)?.value.title ?? t('unavailableReference')}</button>)}</div></details></article>) : <p className={css.empty}>{t('dashboardNoFindings')}</p>}</section>}
          {tab === 'evidence' && <section className={css.panel}>{chosenEvidence ? <>
            <button className={css.back} onClick={() =>{  setEvidenceId('') }}>{t('dashboardBackEvidence')}</button><h2>{chosenEvidence.title}</h2><p>{chosenEvidence.summary}</p>{props.renderFactorySlot('security.resource.actions', { projectId: project.id, sessionId, resource: { kind: 'evidence', evidenceId: chosenEvidence.id, sha256: chosenEvidence.artifact.sha256, label: chosenEvidence.title } })}<dl className={css.metadata}><dt>{t('dashboardSource')}</dt><dd>{chosenEvidence.provider} · {chosenEvidence.operation}</dd><dt>{t('dashboardMethod')}</dt><dd>{chosenEvidence.method ?? t('incomplete')}</dd><dt>{t('dashboardToolVersion')}</dt><dd>{chosenEvidence.toolVersion}</dd></dl>
            {chosenEvidence.failure && <p className={css.error}>{t('failed')}: {chosenEvidence.failure}</p>}{chosenEvidence.cleanup && <p>{t('dashboardCleanup')}: {chosenEvidence.cleanup}</p>}{chosenEvidence.incomplete && <p className={css.notice}>{t('incomplete')}</p>}
            {chosenEvidence.http ? <HttpHistory {...props} project={selected} evidenceId={chosenEvidence.id} revision={view.revision} /> : artifact ? <>{artifact.truncated && <p role="status">{t('dashboardTruncated')}</p>}<>{artifact.binary ? <p>{t('graphBinary')}</p> : <EvidencePreview text={artifact.text} provider={chosenEvidence.provider} t={t} />}</></> : <p role="status">{t(reading ? 'dashboardLoading' : 'dashboardReadFailed')}</p>}
          </> : <><div className={css.listHeader}><h3>{t('evidence')}</h3><input aria-label={t('dashboardEvidenceSearch')} placeholder={t('dashboardEvidenceSearch')} value={evidenceQuery} onChange={(event) => { setEvidenceQuery(event.target.value) }} /></div>{evidence.filter(item => (item.value.title + item.value.summary).toLowerCase().includes(evidenceQuery.toLowerCase())).map(item => <button className={css.evidenceRow} key={item.value.id} onClick={() =>{  setEvidenceId(item.value.id) }}><strong>{item.value.title}</strong><span>{item.value.summary}</span><small>{item.value.provider} · {item.value.method ?? t('incomplete')}</small></button>)}{!evidence.length && <p className={css.empty}>{t('dashboardNoEvidence')}</p>}</>}</section>}
          {tab === 'reports' && <section className={css.panel}>{reports.length ? <><div className={css.listHeader}><label>{t('revision')}<select value={selectedReport} onChange={(event) =>{  setReportId(event.target.value); setFormat('markdown') }}>{reports.map(item => <option value={item.value.id} key={item.value.id}>{t('revision')} {item.value.revision}</option>)}</select></label><select aria-label={t('dashboardReportFormat')} value={format} onChange={(event) =>{  setFormat(event.target.value as typeof format) }}><option value="markdown">{t('markdownReport')}</option><option value="json">{t('jsonReport')}</option>{reports.find(item => item.value.id === selectedReport)?.value.findingsMarkdown && <option value="findingsMarkdown">{t('findingsReport')}</option>}</select><ReportExportButton projectId={selected} reportId={selectedReport} t={t} notify={props.notifyImprovement} /></div><div className={css.report}>{reading ? <p role="status">{t('dashboardLoading')}</p> : format === 'json' ? <pre>{report}</pre> : <MarkdownText text={report} labels={{ code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') }, footnotes: t('markdownFootnotes') }} />}</div>{!reading && recommendations && <article className={css.reportCard} aria-label={t('recommendationsReport')}><MarkdownText text={recommendations} labels={{ code: { copyLabel: t('markdownCopy'), copiedLabel: t('markdownCopied') }, footnotes: t('markdownFootnotes') }} /></article>}</> : <p className={css.empty}>{t('dashboardNoReports')}</p>}</section>}
        </>}
      </>}
    </div>
    {!legacyMining && reference && reference.sessionId === sessionId && <aside className={css.assistant} data-expanded={expanded}
      style={{ width: `${expanded ? 100 : assistantWidth}%` }} hidden={!advanced} aria-label={t('analysisSettings')}>
      {!expanded && <div className={css.assistantResize} role="separator" tabIndex={0} aria-orientation="vertical"
        aria-label={t('resizeAssistant')} aria-valuemin={25} aria-valuemax={85} aria-valuenow={assistantWidth}
        onPointerDown={(event) => {
          if (event.button !== 0 || !root.current) return
          event.preventDefault()
          drag.current = { x: event.clientX, width: assistantWidth, available: root.current.getBoundingClientRect().width }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId) || !drag.current.available) return
          const width = drag.current.width + (drag.current.x - event.clientX) / drag.current.available * 100
          setAssistantWidth(Math.min(85, Math.max(25, width)))
        }}
        onPointerUp={(event) => {
          drag.current = undefined
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => { drag.current = undefined }} onLostPointerCapture={() => { drag.current = undefined }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault(); setAssistantWidth(value => Math.min(85, Math.max(25, value + (event.key === 'ArrowLeft' ? 5 : -5))))
        }} />}
      <header><strong>{t(reviewOpen ? 'planApprovals' : 'analysisSettings')}</strong>
        <div className={css.actions}><button onClick={() => { setExpanded(value => !value) }}>{t(expanded ? 'restoreAssistant' : 'expandAssistant')}</button>
          <button onClick={() => { setAdvanced(false); void perform(refresh) }}>{t('close')}</button></div></header>
      <props.SessionProvider session={reference}>
        {props.renderSettings({ advancedOpen: advanced, reviewOpen, focusCheckId, snapshot: view,
          beginMining: props.beginMining })}
      </props.SessionProvider></aside>}
  </section>
}
