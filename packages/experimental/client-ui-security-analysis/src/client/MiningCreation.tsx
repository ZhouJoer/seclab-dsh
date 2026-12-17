/** Mining-mode creation page: the source directory becomes the task workspace and is analyzed in place. @module */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkbenchConfiguration } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MiningStart, type MiningStartProps } from './MiningStart.tsx'
import type { AnalysisCreationActions } from './AnalysisCreation.tsx'
import { WorkspaceResources } from './WorkspaceResources.tsx'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'

/** In-place mining creation actions; no source bytes are copied into the artifact store. */
export interface MiningCreationActions extends AnalysisCreationActions {
  /** Register a host directory as a workspace, or return the workspace that already owns it. */
  createWorkspace(this: void, path: string): Promise<WorkspaceId>
  /** Send the objective as the first message of the created conversation. */
  sendAnalysis(this: void, sessionId: SessionId, objective: string): Promise<void>
  /** Open the created conversation with the objective as an unsent draft. */
  openAnalysisChat(this: void, sessionId: SessionId, objective: string): Promise<void>
}

/**
 * Create a mining task whose workspace is the source directory itself.
 * The directory is registered as a workspace and bound as the task target by name, so the model's native
 * read, search and shell tools and the mining container all work on the live tree with nothing copied.
 * @param props - chosen native workspace, creation actions and localized copy.
 * @returns the mining creation form, or workspace resource setup when required. */
export function MiningCreation(props: MiningCreationActions & PropsLocale<typeof NS> & { workspaceId: WorkspaceId }) {
  const { t, workspaceId } = props
  const [configuration, setConfiguration] = useState<WorkbenchConfiguration>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  // One stable identity per submitted directory: retries reuse the same workspace, task and conversation.
  const attempts = useRef(new Map<string, { operationId: string; sessionId: SessionId; workspaceId: WorkspaceId }>())
  const started = useRef<SessionId | undefined>(undefined)
  const run = useCallback(async (action: () => Promise<WorkbenchConfiguration>) => {
    const current = generation.current
    setBusy(true); setError('')
    try {
      const config = await action()
      if (current !== generation.current) return
      setConfiguration(config)
    } catch (error) { if (current === generation.current) setError(error instanceof Error ? error.message : String(error)) }
    finally { if (current === generation.current) setBusy(false) }
  }, [])
  useEffect(() => {
    generation.current++
    void run(() => props.configurationForWorkspace(workspaceId))
    return () => { generation.current++ }
  }, [workspaceId, run])
  const prepare = useCallback<MiningStartProps['prepare']>(async (input) => {
    // Mining analyzes the directory in place, so the target must be a host directory rather than an upload.
    if (input.material?.kind !== 'path') throw new Error(t('miningNoTarget'))
    const sourcePath = input.material.path
    const attempt = attempts.current.get(sourcePath) ?? {
      operationId: randomUUID(), sessionId: randomUUID() as SessionId, workspaceId: await props.createWorkspace(sourcePath),
    }
    attempts.current.set(sourcePath, attempt)
    // The Host owns conversation identity; use the session it actually created, not the one requested.
    const created = await props.startAnalysis(attempt.workspaceId, JSON.stringify({ operationId: attempt.operationId,
      sessionId: attempt.sessionId, title: input.title, environmentIds: input.environmentIds,
      moduleSelection: input.moduleSelection }))
    started.current = created.sessionId
  }, [props.createWorkspace, props.startAnalysis, t])
  const send = useCallback(async (objective: string) => {
    const sessionId = started.current
    if (!sessionId) throw new Error(t('analysisSessionChanged'))
    await props.sendAnalysis(sessionId, objective)
  }, [props.sendAnalysis, t])
  const continueInChat = useCallback((objective: string) => {
    const sessionId = started.current
    if (!sessionId) throw new Error(t('analysisSessionChanged'))
    return props.openAnalysisChat(sessionId, objective)
  }, [props.openAnalysisChat, t])
  const openStartedChat = useCallback(() => {
    const sessionId = started.current
    if (sessionId) props.openChat(sessionId)
  }, [props.openChat])
  const saveWorkspace = useCallback<ComponentProps<typeof WorkspaceResources>['save']>(
    input => run(() => props.configureAnalysisWorkspace(workspaceId, JSON.stringify(input))),
    [run, props.configureAnalysisWorkspace, workspaceId],
  )
  const workspace = configuration?.workspace
  const hasMiningEnvironment = configuration?.environments.some(item => item.kind === 'docker') ?? false
  return <section className={css.creation} aria-label={t('newMiningTask')}>
    <h2>{t('newMiningTask')}</h2><p>{t('miningCreationHint')}</p>
    {error && <p role="alert">{error}<button disabled={busy} onClick={() => void run(() => configuration
      ? Promise.resolve(configuration) : props.configurationForWorkspace(workspaceId))}>{t('dashboardRetry')}</button></p>}
    {configuration && <MiningStart t={t} defaultOpen disabled={busy || !hasMiningEnvironment}
      defaultTaskContext={workspace?.taskContext}
      taskContextMaxBytes={configuration.taskContextMaxBytes}
      limits={configuration.materialLimits} environments={configuration.environments}
      prepare={prepare} send={send} continueInChat={continueInChat} started={openStartedChat} />}
    {configuration?.workspace && (!configuration.workspace.environmentIds.length || workspace?.maxAttempts === undefined)
      && <WorkspaceResources environmentOnly t={t} workspace={configuration.workspace} environments={configuration.environments}
        taskContextMaxBytes={configuration.taskContextMaxBytes} disabled={busy}
        save={saveWorkspace} />}
    {busy && <span role="status">{t('dashboardLoading')}</span>}
  </section>
}
