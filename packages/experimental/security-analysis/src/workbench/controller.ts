/** Security command validation and durable project authority. @module */
import { resolve } from 'node:path'
import { realpath } from 'node:fs/promises'
import { requireScope } from '../objective-source.ts'
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { HelperState } from '@deepseek-ai/dsh-helper/types'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { CheckpointQuoteError, type CitationRequest, type ResolvedCitation } from '../citations.ts'
import type { Citation } from './model.ts'
import { checkpointNoteInput, commandSchema, externalTargetInput, type SecurityCommand } from './commands.ts'
import { checkpointJudgments, reviseJudgments, staleCheckpointJudgments } from './judgments.ts'
import { createRequirements, assertCoverage, assertRequirementSources, handoff, progressSources, validateSupport } from './acceptance.ts'
import { dependentIds } from './dependencies.ts'
import { createBuiltinAnalysisModuleRegistry, LEGACY_MINING_MODULE_ID, moduleSelectionSchema, moduleAllowsOperation,
  type AnalysisModuleRegistry } from '../analysis-modules.ts'
import { analysisStepIdSchema, analysisTaskIdSchema, createBuiltinTaskDefinitionRegistry,
  type AnalysisStepExecution, type AnalysisStepId, type AnalysisTaskId, type TaskDefinitionRegistry } from '../task-definitions.ts'
import { artifactReaders, offlineMetadataTools } from '../tool-adapter-catalog.ts'
import { taskContextSchema, resolveTaskContext, type TaskContext } from '../task-context.ts'
import type { MiningConfirmations, MiningPreflightResult } from '../mining-intake.ts'
import { miningProcessActionSchema, type MiningProcessAction } from '../mining-process.ts'
import {
  engagementSchema,
  checkpointSchema,
  checkpointObservationLimit,
  assetSchema,
  fileAssetSchema,
  sourceAssetSchema,
  workspaceAssetSchema,
  webAssetSchema,
  externalWebAssetSchema,
  reviewSchema,
  reportSchema,
  taskCompletionSchema,
  laboratorySchema,
  type Laboratory,
  checkSchema,
  findingSchema,
  validationPlanSchema,
  operationSchema,
  evidenceSchema,
  bindingSchema,
  delegationSchema,
  type AnalysisOperation,
  type Asset,
  type CheckStep,
  type SecurityRecord,
  type SecurityCheckpoint,
  type Engagement,
  type SessionBinding,
  type WorkbenchView,
  type SecurityDelegation,
  type SecurityDelegationId,
  type ValidationPlan,
} from './model.ts'
import { primaryProjectId, type SecurityJournal } from './journal.ts'
import type { SecurityActivityStore } from './activity.ts'
import { assertProjectWritable as assertWritableProject, isLegacyMiningProject } from './legacy-mining.ts'
import { canObserve, toolsForRole } from './roles.ts'
import { findingHash } from './assessment.ts'
import { renderReport, type ReportLimits } from './report.ts'
import { DEFAULT_SOURCE_LIMITS, importSource, sourceManifest, sourceManifestSchema, type SourceLimits } from './source.ts'
import { materialInputSchema, prepareMaterials } from './materials.ts'
import { apkMembers } from './apk.ts'
import { validateExternalTarget } from '../http-scope.ts'
import { ArtifactStore, detectFileFormat } from './artifacts.ts'
import { reportExportResponse } from './report-export.ts'
import { unsharedArtifacts, referencedArtifacts } from './purge.ts'
import {
  ProviderRegistry,
  type AnalysisProvider,
  type EnvironmentManager,
  type SecurityEnvironment,
  type AnalysisContext,
  type AnalysisResult,
} from './providers.ts'

export { commandSchema, type SecurityCommand } from './commands.ts'

const text = z.string().trim().min(1)
const acceptedGuidance = 'Reuse accepted evidence in security_complete with the original requirement key and empty evidenceIds and toolCallIds. Use reopen only to change acceptance. It also resets dependent checks.'

function checkpointProblem(input: unknown, issue: z.core.$ZodIssue): string {
  let path = ''
  let value = input
  for (const key of issue.path) {
    path += typeof key === 'number' ? `[${key}]` : (path ? '.' : '') + String(key)
    value = value && typeof value === 'object' ? Reflect.get(value, key) : undefined
  }
  if (issue.code === 'too_big' && (typeof value === 'string' || Array.isArray(value))) {
    const unit = typeof value === 'string' ? 'characters' : 'items'
    return `${path} has ${value.length} ${unit}. Maximum ${issue.maximum}.`
  }
  return `${path} ${issue.message}`
}

function invalidCheckpoint(problems: string[]) {
  return new HarnessError(['Nothing was saved. Fix the listed fields and resubmit the full checkpoint. Keep any valid correction and contradicts fields.', ...problems].join('\n'), 'INVALID_CHECKPOINT')
}
/** Objectives that promise weakness discovery; completion advisories cite findings for them. */
const vulnerabilityObjective = /漏洞|vulnerabilit|weakness|cve|exploit/iu
const cppcheckConfigurationIssue = /preprocessorErrorDirective|missingInclude|syntaxError|noValidConfiguration|tooManyConfigs/iu

/** Whether one execution consumes the bound check's attempt budget.
 * Analyzer configuration repair after a recorded configuration error prepares a later analyzer invocation; only the
 * plan that invokes the analyzer consumes another analyzer attempt.
 * @param check - planned check bound to the execution.
 * @param plan - immutable approved plan.
 * @returns true when the execution is an attempt at the check criterion.
 */
function consumesCheckAttempt(check: CheckStep, plan: ValidationPlan): boolean {
  if (check.mining?.kind !== 'analyzer' || check.mining.issue === undefined
    || plan.operation.provider !== 'mining' || plan.operation.operation !== 'build') return true
  const steps = plan.operation.parameters.steps
  if (!Array.isArray(steps)) return true
  const analyzerTool = check.mining.tool
  return steps.some(step => typeof step === 'object' && step !== null && !Array.isArray(step)
    && 'tool' in step && step.tool === analyzerTool)
}
function supportsExternalHttp(environment: SecurityEnvironment | undefined): environment is SecurityEnvironment {
  return environment !== undefined && (environment.kind === 'local' || environment.kind === 'docker')
}
/** Fixed deployment limits and import authority. */
export interface WorkbenchOptions extends ReportLimits {
  taskContextMaxBytes: number
  importRoots: string[]
  environments: SecurityEnvironment[]
  maxDurationMs: number
  approvalTtlMs: number
  /** Whether a bound Session may create its own task and approve its own plans without an operator gesture. */
  sessionSelfApprove: boolean
  maxDerivedAssets: number
  maxArtifactBytes: number
  /** Import budget for one source tree; omitted uses DEFAULT_SOURCE_LIMITS. APK members and derived files keep maxDerivedAssets. */
  sourceLimits?(): SourceLimits
  /** Active review method for this coordinator. Without a reviewer, only the workbench's basic checks apply. */
  reviewMethod?(sessionId: string): HelperState['reviewMethod']
}

interface ObservationResult {
  record: SecurityRecord
  collected: boolean
}

interface AnalysisStepAdmission {
  taskId: AnalysisTaskId
  stepId: AnalysisStepId
  title: string
  input: JsonValue
  execution: AnalysisStepExecution
}

/** Business owner shared by tools, Remote and provider consumers. */
export class SecurityController {
  /** Registered analysis implementations admitted by domain commands. */
  readonly providers: ProviderRegistry<AnalysisProvider> = new ProviderRegistry<AnalysisProvider>()
  /** Operator environment lifecycle implementations. */
  readonly environments: ProviderRegistry<{ id: string; manager: EnvironmentManager }> = new ProviderRegistry<{
    id: string
    manager: EnvironmentManager
  }>()
  /** Optional Host-owned laboratory implementation. */
  readonly laboratories: ProviderRegistry<{
    id: string
    action(projectId: string, action: string, laboratoryId?: string): Promise<WorkbenchView>
  }> = new ProviderRegistry()
  /** Read persisted laboratory ownership, including interrupted resources.
   * @returns laboratory generations. */
  laboratoriesView(): Laboratory[] {
    return this.journal.view().records.filter(item => item.kind === 'laboratory').map(item => item.value)
  }
  /** Persist Host-measured resources before publishing their environment.
   * @param input - complete owned resource state.
   * @returns committed record. */
  async saveLaboratory(input: Laboratory): Promise<Laboratory> {
    const laboratory = laboratorySchema.parse(input)
    this.assertProjectWritable(laboratory.engagementId)
    await this.journal.commit(randomUUID(), undefined, { laboratory }, (view) => {
      const project = this.project(view, laboratory.engagementId)
      return [{ kind: 'laboratory', value: laboratory }, { kind: 'engagement', value: {
        ...project, environmentIds: [...new Set([...project.environmentIds, laboratory.environmentId])],
      } }]
    })
    return laboratory
  }
  private environmentHash(environment: SecurityEnvironment): string {
    const { containerId: _container, exchangeRoot: _exchange, ...configuration } = environment
    return createHash('sha256').update(JSON.stringify(configuration)).digest('hex')
  }
  private readonly observations = new Map<string, { fingerprint: string; pending: Promise<ObservationResult> }>()
  private readonly reports = new Map<string, { fingerprint: string; pending: Promise<WorkbenchView> }>()
  private readonly artifactWriters = new Set<Promise<unknown>>()
  private readonly reportReads = new Map<AbortController, { project: string; done: Promise<void> }>()
  private disposed = false
  private purging: Promise<void> | undefined
  private async withArtifactWrite<T>(action: () => Promise<T>): Promise<T> {
    while (this.purging) await this.purging
    const pending = action()
    this.artifactWriters.add(pending)
    try { return await pending }
    finally { this.artifactWriters.delete(pending) }
  }
  private async withArtifactCleanup<T>(action: () => Promise<T>, projectId?: string): Promise<T> {
    while (this.purging) await this.purging
    const gate = Promise.withResolvers<void>()
    this.purging = gate.promise
    try {
      const reads = [...this.reportReads].filter(([, read]) => projectId === undefined || read.project === projectId)
      for (const [abort] of reads) abort.abort(new Error('Project evidence is being permanently deleted'))
      await Promise.all(reads.map(([, read]) => read.done))
      // Writers remain registered until their journal references are committed.
      await Promise.allSettled([...this.artifactWriters])
      return await action()
    } finally { this.purging = undefined; gate.resolve() }
  }
  private readonly delegated = new Map<AbortController, { project: string; done: Promise<unknown> }>()
  private readonly releasingEnvironments = new Set<string>()
  private readonly active = new Map<
    string,
    { project: string; environment: string; plan: string; controller: AbortController; done: Promise<void> }
  >()
  private lease(project: string, environment: string, plan: string, key: string | null) {
    if (this.disposed || this.releasingEnvironments.has(environment)) throw new Error('Security environment is closing')
    const id = key ?? randomUUID()
    if (this.active.has(environment) || this.active.has(id)) throw new Error('Analysis instance is already leased')
    const controller = new AbortController()
    const settled = Promise.withResolvers<void>()
    this.active.set(id, { project, environment, plan, controller, done: settled.promise })
    return { signal: controller.signal, release: () => { this.active.delete(id); settled.resolve() } }
  }
  constructor(
    private readonly journal: SecurityJournal,
    readonly artifacts: ArtifactStore,
    readonly options: WorkbenchOptions,
    readonly activity?: SecurityActivityStore,
    private readonly removeImprovements?: (project: string) => Promise<void>,
    private readonly cancelImprovements?: (project: string) => Promise<void>,
    private readonly readCitation?: (sessionId: string, reference: CitationRequest, signal: AbortSignal) => Promise<ResolvedCitation>,
    private readonly requested?: (sessionId: string, project: Engagement) => WorkbenchView['objectiveSource'],
    /** Module metadata used for selection and provider-operation ownership. */
    readonly analysisModules: AnalysisModuleRegistry = createBuiltinAnalysisModuleRegistry(),
    /** Task types and named evidence steps admitted by this controller. */
    readonly taskDefinitions: TaskDefinitionRegistry = createBuiltinTaskDefinitionRegistry(analysisModules),
  ) {}
  /** Resolve the direction captured at delegation, or the coordinator's current direction.
   * @param sessionId - bound analysis Session.
   * @param collecting - leave new coordinator calls unassigned until their checklist item is identified.
   * @returns checkpoint identity; empty identifies work without an explicit direction.
   */
  checkpointId(sessionId: string, collecting?: boolean): string {
    const binding = this.binding(sessionId)
    if (!binding) return ''
    if (binding.role !== 'coordinator') return binding.checkpointId ?? ''
    const { records } = this.view(sessionId)
    if (collecting && records.some(item => item.kind === 'engagement' && item.value.requirements)) return ''
    return records.filter(item => item.kind === 'checkpoint').at(-1)?.value.id ?? ''
  }

  private async runObserved(sessionId: string, callId: string, provider: AnalysisProvider,
    operation: AnalysisOperation, context: AnalysisContext, prepare?: () => Promise<void>): Promise<AnalysisResult> {
    const binding = this.binding(sessionId)
    if (!binding) throw new Error('Select a security project first')
    const tool = operation.provider === 'android' ? (operation.operation.includes('decompile') ? 'jadx' : 'adb') : operation.provider
    const activity = await this.activity?.start({ projectId: binding.engagementId, sessionId, callId,
      checkpointId: this.checkpointId(sessionId, true), tools: provider.activityTools?.(operation) ?? [tool],
      verified: true, parameters: JSON.stringify(operation) })
    try {
      await prepare?.()
      const result = await provider.run(operation, context)
      if (activity) await this.activity?.finish(activity.id, {
        status: context.signal.aborted ? 'cancelled' : result.failure !== undefined ? 'failed' : 'completed',
        incomplete: result.incomplete || result.failure !== undefined || context.signal.aborted,
        detail: (result.failure ?? result.summary).slice(0, this.options.maxOutputBytes),
      })
      return result
    } catch (error) {
      if (activity) await this.activity?.finish(activity.id, { status: context.signal.aborted ? 'cancelled' : 'failed',
        incomplete: true, detail: String(error).slice(0, this.options.maxOutputBytes) })
      throw error
    }
  }
  /**
   * Bind a delegated job to project stop and service teardown.
   * @param project - selected project whose scope the child inherits.
   * @param controller - cancellation owned by the delegated job.
   * @param done - settlement including child disposal.
   * @returns disposer releasing the live registration.
   */
  trackDelegation(project: string, controller: AbortController, done: Promise<unknown>): () => void {
    if (this.disposed) throw new Error('Security workbench is closing')
    this.assertProjectWritable(project)
    if (this.project(this.journal.view(), project).stopped) controller.abort(new Error('Project is stopped'))
    this.delegated.set(controller, { project, done })
    return () => { this.delegated.delete(controller) }
  }
  /**
   * Serialize operator environment changes with admitted provider executions.
   * @param environmentId - exact configured execution world.
   * @param run - lifecycle action using the lease cancellation signal and completing before release.
   * @param project - owning project, or empty for operator setup before project creation.
   * @returns the lifecycle result.
   */
  async manageEnvironment<T>(environmentId: string, run: (signal: AbortSignal) => Promise<T>, project: string = ''): Promise<T> {
    if (project) this.assertProjectWritable(project)
    if (this.disposed || this.releasingEnvironments.has(environmentId)) throw new Error('Security environment is closing')
    if ([...this.active.values()].some(run => run.environment === environmentId)) throw new Error('Environment is already leased by another operation')
    const controller = new AbortController()
    const settled = Promise.withResolvers<undefined>()
    this.active.set(environmentId, { project, environment: environmentId, plan: '', controller, done: settled.promise })
    try {
      return await run(controller.signal)
    } finally {
      this.active.delete(environmentId)
      settled.resolve(undefined)
    }
  }
  /** Cancel consumers before releasing environments owned by one provider activation.
   * @param environmentIds - environments whose resources are being released.
   * @param release - resource cleanup, called after admitted consumers settle.
   * @returns completion after cleanup; other environments remain available.
   */
  async releaseEnvironments(environmentIds: readonly string[], release: () => Promise<void>): Promise<void> {
    for (const id of environmentIds) this.releasingEnvironments.add(id)
    try {
      const runs = [...this.active.values()].filter(run => environmentIds.includes(run.environment))
      for (const run of runs) run.controller.abort(new Error('Security environment provider disposed'))
      await Promise.allSettled(runs.map(run => run.done))
      for (const id of environmentIds)
        await Promise.all(this.providers.list().map(async (provider) => { await this.providers.get(provider).closeEnvironment?.(id) }))
      await release()
    } finally {
      for (const id of environmentIds) this.releasingEnvironments.delete(id)
    }
  }
  /**
   * Resolve the durable role of an exact session.
   * @param sessionId - authenticated session identity.
   * @returns its binding, if selected or delegated.
   */
  binding(sessionId: string): SessionBinding | undefined {
    const record = this.journal
      .view()
      .records.find(item => item.kind === 'binding' && item.value.sessionId === sessionId)
    return record?.kind === 'binding' && record.value.active !== false ? record.value : undefined
  }
  /** Reject mutations for a Session bound to historical Workbench mining.
   * Unbound Sessions remain available for ordinary task creation.
   * @param sessionId - authenticated Session identity.
   */
  assertSessionWritable(sessionId: string): void {
    const binding = this.binding(sessionId)
    if (binding) assertWritableProject(this.project(this.journal.view(), binding.engagementId))
  }
  /** Reject mutations for a historical Workbench mining project.
   * @param projectId - persisted project identity.
   */
  assertProjectWritable(projectId: string): void {
    assertWritableProject(this.project(this.journal.view(), projectId))
  }
  /** Resolve native execution against the saved binding, including inactive projects.
   * @param sessionId - executing Session.
   * @returns active project identity, or undefined before project selection.
   */
  analysisProject(sessionId: string): string | undefined {
    const view = this.journal.view()
    const record = view.records.find(item => item.kind === 'binding' && item.value.sessionId === sessionId)
    if (record?.kind !== 'binding') return undefined
    const project = this.project(view, record.value.engagementId)
    assertWritableProject(project)
    if (record.value.active === false || project.stopped || project.archived) throw new Error('Security project is inactive or stopped')
    return project.id
  }

  /** Authorize analysis metadata and evidence for the collecting role's assigned asset.
   * @param sessionId - collecting Session.
   * @param assetId - target association within the Session's project scope.
   * @returns active project identity.
   */
  analysisAsset(sessionId: string, assetId: string): string {
    const project = this.analysisProject(sessionId)
    const binding = this.binding(sessionId)
    if (!project || !binding || !toolsForRole(binding.role).includes('security_capture_analysis')) throw new Error('Analysis collection role required')
    if (!this.view(sessionId).records.some(item => item.kind === 'asset' && item.value.id === assetId)) throw new Error('Asset is outside the session scope')
    return project
  }

  /** Save caller-owned committed analysis logs as auxiliary evidence.
   * @param sessionId - collecting Session.
   * @param assetId - assigned target association, not an assertion that the script measured it.
   * @param callIds - selected logged interactions.
   * @param bytes - original Session event JSON read by the Host.
   * @param signal - cancellation before commit.
   * @returns immutable auxiliary evidence; no validation or implementation classification is granted.
   */
  async captureAnalysis(sessionId: string, assetId: string, callIds: string[], bytes: Uint8Array,
    signal: AbortSignal): Promise<SecurityRecord> {
    return this.withArtifactWrite(() => this.captureAnalysisImpl(sessionId, assetId, callIds, bytes, signal))
  }
  private async captureAnalysisImpl(sessionId: string, assetId: string, callIds: string[], bytes: Uint8Array,
    signal: AbortSignal): Promise<SecurityRecord> {
    const authorize = () => this.analysisAsset(sessionId, assetId)
    authorize()
    signal.throwIfAborted()
    const requestHash = createHash('sha256').update(JSON.stringify({ assetId, callIds })).digest('hex')
    const operationId = 'analysis:' + sessionId + ':' + requestHash
    const artifact = await this.artifacts.put(bytes, 'application/json')
    const input = { sessionId, assetId, callIds, artifact }
    const committed = await this.journal.commit(operationId, undefined, input, () => {
      signal.throwIfAborted()
      const engagementId = authorize()
      return [{ kind: 'evidence', value: evidenceSchema.parse({
        id: randomUUID(), engagementId, assetId, title: 'Analysis tool log',
        summary: 'Recorded analysis tool interaction. Target association is analyst-declared; complete output and approved runtime validation are not established.',
        artifact, provider: 'session-tool', operation: 'analysis-log', toolVersion: 'recorded-session',
        request: { callIds }, requestHash, source: { sessionId, callId: callIds[0], channel: 'tool' },
        incomplete: true, createdAt: Date.now(),
      }) }]
    })
    const result = committed.records.find(item => item.kind === 'evidence' && item.value.source.sessionId === sessionId && item.value.requestHash === requestHash)
    if (result?.kind !== 'evidence') throw new Error('Analysis evidence was not committed')
    await this.activity?.attachEvidence(result.value.engagementId, sessionId, callIds, result.value.id)
    return result
  }
  /** Find the assignment already admitted for a logged coordinator call.
   * @param sessionId - original coordinator Session.
   * @param callId - stable logged tool call.
   * @returns the saved assignment, including settlements from previous Host lifetimes.
   */
  delegationForCall(sessionId: string, callId: string): SecurityDelegation | undefined {
    const record = this.journal.view().records.find(item => item.kind === 'delegation'
      && item.value.parentSessionId === sessionId && item.value.callId === callId)
    return record?.kind === 'delegation' ? record.value : undefined
  }

  /** Save a bounded assignment before starting its worker.
   * @param sessionId - coordinating Session whose scope is captured now.
   * @param callId - logged tool call used for admission idempotency.
   * @param input - question, completion criterion, compatible role/task and optional retry.
   * @param parentTurn - admitting turn for user cancellation.
   * @returns the committed assignment; a repeated call retains its original identity.
   */
  async admitDelegation(sessionId: string, callId: string, input: Pick<SecurityDelegation,
    'assetId' | 'role' | 'task' | 'question' | 'criterion'> & { reason?: string; retryOf?: string; checkId?: string; inputEvidenceIds?: string[]; findingId?: string }, parentTurn?: number): Promise<SecurityDelegation> {
    const snapshot = this.journal.view()
    const binding = this.requireBinding(snapshot, sessionId)
    if (binding.role !== 'coordinator') throw new Error('Coordinator role required')
    const { findingId, ...admitted } = input
    const assignment = delegationSchema.parse({ ...admitted, ...(parentTurn === undefined ? {} : { parentTurn }),
      id: randomUUID(), engagementId: binding.engagementId,
      checkpointId: this.checkpointId(sessionId), parentSessionId: sessionId, callId, createdAt: Date.now(), status: 'pending' })
    this.taskDefinitions.resolve(assignment.role, assignment.task)
    await this.journal.commit('delegation:' + JSON.stringify([sessionId, callId]), undefined, { sessionId, callId, input }, async (view) => {
      const current = this.requireBinding(view, sessionId)
      const project = this.project(view, assignment.engagementId)
      if (current.role !== 'coordinator' || current.engagementId !== assignment.engagementId)
        throw new Error('Coordinator project changed before delegation admission')
      if (project.stopped || project.archived) throw new Error('Project is inactive or stopped')
      if (!view.records.some(item => item.kind === 'asset' && item.value.id === assignment.assetId
        && item.value.engagementId === assignment.engagementId)) throw new Error('Asset is outside project scope')
      this.validateDelegationCheck(view, assignment)
      if (project.requirements && !assignment.checkId)
        throw new HarnessError('Select a ready checkId from security_scope before delegating', 'CHECK_REQUIRED')
      for (const id of assignment.inputEvidenceIds ?? []) {
        const evidence = view.records.find(item => item.kind === 'evidence' && item.value.id === id)
        if (evidence?.kind !== 'evidence' || evidence.value.engagementId !== assignment.engagementId
          || evidence.value.assetId !== assignment.assetId) throw new Error('Delegation input evidence is missing or outside the assigned asset')
        await this.artifacts.read(evidence.value.artifact)
      }
      if (assignment.checkId && view.records.some(row => row.kind === 'delegation' &&
        row.value.checkId === assignment.checkId && ['pending', 'running'].includes(row.value.status)))
        throw new HarnessError('This check already has an active assignment', 'CHECK_BUSY')
      // A bound finding pins the exact revision under review; the reviewer receives id, hash and title in task data.
      if (findingId !== undefined) {
        if (assignment.role !== 'reviewer' || assignment.task !== 'review') throw new Error('Only a review delegation binds a finding')
        const finding = view.records.find(item => item.kind === 'finding' && item.value.id === findingId)
        if (finding?.kind !== 'finding' || finding.value.engagementId !== assignment.engagementId
          || finding.value.assetId !== assignment.assetId) throw new Error('Bound finding is outside the assigned asset')
        assignment.finding = { id: finding.value.id, hash: findingHash(finding.value), title: finding.value.title }
      }
      if (project.requirements && assignment.checkId) {
        const last = view.records.findLast(row => row.kind === 'delegation' && row.value.checkId === assignment.checkId)
        if (last?.kind === 'delegation' && (assignment.retryOf !== last.value.id || !last.value.disposition ||
          !assignment.reason || (assignment.question === last.value.question && assignment.criterion === last.value.criterion &&
            assignment.role === last.value.role && assignment.task === last.value.task &&
            !assignment.inputEvidenceIds?.some(id => !last.value.inputEvidenceIds?.includes(id)) &&
            assignment.finding?.hash === last.value.finding?.hash)))
          throw new HarnessError('Record a disposition, reference the latest assignment with retryOf and explain the new evidence, revised scope or changed worker in reason', 'RETRY_REQUIRES_REVIEW')
      }
      if (assignment.retryOf) {
        const previous = view.records.find(item => item.kind === 'delegation' && item.value.id === assignment.retryOf)
        if (previous?.kind !== 'delegation' || previous.value.engagementId !== assignment.engagementId
          || previous.value.assetId !== assignment.assetId) throw new Error('Retry must reference an assignment for the same project asset')
        if (project.requirements && previous.value.checkId !== assignment.checkId)
          throw new HarnessError('Retry requires the original check', 'RETRY_CHECK_MISMATCH')
        if (previous.value.status === 'pending' || previous.value.status === 'running')
          throw new Error('Wait for the previous assignment to settle before retrying')
      }
      return [{ kind: 'delegation', value: assignment }]
    })
    const saved = this.delegationForCall(sessionId, callId)
    if (!saved) throw new Error('Delegation admission was not committed')
    return saved
  }

  private validateDelegationCheck(view: WorkbenchView, assignment: SecurityDelegation): void {
    if (!assignment.checkId) return
    const check = view.records.find(item => item.kind === 'check' && item.value.id === assignment.checkId)
    if (check?.kind !== 'check' || check.value.engagementId !== assignment.engagementId
      || check.value.assetId !== assignment.assetId) throw new Error('Delegation check is missing or outside the assigned asset')
    if (check.value.status !== 'planned') throw new Error('Delegation requires a planned check; reconcile or reopen it before assigning work')
    this.dependencies(view, check.value)
  }

  /** Link the live job identity without changing its execution state.
   * @param id - committed assignment.
   * @param jobId - job registry identity.
   * @returns completion after the link is durable.
   */
  async attachDelegationJob(id: SecurityDelegationId, jobId: string): Promise<void> {
    await this.journal.commit(randomUUID(), undefined, { id, jobId }, (view) => {
      const record = this.requireDelegation(view, id)
      return [{ kind: 'delegation', value: delegationSchema.parse({ ...record, jobId }) }]
    })
  }

  /** Bind a fresh child to the assignment's captured project and direction.
   * @param id - committed assignment, independent of the parent's later project selection.
   * @param childSessionId - exact child published by the subagent provider.
   * @returns completion after role admission and the child link are durable.
   */
  async bindDelegationChild(id: SecurityDelegationId, childSessionId: string): Promise<void> {
    await this.journal.commit(randomUUID(), undefined, { id, childSessionId }, (view) => {
      const assignment = this.requireDelegation(view, id)
      const project = this.project(view, assignment.engagementId)
      if (project.stopped || project.archived) throw new Error('Project is inactive or stopped')
      if (assignment.status !== 'pending') throw new Error('Assignment is no longer awaiting a worker')
      this.validateDelegationCheck(view, assignment)
      return [{ kind: 'binding', value: bindingSchema.parse({ sessionId: childSessionId,
        engagementId: assignment.engagementId, assetIds: [assignment.assetId], role: assignment.role,
        checkpointId: assignment.checkpointId }) }, { kind: 'delegation', value: delegationSchema.parse({
        ...assignment, status: 'running', startedAt: Date.now(),
        child: { parentSessionId: assignment.parentSessionId, childSessionId, mode: 'one-shot' },
      }) }]
    })
  }

  /** Persist the worker outcome after its resources have reached quiescence.
   * @param id - admitted assignment.
   * @param outcome - terminal execution facts and, on completion, its structured report.
   * @param signal - worker cancellation checked before committing successful completion.
   * @returns completion after terminal state is durable.
   */
  async settleDelegation(id: SecurityDelegationId, outcome: {
    status: 'completed' | 'failed' | 'cancelled' | 'interrupted'
    detail?: string
    timedOut?: boolean
    report?: SecurityDelegation['report']
  }, signal?: AbortSignal): Promise<void> {
    await this.journal.commit(randomUUID(), undefined, { id, outcome }, (view) => {
      const assignment = this.requireDelegation(view, id)
      if (assignment.status !== 'pending' && assignment.status !== 'running') return [{ kind: 'delegation', value: assignment }]
      if (outcome.status === 'completed') {
        signal?.throwIfAborted()
        if (!assignment.child || !outcome.report) throw new Error('Completed assignment requires a child report')
        const project = this.project(view, assignment.engagementId)
        if (project.stopped || project.archived) throw new Error('Project is inactive or stopped')
        for (const evidenceId of outcome.report.evidenceIds) {
          if (!view.records.some(item => item.kind === 'evidence' && item.value.id === evidenceId
            && item.value.engagementId === assignment.engagementId && item.value.assetId === assignment.assetId
            && (item.value.source.sessionId === assignment.child?.childSessionId || assignment.inputEvidenceIds?.includes(item.value.id))))
            throw new Error('Child report cites unavailable or foreign evidence')
        }
      }
      return [{ kind: 'delegation', value: delegationSchema.parse({ ...assignment, ...outcome, settledAt: Date.now(),
        ...(outcome.status === 'completed' ? {} : { handoff: handoff(view, assignment, outcome.timedOut ? 'timeout' : outcome.status) }) }) }]
    })
  }

  private requireDelegation(view: WorkbenchView, id: SecurityDelegationId): SecurityDelegation {
    const record = view.records.find(item => item.kind === 'delegation' && item.value.id === id)
    if (record?.kind !== 'delegation') throw new Error('Unknown delegation')
    return record.value
  }

  /** Create an empty task and its primary conversation in one durable commit.
   * @param sessionId - fresh authenticated conversation.
   * @param operationId - stable identity retained across retries.
   * @param root - explicitly selected workspace directory.
   * @param input - stable operator-selected title and environments.
   * @param resolve - resolve workspace defaults only for the first successful commit.
   * @returns committed task scope. */
  async createWorkspaceTask(sessionId: SessionId, operationId: string, root: string,
    input: {
      title: string
      environmentIds?: string[]
      mining?: { preflight: MiningPreflightResult; confirmations: MiningConfirmations } | undefined
    },
    resolve: () => Promise<Pick<Extract<SecurityCommand['action'], { kind: 'create' }>, 'maxAttempts' | 'moduleSelection' | 'taskContext' | 'unsealed'>
      & { environmentIds?: string[] }>): Promise<WorkbenchView> {
    if (input.mining) throw new HarnessError(
      'Workbench mining creation has retired. Create this task through Mining v2.',
      'LEGACY_MINING_CREATION_RETIRED',
    )
    await this.journal.commit(operationId, undefined, { sessionId, root, input }, async (view) => {
      if (view.records.some(item => item.kind === 'binding' && item.value.sessionId === sessionId))
        throw new Error('Conversation already belongs to an analysis task')
      const defaults = await resolve()
      const environmentIds = input.environmentIds ?? defaults.environmentIds
      if (!environmentIds?.length) throw new Error('Select an available analysis environment')
      const { mining, ...creation } = input
      const action = { ...defaults, ...creation, environmentIds, kind: 'create' as const, objective: '' }
      const records = this.createRecords(sessionId, action)
      const project = records.find(record => record.kind === 'engagement')
      assert(project?.kind === 'engagement')
      const asset = workspaceAssetSchema.parse({ kind: 'workspace', id: randomUUID(), engagementId: project.value.id, label: root, root })
      let fixAsset: Asset | undefined
      if (mining?.preflight.fixReference?.kind === 'directory') {
        fixAsset = workspaceAssetSchema.parse({ kind: 'workspace', id: randomUUID(), engagementId: project.value.id,
          label: mining.preflight.fixReference.path, root: mining.preflight.fixReference.path })
      } else if (mining?.preflight.fixReference?.kind === 'file') {
        const artifact = await importSource(this.artifacts, mining.preflight.fixReference.path,
          [mining.preflight.fixReference.path], this.options.sourceLimits?.() ?? DEFAULT_SOURCE_LIMITS)
        fixAsset = sourceAssetSchema.parse({ kind: 'source', id: randomUUID(), engagementId: project.value.id,
          label: mining.preflight.fixReference.path, artifact, identity: 'measured',
          inputSource: { kind: 'path', path: mining.preflight.fixReference.path } })
      }
      project.value = { ...project.value, mainSessionId: sessionId, automaticTitle: true,
        workspaceMaterials: { root, assetId: asset.id }, ...(mining ? { mining: {
          version: 1 as const,
          environmentId: mining.preflight.environmentId,
          environmentRoot: mining.preflight.environmentRoot,
          source: { ...mining.preflight.source, assetId: asset.id },
          ...(mining.preflight.fixReference && fixAsset
            ? { fixReference: { ...mining.preflight.fixReference, assetId: fixAsset.id } }
            : {}),
          validationMode: mining.preflight.validationMode,
          confirmations: mining.confirmations,
        } } : {}) }
      records.push({ kind: 'asset', value: asset })
      if (fixAsset) records.push({ kind: 'asset', value: fixAsset })
      return records
    })
    return this.view(sessionId)
  }

  /** Commit one structured mining-process update.
   * @param sessionId - coordinating mining Session.
   * @param operationId - Host-derived tool-call identity.
   * @param action - parsed stage, analyzer, queue or variant update.
   * @param signal - owning tool cancellation.
   * @returns current task view after the update.
   */
  async updateMiningProcess(sessionId: string, operationId: string, action: MiningProcessAction,
    signal: AbortSignal): Promise<WorkbenchView> {
    this.assertSessionWritable(sessionId)
    const input = miningProcessActionSchema.parse(action)
    await this.journal.commit(operationId, undefined, { sessionId, input }, async (view) => {
      signal.throwIfAborted()
      const binding = this.requireBinding(view, sessionId)
      if (binding.role !== 'coordinator') throw new HarnessError('Coordinator role required', 'MINING_PROCESS_FORBIDDEN')
      const project = this.project(view, binding.engagementId)
      if (project.stopped || project.archived) throw new HarnessError('The mining task is inactive or stopped', 'MINING_PROCESS_FORBIDDEN')
      const check = (id: string): Extract<SecurityRecord, { kind: 'check' }> => {
        const record = view.records.find(item => item.kind === 'check' && item.value.id === id
          && item.value.engagementId === project.id)
        if (record?.kind !== 'check') throw new HarnessError('Unknown mining check for this task', 'MINING_PROCESS_CHECK_REQUIRED')
        return record
      }
      const stage = (id: string, expected: 'environment' | 'queue' | 'validation') => {
        const record = check(id)
        if (record.value.mining?.kind !== 'stage' || record.value.mining.stage !== expected)
          throw new HarnessError(`Select the ${expected} mining stage check`, 'MINING_PROCESS_CHECK_REQUIRED')
        return record
      }
      const evidence = (id: string, assetId: string) => {
        const record = view.records.find(item => item.kind === 'evidence' && item.value.id === id
          && item.value.engagementId === project.id && item.value.assetId === assetId)
        if (record?.kind !== 'evidence') throw new HarnessError('Mining process evidence is missing or belongs to another asset', 'MINING_PROCESS_EVIDENCE_REQUIRED')
        return record
      }
      switch (input.kind) {
        case 'stage-note': {
          const record = check(input.checkId)
          if (record.value.mining?.kind !== 'stage')
            throw new HarnessError('Stage notes require a mining stage check', 'MINING_PROCESS_CHECK_REQUIRED')
          if (input.languageFamilies && record.value.mining.stage !== 'environment')
            throw new HarnessError('Language families belong to the environment stage note', 'MINING_PROCESS_INVALID_OUTCOME')
          return [{ kind: 'check', value: checkSchema.parse({ ...record.value,
            mining: { ...record.value.mining, summary: input.summary,
              ...(input.languageFamilies ? { languageFamilies: [...new Set(input.languageFamilies)] } : {}),
              ...(input.blocker ? { blocker: input.blocker } : {}) } }) }]
        }
        case 'register-analyzer': {
          const parent = stage(input.checkId, 'environment')
          const duplicate = view.records.some(item => item.kind === 'check' && item.value.engagementId === project.id
            && item.value.mining?.kind === 'analyzer' && item.value.mining.parentCheckId === parent.value.id
            && item.value.mining.tool === input.tool)
          if (duplicate) throw new HarnessError('This analyzer is already registered. Read the environment-stage children and reuse its checkId.', 'MINING_PROCESS_DUPLICATE')
          return [{ kind: 'check', value: checkSchema.parse({ id: randomUUID(), engagementId: project.id,
            assetId: parent.value.assetId, title: `Run ${input.tool} as an independent analyzer`, phase: 'recon',
            criterion: 'Record one usable primary report, or the exact reason the analyzer is unavailable',
            dependencies: parent.value.dependencies, evidenceIds: [], status: 'planned', attempts: 0, rationale: '',
            mining: { version: 1, kind: 'analyzer', parentCheckId: parent.value.id,
              tool: input.tool, configuration: input.configuration, evidenceIds: [] } }) }]
        }
        case 'record-analyzer': {
          const record = check(input.checkId)
          if (record.value.mining?.kind !== 'analyzer')
            throw new HarnessError('Select a registered analyzer check', 'MINING_PROCESS_CHECK_REQUIRED')
          const measured = input.evidenceId ? evidence(input.evidenceId, record.value.assetId) : undefined
          if (input.outcome !== 'unavailable' && !measured)
            throw new HarnessError('Analyzer results require the execution evidence ID', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          if (measured && measured.value.checkId !== record.value.id)
            throw new HarnessError('Analyzer evidence must come from this analyzer check', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          const bytes = measured ? await this.artifacts.read(measured.value.artifact) : undefined
          const configurationError = record.value.mining.tool === 'cppcheck' && bytes !== undefined
            && cppcheckConfigurationIssue.test(bytes.toString('utf8'))
          if (input.outcome === 'usable' && configurationError)
            throw new HarnessError('Cppcheck reported preprocessing or configuration errors. Generate project configuration or compile_commands.json and rerun the independent analyzer plan.', 'CPPCHECK_CONFIGURATION_ERROR')
          if (input.outcome === 'configuration-error' && record.value.mining.tool !== 'cppcheck')
            throw new HarnessError('configuration-error is reserved for a Cppcheck configuration rerun', 'MINING_PROCESS_INVALID_OUTCOME')
          if (input.outcome === 'configuration-error' && !configurationError)
            throw new HarnessError('The Cppcheck evidence does not contain a recognized preprocessing or configuration error', 'MINING_PROCESS_INVALID_OUTCOME')
          let status: CheckStep['status'] = 'completed'
          if (input.outcome === 'configuration-error') status = 'planned'
          if (input.outcome === 'unavailable') status = 'blocked'
          const ids = [...new Set([...record.value.mining.evidenceIds, ...(input.evidenceId ? [input.evidenceId] : [])])]
          const { issue: _issue, unavailableReason: _unavailableReason, ...retainedMining } = record.value.mining
          return [{ kind: 'check', value: checkSchema.parse({ ...record.value, status,
            evidenceIds: ids, rationale: input.detail, mining: { ...retainedMining, evidenceIds: ids,
              ...(input.outcome === 'unavailable' ? { unavailableReason: input.detail } : {}),
              ...(input.outcome === 'configuration-error' ? { issue: input.detail } : {}) } }) }]
        }
        case 'register-queue': {
          const parent = stage(input.checkId, 'queue')
          const existing = new Set(view.records.flatMap(item => item.kind === 'check'
            && item.value.engagementId === project.id && item.value.mining?.kind === 'queue-item'
            ? [item.value.mining.key] : []))
          const repeated = input.items.find(item => existing.has(item.key))
          if (repeated) throw new HarnessError(`Queue key is already registered: ${repeated.key}`, 'MINING_PROCESS_DUPLICATE')
          if (new Set(input.items.map(item => item.key)).size !== input.items.length)
            throw new HarnessError('Queue keys must be unique', 'MINING_PROCESS_DUPLICATE')
          return input.items.map(item => ({ kind: 'check' as const, value: checkSchema.parse({
            id: randomUUID(), engagementId: project.id, assetId: parent.value.assetId,
            title: item.key, phase: 'assessment', criterion: 'Record code and callers, analyzer evidence or its exact unavailable reason, search scope, conclusion and final status',
            dependencies: [parent.value.id], evidenceIds: [], status: 'planned', attempts: 0, rationale: '',
            mining: { version: 1, kind: 'queue-item', parentCheckId: parent.value.id, ...item,
              analyzerEvidenceIds: [] },
          }) }))
        }
        case 'record-queue': {
          const record = check(input.checkId)
          if (record.value.mining?.kind !== 'queue-item')
            throw new HarnessError('Select a registered mining queue item', 'MINING_PROCESS_CHECK_REQUIRED')
          if (!input.analyzerEvidenceIds.length && !input.analyzerUnavailableReason)
            throw new HarnessError('Record analyzer evidence or its exact unavailable reason', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          const analyzers = view.records.flatMap(item => item.kind === 'check'
            && item.value.engagementId === project.id && item.value.mining?.kind === 'analyzer'
            ? [item.value] : [])
          const analyzerIds = new Set<string>(analyzers.map(item => item.id))
          for (const id of input.analyzerEvidenceIds) {
            const measured = evidence(id, record.value.assetId)
            if (!measured.value.checkId || !analyzerIds.has(measured.value.checkId))
              throw new HarnessError('Queue analyzer evidence must come from a registered analyzer check', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          }
          if (input.analyzerUnavailableReason && !analyzers.some(item => item.status === 'blocked'
            && item.mining?.kind === 'analyzer' && item.mining.unavailableReason === input.analyzerUnavailableReason))
            throw new HarnessError('An unavailable reason requires a registered analyzer recorded as unavailable', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          return [{ kind: 'check', value: checkSchema.parse({ ...record.value, status: input.status,
            evidenceIds: [...new Set([...record.value.evidenceIds, ...input.analyzerEvidenceIds])],
            rationale: input.conclusion, mining: { ...record.value.mining,
              codeAndCallers: input.codeAndCallers, analyzerEvidenceIds: input.analyzerEvidenceIds,
              ...(input.analyzerUnavailableReason ? { analyzerUnavailableReason: input.analyzerUnavailableReason } : {}),
              searchScope: input.searchScope, conclusion: input.conclusion, finalStatus: input.status } }) }]
        }
        case 'register-variant': {
          const parent = stage(input.checkId, 'validation')
          const asset = view.records.find(item => item.kind === 'asset' && item.value.id === input.sourceAssetId
            && item.value.engagementId === project.id)
          if (asset?.kind !== 'asset' || !('kind' in asset.value)
            || (asset.value.kind !== 'workspace' && asset.value.kind !== 'source'))
            throw new HarnessError('A mining source variant must select a registered source directory asset', 'MINING_PROCESS_ASSET_REQUIRED')
          const allowed = project.mining ? [project.mining.source.assetId,
            ...(project.mining.fixReference?.kind === 'directory' ? [project.mining.fixReference.assetId] : [])] : undefined
          if (allowed && !allowed.includes(asset.value.id))
            throw new HarnessError('The source variant is outside the preflighted mining paths', 'MINING_PROCESS_ASSET_REQUIRED')
          if (view.records.some(item => item.kind === 'check' && item.value.engagementId === project.id
            && item.value.mining?.kind === 'variant' && (item.value.mining.name === input.name
              || item.value.mining.buildTag === input.buildTag)))
            throw new HarnessError('Variant names and build tags must be unique', 'MINING_PROCESS_DUPLICATE')
          return [{ kind: 'check', value: checkSchema.parse({ id: randomUUID(), engagementId: project.id,
            assetId: asset.value.id, title: `Build source variant ${input.name}`, phase: 'validation',
            criterion: 'Record the approved plan, build evidence and conclusion for this isolated source variant',
            dependencies: parent.value.dependencies, evidenceIds: [], status: 'planned', attempts: 0, rationale: '',
            mining: { version: 1, kind: 'variant', parentCheckId: parent.value.id, name: input.name,
              sourceAssetId: asset.value.id, buildTag: input.buildTag, planIds: [], evidenceIds: [] } }) }]
        }
        case 'record-variant': {
          const record = check(input.checkId)
          if (record.value.mining?.kind !== 'variant')
            throw new HarnessError('Select a registered source variant check', 'MINING_PROCESS_CHECK_REQUIRED')
          const variant = record.value.mining
          for (const id of input.planIds) {
            if (!view.records.some(item => item.kind === 'plan' && item.value.id === id
              && item.value.checkId === record.value.id && item.value.engagementId === project.id
              && item.value.operation.provider === 'mining' && item.value.operation.operation === 'build'
              && item.value.operation.parameters.buildTag === variant.buildTag))
              throw new HarnessError('Variant plan does not belong to this check', 'MINING_PROCESS_PLAN_REQUIRED')
          }
          for (const id of input.evidenceIds) {
            const measured = evidence(id, record.value.assetId)
            if (measured.value.checkId !== record.value.id || !measured.value.planId
              || !input.planIds.includes(measured.value.planId) || measured.value.incomplete || measured.value.failure)
              throw new HarnessError('Variant evidence must come from one of the named plans', 'MINING_PROCESS_EVIDENCE_REQUIRED')
          }
          return [{ kind: 'check', value: checkSchema.parse({ ...record.value, status: 'completed',
            evidenceIds: input.evidenceIds, rationale: input.conclusion, mining: { ...variant,
              planIds: input.planIds, evidenceIds: input.evidenceIds, conclusion: input.conclusion } }) }]
        }
        default: return assertNever(input)
      }
    })
    return this.view(sessionId)
  }

  /** Fill an empty task objective from a committed operator message.
   * @param sessionId - primary conversation receiving the message.
   * @param messageId - durable message identity used for retry deduplication.
   * @param objective - actual user text; blank text changes nothing.
   * @returns completion after the task update is committed. */
  async describeWorkspaceTask(sessionId: SessionId, messageId: string, objective: string): Promise<void> {
    if (!objective.trim()) return
    const binding = this.binding(sessionId)
    if (!binding) return
    const project = this.projects(true).find(item => item.id === binding.engagementId)
    if (!project || project.objective || project.mainSessionId !== sessionId) return
    await this.journal.commit(`workspace-objective:${sessionId}:${messageId}`, undefined, { sessionId, messageId, objective }, (view) => {
      const current = this.project(view, binding.engagementId)
      if (current.objective) return [{ kind: 'engagement', value: current }]
      return [{ kind: 'engagement', value: { ...current, objective: objective.trim(),
        ...(current.automaticTitle ? { title: objective.trim().replace(/[\r\n][\s\S]*$/u, '').slice(0, 120), automaticTitle: false } : {}) } }]
    })
  }

  /** Register a lightweight target for a historical workspace task without reading its files.
   * @param sessionId - bound task Session.
   * @returns completion after the target is available. */
  async ensureWorkspaceTarget(sessionId: string): Promise<void> {
    const binding = this.binding(sessionId)
    if (!binding || binding.role !== 'coordinator') return
    const project = this.project(this.journal.view(), binding.engagementId)
    if (isLegacyMiningProject(project)) return
    if (!project.workspaceMaterials || project.archived || project.stopped) return
    const root = project.workspaceMaterials.root
    if (this.projectView(project.id).records.some(item => item.kind === 'asset' && 'kind' in item.value
      && item.value.kind === 'workspace' && item.value.root === root)) return
    await this.journal.commit('workspace-target:' + project.id, undefined, { projectId: project.id, root }, (view) => {
      const current = this.project(view, project.id)
      const asset = workspaceAssetSchema.parse({ kind: 'workspace', id: randomUUID(), engagementId: project.id, label: root, root })
      return [{ kind: 'asset', value: asset }, { kind: 'engagement', value: {
        ...current, workspaceMaterials: { root, assetId: asset.id },
      } }]
    })
  }

  /** List projects for operator selection.
   * @param includeArchived - include removed projects for explicit restoration.
   * @returns project labels available to the local operator, never delegated tool callers. */
  projects(includeArchived: boolean = false): Engagement[] {
    return this.journal
      .view()
      .records.filter(item => item.kind === 'engagement').filter(item => includeArchived || !item.value.archived)
      .map(item => item.value)
  }
  /** Resolve a primary coordinator without granting execution authority.
   * @param projectId - retained project identity.
   * @returns primary Session if it still belongs to this project.
   */
  mainSession(projectId: string): string | undefined {
    const view = this.journal.view()
    this.project(view, projectId)
    const id = this.journal.mainSession(projectId)
    const binding = view.records.find(item => item.kind === 'binding' && item.value.sessionId === id)
    if (binding?.kind === 'binding' && binding.value.engagementId !== projectId) throw new Error('Primary conversation belongs to another task')
    return id
  }

  /** Read a retained primary task for restart retries without activating its binding.
   * @param sessionId - original primary coordinator.
   * @returns retained task records or an empty view.
   */
  restartView(sessionId: string): WorkbenchView {
    const view = this.journal.view()
    const id = primaryProjectId(this.journal, view, sessionId)
    return { revision: view.revision, records: id ? view.records.filter(item =>
      (item.kind === 'engagement' ? item.value.id : item.value.engagementId) === id) : [] }
  }

  /** Edit or remove a project from an authenticated operator gesture.
   * @param projectId - existing project identity.
   * @param input - revision-checked management request; omitted task context preserves it, null clears it.
   * @param deferSettlement - owner retaining cancellation settlement outside a registry mutation.
   * @returns completion of the requested change.
   */
  async manageProject(projectId: string, input: unknown, deferSettlement?: (settled: Promise<void>) => void): Promise<void> {
    const request = z.object({ operationId: text, expectedRevision: z.number().int().nonnegative(),
      action: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('rename'), title: text }).strict(),
        z.object({ kind: z.literal('add-environments'), environmentIds: z.array(text).min(1) }).strict(),
        z.object({ kind: z.literal('modules'), selection: moduleSelectionSchema }).strict(),
        z.object({ kind: z.literal('task-context'), taskContext: taskContextSchema.nullable().optional() }).strict(),
        z.object({ kind: z.literal('archive') }).strict(),
        z.object({ kind: z.literal('restore') }).strict(),
        z.object({ kind: z.literal('unseal'), unsealed: z.boolean() }).strict(),
        z.object({ kind: z.literal('purge') }).strict(),
      ]),
    }).strict().parse(input)
    if (request.action.kind === 'purge') {
      const replay = this.journal.hasCommitted(request.operationId, { projectId, purge: true })
      if (!replay || this.projects(true).some(project => project.id === projectId)) this.assertProjectWritable(projectId)
      return this.withArtifactCleanup(async () => {
        await this.journal.purge(request.operationId, request.expectedRevision, projectId,
          (removed, retained) => unsharedArtifacts(this.artifacts, removed, retained))
        await this.finishPurges()
      }, projectId)
    }
    const commitInput = { projectId, request }
    const replay = this.journal.hasCommitted(request.operationId, commitInput)
    if (!replay || this.projects(true).some(project => project.id === projectId)) this.assertProjectWritable(projectId)
    await this.journal.commit(request.operationId, request.expectedRevision, commitInput, (view) => {
      const project = this.project(view, projectId)
      if (request.action.kind === 'add-environments') {
        for (const id of request.action.environmentIds)
          if (!this.options.environments.some(environment => environment.id === id)) throw new Error('Unknown security environment: ' + id)
        return [{ kind: 'engagement', value: { ...project,
          environmentIds: [...new Set([...project.environmentIds, ...request.action.environmentIds])] } }]
      }
      if (request.action.kind === 'modules') {
        this.analysisModules.validateSelection(request.action.selection)
        return [{ kind: 'engagement', value: { ...project, moduleSelection: request.action.selection } }]
      }
      if (request.action.kind === 'task-context') {
        const taskContext = resolveTaskContext(request.action.taskContext === undefined ? project.taskContext : request.action.taskContext,
          this.options.taskContextMaxBytes)
        const { taskContext: _previous, ...retained } = project
        return [{ kind: 'engagement', value: { ...retained, ...(taskContext ? { taskContext } : {}) } }]
      }
      if (request.action.kind === 'rename') return [{ kind: 'engagement', value: { ...project, title: request.action.title, automaticTitle: false } }]
      if (request.action.kind === 'restore') return [{ kind: 'engagement', value: { ...project, archived: false } }]
      if (request.action.kind === 'unseal') return [{ kind: 'engagement', value: { ...project, unsealed: request.action.unsealed } }]
      return [{ kind: 'engagement', value: { ...project, archived: true, stopped: true } },
        ...view.records.filter(item => item.kind === 'binding').filter(item => item.value.engagementId === projectId)
          .map(item => ({ kind: 'binding' as const, value: { ...item.value, active: false } }))]
    })
    if (request.action.kind === 'archive') {
      const settled = this.cancelExecutions(projectId)
      if (deferSettlement) deferSettlement(settled)
      else await settled
    }
  }

  /** Attach operator-selected materials, creating the first project atomically when needed.
   * @param sessionId - authenticated operator Session, never a delegated child.
   * @param input - revision, material selection and optional initial task fields.
   * @param defaultTaskContext - workspace snapshot used only for a newly committed task with omitted context.
   * @returns the committed Session scope with measured materials.
   */
  async importMaterials(sessionId: string, input: unknown, defaultTaskContext?: TaskContext): Promise<WorkbenchView> {
    this.assertSessionWritable(sessionId)
    return this.withArtifactWrite(() => this.importMaterialsImpl(sessionId, input, defaultTaskContext))
  }
  /** Start a fresh project from user inputs after draining the old round.
   * @param sessionId - source coordinator.
   * @param destination - fresh Session reserved by the operator service.
   * @param operationId - durable retry identity.
   * @param replacements - selected paths, or null to explicitly reuse a saved material.
   * @param stopAgents - stop and await every Agent belonging to the old project.
   * @returns the new project, with no evidence or execution approvals inherited.
   */
  async restart(sessionId: string, destination: string, operationId: string,
    replacements: Record<string, string | null>, stopAgents: () => Promise<void>): Promise<WorkbenchView> {
    const completed = this.binding(destination)
    if (completed) return this.view(destination)
    return this.withArtifactWrite(async () => {
      const view = this.restartView(sessionId)
      const project = view.records.find(item => item.kind === 'engagement')?.value
      if (!project) throw new Error('Select a coordinator task before restarting')
      assertWritableProject(project)
      if (project.environmentIds.some(id => !this.options.environments.some(environment => environment.id === id)))
        throw new Error('Restore the task analysis environments before restarting')
      const samples = view.records.filter(item => item.kind === 'asset')
        .map(item => item.value).filter(asset => !('parentId' in asset && asset.parentId))
        .filter(asset => !project.workspaceMaterials || !('kind' in asset) || asset.kind !== 'source'
          || asset.inputSource?.kind !== 'path' || asset.inputSource.path !== project.workspaceMaterials.root)
      const inputs: Asset[] = []
      for (const sample of samples) {
        if ('kind' in sample && sample.kind === 'workspace') continue
        if ('kind' in sample && sample.kind === 'web')
          throw new Error('Managed laboratory inputs must be recreated before restarting this task')
        if ('kind' in sample && sample.kind === 'external-web') { inputs.push(sample); continue }
        const replacement = replacements[sample.id]
        const source = replacement === null ? { kind: 'stored' as const }
          : replacement ? { kind: 'path' as const, path: replacement } : sample.inputSource
        if (!source) throw new Error('Reselect the original file or directory for: ' + sample.label)
        if (source.kind === 'path') {
          const measured = await prepareMaterials(this.artifacts, source, this.options.sourceLimits?.() ?? DEFAULT_SOURCE_LIMITS)
          for (const material of measured) inputs.push(assetSchema.parse({ ...material, id: randomUUID(), engagementId: project.id }))
        } else {
          await this.artifacts.read(sample.artifact)
          inputs.push({ ...sample, inputSource: source })
        }
      }
      await this.journal.commit(operationId + ':stop', undefined, { sessionId, destination }, current => [
        { kind: 'engagement', value: { ...this.project(current, project.id), stopped: true } },
      ])
      await Promise.all([stopAgents(), this.cancelExecutions(project.id)])
      await this.journal.commit(operationId, undefined, { sessionId, destination }, async (current) => {
        const retained = this.project(current, project.id)
        const records = this.createRecords(destination, { kind: 'create', title: retained.title,
          objective: retained.objective, environmentIds: retained.environmentIds, maxAttempts: retained.maxAttempts,
          taskContext: retained.taskContext, moduleSelection: retained.moduleSelection?.mode === 'manual'
            ? retained.moduleSelection : { mode: 'auto', modules: [], reason: '' },
          unsealed: retained.unsealed })
        const next = records.find(item => item.kind === 'engagement')
        assert(next?.kind === 'engagement')
        if (retained.workspaceMaterials) {
          const root = retained.workspaceMaterials.root
          const target = workspaceAssetSchema.parse({ kind: 'workspace', id: randomUUID(), engagementId: next.value.id, label: root, root })
          next.value = { ...next.value, mainSessionId: brandString<SessionId>(destination), automaticTitle: false,
            workspaceMaterials: { root, assetId: target.id } }
          records.push({ kind: 'asset', value: target })
        }
        for (const input of inputs) records.push(...await this.importedRecords(assetSchema.parse({
          ...input, id: randomUUID(), engagementId: next.value.id,
        })))
        records.push({ kind: 'engagement', value: { ...retained, archived: true, stopped: true } })
        for (const item of current.records) if (item.kind === 'binding' && item.value.engagementId === project.id)
          records.push({ kind: 'binding', value: { ...item.value, active: false } })
        return records
      })
      return this.view(destination)
    })
  }
  private async importMaterialsImpl(sessionId: string, input: unknown, defaultTaskContext?: TaskContext): Promise<WorkbenchView> {
    const request = z.object({ operationId: text, expectedRevision: z.number().int().nonnegative(),
      material: materialInputSchema.optional(),
      target: externalTargetInput.optional(),

      task: commandSchema.shape.action.options[0].omit({ kind: true, target: true }).optional(),
    }).strict().parse(input)
    await this.journal.commit(request.operationId, request.expectedRevision, { sessionId, material: request }, async (view) => {
      const bound = this.binding(sessionId)
      if (bound && bound.role !== 'coordinator') throw new Error('Coordinator role required')
      const created = bound ? [] : request.task ? this.createRecords(sessionId, { kind: 'create', ...request.task,
        taskContext: request.task.taskContext === undefined ? defaultTaskContext : request.task.taskContext }) : []
      const project = bound ? this.project(view, bound.engagementId) : created.find(item => item.kind === 'engagement')?.value
      if (!project || !('stopped' in project))
        throw new Error('Select a workspace and configure its resources before adding materials')
      if (project.stopped || project.archived) throw new Error('Project is stopped')
      if (!request.material && !request.target && created.length === 0) throw new Error('Select materials to add to the existing task')
      const materials = request.material ? await prepareMaterials(this.artifacts, request.material,
        this.options.sourceLimits?.() ?? DEFAULT_SOURCE_LIMITS) : []
      const assets = materials.map(material => assetSchema.parse({ ...material, id: randomUUID(), engagementId: project.id }))
      const records: SecurityRecord[] = [...created]
      if (request.target) {
        const environment = this.options.environments.find(item => item.id === request.target?.environmentId)
        if (!supportsExternalHttp(environment)) throw new Error('External HTTP requires a configured Host or Docker environment')
        if (!project.environmentIds.includes(environment.id)) {
          const expanded = { ...project, environmentIds: [...project.environmentIds, environment.id] }
          const index = records.findIndex(item => item.kind === 'engagement' && item.value.id === project.id)
          if (index < 0) records.push({ kind: 'engagement', value: expanded })
          else records[index] = { kind: 'engagement', value: expanded }
        }
        records.push({ kind: 'asset', value: externalWebAssetSchema.parse({ ...request.target, ...validateExternalTarget(request.target),
          kind: 'external-web', id: randomUUID(), engagementId: project.id }) })
      }
      for (const asset of assets) records.push(...await this.importedRecords(asset))
      return records
    })
    return this.view(sessionId)
  }

  private async importedRecords(sample: Asset): Promise<SecurityRecord[]> {
    const samples: Asset[] = [sample]
    if ('kind' in sample && sample.kind === 'source') {
      const manifest = await sourceManifest(this.artifacts, sample)
      for (const member of manifest.files) {
        const bytes = await this.artifacts.read(member.artifact)
        const format = detectFileFormat(bytes, member.path)
        if (member.text && format === 'other') continue
        const child = fileAssetSchema.parse({ id: randomUUID(), engagementId: sample.engagementId,
          parentId: sample.id, label: member.path, artifact: member.artifact, format, identity: 'measured' })
        const records = await this.importedRecords(child)
        for (const record of records) if (record.kind === 'asset') samples.push(record.value)
        if (samples.length - 1 > this.options.maxDerivedAssets) throw new Error('Source files exceed the derived asset limit')
      }
    }
    if (!('kind' in sample) && sample.format === 'apk') {
      const members = await apkMembers(await this.artifacts.read(sample.artifact),
        this.options.maxArtifactBytes, this.options.maxDerivedAssets)
      for (const member of members) samples.push(fileAssetSchema.parse({ id: randomUUID(), engagementId: sample.engagementId,
        label: member.path, format: member.format, identity: 'measured', parentId: sample.id,
        artifact: await this.artifacts.put(member.bytes, 'application/octet-stream') }))
    }
    return samples.map(value => ({ kind: 'asset', value }))
  }

  private async cancelExecutions(project: string, plan?: string): Promise<void> {
    const improvements = !plan ? this.cancelImprovements?.(project) : undefined
    const cancelled = [...this.active.values(), ...[...this.delegated].map(([controller, job]) => ({ ...job, controller, plan: '' }))]
      .filter(run => run.project === project && (plan === undefined || run.plan === plan))
    for (const run of cancelled) run.controller.abort(new Error('Operator revoked execution'))
    await improvements
    await Promise.allSettled(cancelled.map(run => run.done))
    if (plan === undefined)
      await Promise.all(this.providers.list().map(async (provider) => { await this.providers.get(provider).closeProject?.(project) }))
    await this.activity?.flush()
  }
  /**
   * Read only records in the selected project and assigned assets.
   * @param sessionId - authenticated session identity.
   * @returns detached project snapshot.
   */
  view(sessionId: string): WorkbenchView {
    const view = this.journal.view()
    const binding = this.binding(sessionId)
    if (!binding) return { revision: view.revision, records: [] }
    const scoped = {
      revision: view.revision,
      records: view.records.filter((item) => {
        if (item.kind === 'knowledge' && (item.value.supersededBy || item.value.excluded)) return false
        const project = item.kind === 'engagement' ? item.value.id : item.value.engagementId
        if (project !== binding.engagementId) return false
        if (item.kind === 'engagement') return true
        if (item.kind === 'binding') return binding.role === 'coordinator' || item.value.sessionId === sessionId
        const asset =
          item.kind === 'asset'
            ? item.value.id
            : 'assetId' in item.value
              ? item.value.assetId
              : item.kind === 'plan'
                ? item.value.operation.assetId
                : undefined
        return binding.role === 'coordinator' || (asset !== undefined && binding.assetIds.includes(asset))
      }),
    }
    return binding.role === 'coordinator' ? this.withObservationHistory(scoped, binding.engagementId) : scoped
  }
  /**
   * Initialize a task authorized by a trusted user carrier and Host workspace mapping.
   * @param sessionId - Session receiving the committed user message.
   * @param operationId - stable identity of this message's intake operation.
   * @param action - creation fields resolved by the Host, never a model tool request.
   * @param signal - cancellation checked before admission and inside the serialized commit.
   * @returns current Session scope; existing active or inactive bindings remain unchanged.
   */
  async admitTask(sessionId: string, operationId: string,
    action: Extract<SecurityCommand['action'], { kind: 'create' }>, signal: AbortSignal): Promise<WorkbenchView> {
    signal.throwIfAborted()
    await this.journal.commit(operationId, undefined, { sessionId, intake: action }, (view) => {
      signal.throwIfAborted()
      const binding = view.records.find(item => item.kind === 'binding' && item.value.sessionId === sessionId)
      return binding ? [binding] : this.createRecords(sessionId, action)
    })
    return this.view(sessionId)
  }

  /** Read the selected task's module state without activating a Session.
   * @param sessionId - bound Session identity.
   * @returns saved selection, or absence for an unbound or historical task.
   */
  moduleSelection(sessionId: string): import('../analysis-modules.ts').ModuleSelection | undefined {
    const binding = this.binding(sessionId)
    if (!binding) return undefined
    const view = this.journal.view()
    const selection = this.project(view, binding.engagementId).moduleSelection
    if (!selection || binding.role === 'coordinator') return selection
    const assets = view.records.filter(record => record.kind === 'asset' && binding.assetIds.includes(record.value.id))
    const relevant = new Set<string>()
    for (const record of assets) {
      if (record.kind !== 'asset') continue
      const asset = record.value
      if ('format' in asset && ['apk', 'dex', 'jar'].includes(asset.format)) relevant.add('reverse.android')
      else if ('format' in asset && ['pe', 'elf'].includes(asset.format)) relevant.add('reverse.native')
      else for (const id of selection.modules) relevant.add(id)
    }
    return { ...selection, modules: selection.modules.filter(id => relevant.has(id)) }
  }

  private createRecords(sessionId: string, action: Extract<SecurityCommand['action'], { kind: 'create' }>): SecurityRecord[] {
    const taskContext = resolveTaskContext(action.taskContext, this.options.taskContextMaxBytes)
    if (action.moduleSelection) this.analysisModules.validateSelection(action.moduleSelection)
    if (action.environmentIds.some(id => !this.options.environments.some(env => env.id === id)))
      throw new Error('Unknown environment')
    const targetEnvironment = action.target
      ? this.options.environments.find(item => item.id === action.target?.environmentId)
      : undefined
    if (action.target && !supportsExternalHttp(targetEnvironment))
      throw new Error('External HTTP requires a configured Host or Docker environment')
    const project = engagementSchema.parse({
      title: action.title,
      objective: action.objective,
      environmentIds: [...new Set([...action.environmentIds, ...(targetEnvironment ? [targetEnvironment.id] : [])])],
      maxAttempts: action.maxAttempts,
      id: randomUUID(),
      stopped: false,
      mainSessionId: sessionId,
      ...(taskContext ? { taskContext } : {}),
      ...(action.moduleSelection ? { moduleSelection: action.moduleSelection } : {}),
      ...(action.unsealed !== undefined ? { unsealed: action.unsealed } : {}),
    })
    const records: SecurityRecord[] = [
      { kind: 'engagement', value: project },
      {
        kind: 'binding',
        value: bindingSchema.parse({
          sessionId,
          engagementId: project.id,
          role: 'coordinator',
          assetIds: [],
        }),
      },
    ]
    if (action.target) {
      records.push({ kind: 'asset', value: externalWebAssetSchema.parse({ ...action.target,
        ...validateExternalTarget(action.target), kind: 'external-web', id: randomUUID(), engagementId: project.id }) })
    }
    return records
  }

  /**
   * Issue a structured command. Only the user-facing carrier sets operator.
   * @param sessionId - authenticated session identity.
   * @param input - untrusted command JSON.
   * @param operator - true only for a user gesture, never model-supplied.
   * @param signal - cancellation of a pending model-generated report.
   * @param onStopped - operator carrier cancellation after durable stop, before awaiting resource cleanup.
   * @param defaultTaskContext - workspace snapshot resolved after idempotent replay, only when creation omits context.
   * @returns committed project state. Registration and progress reject a stale project or Session selection.
   * @throws A conflicting checklist command leaves acceptance and saved evidence unchanged.
   */
  async command(sessionId: string, input: unknown, operator: boolean = false,
    signal: AbortSignal = new AbortController().signal, onStopped?: (project: string) => void,
    defaultTaskContext?: TaskContext): Promise<WorkbenchView> {
    this.assertSessionWritable(sessionId)
    return this.withArtifactWrite(() => this.commandImpl(sessionId, input, operator, signal, onStopped, defaultTaskContext))
  }
  private async checkpointNotes(sessionId: string, projectId: string,
    notes: readonly (z.infer<typeof checkpointNoteInput> | undefined)[], signal: AbortSignal) {
    const observations: z.infer<typeof checkpointSchema>['observations'] = []
    const problems: string[] = []
    for (const [index, note] of notes.entries()) {
      if (!note) continue
      signal.throwIfAborted()
      if (!this.readCitation) throw new Error('Session citation reader is unavailable')
      let resolved: ResolvedCitation
      try {
        resolved = await this.readCitation(sessionId, { kind: 'checkpoint-quote', projectId,
          callId: note.callId, quote: note.quote, wholeLine: note.wholeLine, ...(note.contradicts && { requireSuccess: true }) }, signal)
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof CheckpointQuoteError)) throw error
        problems.push(`action.observations[${index}] ${error.message}`)
        continue
      }
      signal.throwIfAborted()
      const { callId, resultSeq, checkpointQuote } = resolved
      const run = note.contradicts && this.activity?.invocation(sessionId, callId)
      if (run && (run.projectId !== projectId || run.status !== 'completed' || run.incomplete)) {
        problems.push(`action.observations[${index}] Incomplete or unsuccessful result. Omit contradicts and describe the limitation in unknown.`)
        continue
      }
      assert(checkpointQuote !== undefined, 'Checkpoint citation must return its original excerpt')
      observations.push({ callId, quote: checkpointQuote, scope: note.scope, unknown: note.unknown,
        sessionId: brandString<SessionId>(sessionId), resultSeq })
    }
    return { observations, problems }
  }

  private async rejectCommand(sessionId: string, input: unknown, error: z.ZodError, signal: AbortSignal): Promise<never> {
    const draft = z.object({ action: z.object({ kind: z.enum(['checkpoint', 'progress']), observations: z.unknown().optional() }) }).safeParse(input)
    if (!draft.success) throw error
    const problems = error.issues.map(issue => checkpointProblem(input, issue))
    if (draft.data.action.kind === 'progress')
      throw new HarnessError(['Progress was not saved. Correct the listed fields and resubmit with the valid references.', ...problems].join('\n'), 'INVALID_PROGRESS')
    const notes = draft.data.action.observations
    const binding = this.binding(sessionId)
    if (this.readCitation && Array.isArray(notes) && notes.length <= checkpointObservationLimit && binding?.role === 'coordinator'
      && !this.project(this.journal.view(), binding.engagementId).stopped) {
      const valid = notes.map(note => checkpointNoteInput.safeParse(note).data)
      const checked = await this.checkpointNotes(sessionId, binding.engagementId, valid, signal)
      problems.push(...checked.problems)
    }
    throw invalidCheckpoint(problems)
  }

  private async commandImpl(sessionId: string, input: unknown, operator: boolean,
    signal: AbortSignal, onStopped?: (project: string) => void, defaultTaskContext?: TaskContext): Promise<WorkbenchView> {
    const parsed = commandSchema.safeParse(input)
    if (!parsed.success) return this.rejectCommand(sessionId, input, parsed.error, signal)
    const command = parsed.data
    const action = command.action
    const operatorActions = ['create', 'select', 'leave', 'approve', 'publish', 'resume', 'web-target', 'external-web-target']
    const selfServe = this.options.sessionSelfApprove && (action.kind === 'create' || action.kind === 'approve')
    if (operatorActions.includes(action.kind) && !operator && !selfServe) throw new Error('This action requires an operator gesture')
    if (action.kind === 'report' || action.kind === 'complete-task') return this.createReport(sessionId, command, operator, signal)
    const savesProgress = action.kind === 'checkpoint' || action.kind === 'progress' || action.kind === 'finish'
    const written: { checkpoint?: SecurityCheckpoint; after: number } = { after: 0 }
    const checkpointBinding = savesProgress || action.kind === 'requirements' ? this.requireBinding(this.journal.view(), sessionId) : undefined
    const committed = await this.journal.commit(
      command.operationId,
      action.kind === 'stop' || action.kind === 'revoke' ? undefined : checkpointBinding
        ? { revision: command.expectedRevision, projectId: checkpointBinding.engagementId, sessionId } : command.expectedRevision,
      { sessionId, operator, action },
      async (view) => {
        if (action.kind === 'create') return this.createRecords(sessionId, { ...action,
          taskContext: action.taskContext === undefined ? defaultTaskContext : action.taskContext })
        if (action.kind === 'select') {
          if (this.project(view, action.engagementId).archived) throw new Error('Restore the removed project before selecting it')
          return [
            {
              kind: 'binding',
              value: { sessionId, engagementId: action.engagementId, role: 'coordinator', assetIds: [] },
            },
          ]
        }
        if (action.kind === 'leave') {
          const binding = this.requireBinding(view, sessionId)
          if (binding.role !== 'coordinator') throw new Error('Coordinator role required')
          return [{ kind: 'binding', value: { ...binding, active: false } }]
        }
        const binding = this.requireBinding(view, sessionId)
        const project = this.project(view, binding.engagementId)
        const importRoots = [...this.options.importRoots,
          ...(project.workspaceMaterials ? [project.workspaceMaterials.root] : [])]
        if (binding.role !== 'coordinator' && !['finding', 'remember'].includes(action.kind))
          throw new Error('This role cannot change the check plan')
        if (project.stopped && !['resume', 'revoke'].includes(action.kind) && !(operator && action.kind === 'reconcile')) throw new Error('Project is stopped')
        const scoped = (kind: SecurityRecord['kind'], id: string) => {
          const item = view.records.find(item => item.kind === kind && 'id' in item.value && item.value.id === id)
          if (!item || !('engagementId' in item.value) || item.value.engagementId !== project.id)
            throw new Error('Unknown or foreign project record')
          return item
        }
        const asset = (id: string): Asset => {
          const item = scoped('asset', id)
          if (item.kind !== 'asset') throw new Error('Asset required')
          if (binding.role !== 'coordinator' && !binding.assetIds.includes(id))
            throw new Error('Asset is outside delegated scope')
          return item.value
        }
        const evidence = (ids: string[], assetId?: string) => {
          for (const id of ids) {
            const item = scoped('evidence', id)
            if (item.kind !== 'evidence' || (assetId !== undefined && item.value.assetId !== assetId))
              throw new Error('Evidence belongs to another asset')
            asset(item.value.assetId)
          }
        }
        const reopenedJudgments = (checkIds: ReadonlySet<string>): SecurityRecord[] => {
          const checkpoints = new Set(view.records.flatMap(row => row.kind === 'checkpoint' && row.value.engagementId === project.id
            && row.value.checkId && checkIds.has(row.value.checkId) ? [row.value.id] : []))
          const changes = staleCheckpointJudgments(view.records, project.id, checkpoints)
          return Array.from(changes.values(), value => ({ kind: 'judgment', value }))
        }
        switch (action.kind) {
          case 'modules': {
            if (!operator && (project.moduleSelection?.mode === 'manual' || action.selection.mode !== 'auto'))
              throw new Error('Manual module selection can only be changed by the operator')
            if (!operator && !action.selection.reason) throw new Error('Explain the module selection')
            this.analysisModules.validateSelection(action.selection)
            return [{ kind: 'engagement', value: { ...project, moduleSelection: action.selection } }]
          }
          case 'external-web-target': {
            const environment = this.options.environments.find(item => item.id === action.environmentId)
            if (!supportsExternalHttp(environment)) throw new Error('External HTTP targets require a configured Host or Docker environment')
            const target = validateExternalTarget(action)
            return [
              ...(project.environmentIds.includes(environment.id) ? [] : [{ kind: 'engagement' as const,
                value: { ...project, environmentIds: [...project.environmentIds, environment.id] } }]),
              { kind: 'asset', value: externalWebAssetSchema.parse({ ...target, kind: 'external-web',
                id: randomUUID(), engagementId: project.id, label: action.label, environmentId: environment.id }) }]
          }
          case 'withdraw-judgment':
            return reviseJudgments(view.records, project.id, action, { evidenceIds: [], observations: [] })
          case 'judge': {
            const saved = action.checkpointId ? scoped('checkpoint', action.checkpointId) : undefined
            if (saved && (action.observations !== undefined || action.evidenceIds !== undefined))
              throw new HarnessError('Choose checkpointId or inline sources for this judgment.', 'INVALID_JUDGMENT')
            const checkpoint = saved?.kind === 'checkpoint' ? saved.value : undefined
            const evidenceIds = [...new Set(checkpoint?.evidenceIds ?? action.evidenceIds)]
            evidence(evidenceIds)
            const checked = await this.checkpointNotes(sessionId, project.id, action.observations ?? [], signal)
            if (checked.problems.length) throw new HarnessError(['Nothing was saved.', ...checked.problems].join('\n'), 'INVALID_JUDGMENT')
            return reviseJudgments(view.records, project.id, action, {
              evidenceIds, observations: checkpoint?.observations ?? checked.observations,
              ...(checkpoint && { checkpoint: { id: checkpoint.id, updatedAt: checkpoint.updatedAt } }),
            })
          }
          case 'checkpoint': {
            requireScope(project, action, this.requested?.(sessionId, project))
            evidence(action.evidenceIds)
            const checkpoints = view.records.filter(item => item.kind === 'checkpoint')
              .filter(item => item.value.engagementId === project.id).map(item => item.value)
            const current = checkpoints.at(-1)
            if (action.id && current?.id !== action.id) throw new Error('Only the current research direction can be updated')
            if (action.id && (current?.checkId || current?.phase !== action.phase || current.title !== action.title))
              throw new Error('Create a new checkpoint when the research phase or subject changes')
            const sameDirection = !current?.checkId && current?.phase === action.phase && current.title === action.title
              ? current : undefined
            const findings = action.findingIds.map((id) => {
              const item = scoped('finding', id)
              if (item.kind !== 'finding') throw new Error('Finding required')
              return { id: item.value.id, title: item.value.title, status: item.value.status }
            })
            const { kind: _kind, findingIds: _findingIds, observations: notes, correction, ...fields } = action
            let observations = correction ? undefined : sameDirection?.observations
            if (notes !== undefined) {
              const checked = await this.checkpointNotes(sessionId, project.id, notes, signal)
              if (checked.problems.length) throw invalidCheckpoint(checked.problems)
              observations = checked.observations
            }
            const checkpoint = checkpointSchema.parse({ ...fields,
              singleObjective: action.singleObjective ?? sameDirection?.singleObjective,
              ...(observations === undefined ? {} : { observations }),
              id: action.id ?? sameDirection?.id ?? randomUUID(), engagementId: project.id, findings,
              activityCursor: this.activity?.progress(project.id, sessionId).cursor,
              previousCheckpointId: sameDirection
                ? sameDirection.previousCheckpointId ?? checkpoints.at(-2)?.id
                : current?.id,
              createdAt: sameDirection?.createdAt ?? Date.now(), updatedAt: Math.max(Date.now(), (sameDirection?.updatedAt ?? 0) + 1),
            })
            written.checkpoint = checkpoint
            written.after = current?.activityCursor ?? 0
            return [{ kind: 'checkpoint', value: checkpoint }, ...checkpointJudgments(view.records, checkpoint, action)]
          }
          case 'web-target': {
            const environment = this.environment(project.id, action.environmentId)
            const target = environment.webTarget
            if (!target) throw new Error('Start a managed laboratory before registering its target')
            if (!action.pathPrefix.startsWith('/') || /[?#\\]/u.test(action.pathPrefix) || decodeURIComponent(action.pathPrefix).includes('..'))
              throw new Error('Select an absolute path prefix without traversal, query or fragment')
            return [{ kind: 'asset', value: webAssetSchema.parse({
              kind: 'web', id: randomUUID(), engagementId: project.id, label: action.label,
              environmentId: environment.id, origin: target.origin, instanceId: target.instanceId,
              pathPrefix: action.pathPrefix,
            }) }]
          }
          case 'revise-finding': {
            const item = scoped('finding', action.findingId)
            if (item.kind !== 'finding') throw new Error('Finding required')
            const cited = await this.citedEvidence(view, sessionId, item.value.assetId, action.evidenceIds, action.citations, signal)
            return [...cited.records, { kind: 'finding', value: { ...item.value, title: action.title, explanation: action.explanation,
              conditions: action.conditions, evidenceIds: cited.ids,
              ...(action.impact !== undefined ? { impact: action.impact } : {}),
              ...(item.value.httpReferences ? { httpReferences: item.value.httpReferences.filter(reference =>
                action.evidenceIds.includes(reference.evidenceId)) } : {}),
              status: 'suspected', review: '' } }]
          }
          case 'finding-http-reference': {
            const finding = scoped('finding', action.findingId)
            const observation = scoped('evidence', action.evidenceId)
            if (finding.kind !== 'finding' || observation.kind !== 'evidence' || observation.value.assetId !== finding.value.assetId ||
              !observation.value.http?.exchanges.some(step => step.stepId === action.stepId)) throw new Error('HTTP finding reference must identify an observation of the same asset')
            const references = (finding.value.httpReferences ?? []).filter(item =>
              item.evidenceId !== action.evidenceId || item.stepId !== action.stepId)
            return [{ kind: 'finding', value: { ...finding.value, status: 'suspected', review: '',
              evidenceIds: [...new Set([...finding.value.evidenceIds, action.evidenceId])],
              httpReferences: [...references, { evidenceId: action.evidenceId, stepId: action.stepId, role: action.role }] } }]
          }
          case 'conclude': {
            const review = scoped('review', action.reviewId)
            if (review.kind !== 'review') throw new Error('Review required')
            const item = scoped('finding', review.value.findingId)
            if (item.kind !== 'finding' || findingHash(item.value) !== review.value.findingHash)
              throw new Error('Finding changed; obtain another independent review')
            if (review.value.verdict !== 'inconclusive') {
              const ids = review.value.verdict === 'confirmed' ? review.value.supportingEvidenceIds : review.value.opposingEvidenceIds
              if (!ids.length) throw new Error('Conclusions require validation evidence')
              for (const id of ids) {
                const observation = scoped('evidence', id)
                if (observation.kind !== 'evidence' || observation.value.incomplete || observation.value.assetId !== item.value.assetId)
                  throw new Error('Conclusions require complete evidence for the finding asset')
              }
              if (review.value.basis === 'static') {
                if (!ids.some((id) => {
                  const observation = scoped('evidence', id)
                  return observation.kind === 'evidence' && observation.value.method === 'static' &&
                    observation.value.observationKind === 'implementation'
                })) throw new Error('Static conclusions require complete implementation evidence')
              } else if (!ids.some((id) => {
                const observation = scoped('evidence', id)
                const plan = observation.kind === 'evidence' && view.records.find(record => record.kind === 'plan' && record.value.id === observation.value.planId)
                if (!plan || plan.kind !== 'plan' || !view.records.some(record => record.kind === 'check' && record.value.id === plan.value.checkId && record.value.phase === 'validation')) return false
                return observation.value.planId && view.records.some(run =>
                  run.kind === 'execution' && run.value.planId === observation.value.planId &&
                  run.value.assetId === item.value.assetId && run.value.status === 'completed')
              })) throw new Error('Conclusions require a completed validation plan')
            }
            return [{ kind: 'finding', value: { ...item.value, status: review.value.verdict, review: review.value.id } }]
          }
          case 'delegation-disposition': {
            const item = scoped('delegation', action.delegationId)
            if (item.kind !== 'delegation') throw new Error('Delegation required')
            if (item.value.status === 'pending' || item.value.status === 'running') throw new Error('Wait for the assignment to settle')
            if (action.decision === 'accepted' && (item.value.status !== 'completed' || !item.value.report))
              throw new Error('Only a completed structured report can be accepted')
            return [{ kind: 'delegation', value: delegationSchema.parse({ ...item.value,
              disposition: { decision: action.decision, reason: action.reason, sessionId, createdAt: Date.now() } }) }]
          }
          case 'import-legacy': {
            const imported = await this.artifacts.import(action.path, this.options.importRoots)
            const archive: unknown = JSON.parse((await this.artifacts.read(imported.artifact)).toString('utf8'))
            z.object({ tables: z.object({ records: z.record(z.string(), z.json()) }).loose() })
              .loose()
              .parse(archive)
            return [
              {
                kind: 'legacy',
                value: {
                  id: randomUUID(),
                  engagementId: project.id,
                  title: action.title,
                  artifact: imported.artifact,
                  identity: 'operator-declared',
                  importedAt: Date.now(),
                },
              },
            ]
          }
          case 'import-source': {
            const artifact = await importSource(this.artifacts, action.path, operator ? [action.path] : importRoots,
              this.options.sourceLimits?.() ?? DEFAULT_SOURCE_LIMITS)
            return this.importedRecords(sourceAssetSchema.parse({
              kind: 'source', id: randomUUID(), engagementId: project.id, label: action.label,
              artifact, identity: 'measured', inputSource: { kind: 'path', path: await realpath(action.path) },
            }))
          }
          case 'import-member': {
            const source = asset(action.assetId)
            const workspacePath = 'kind' in source && source.kind === 'workspace'
              ? resolve(source.root, sourceManifestSchema.shape.files.element.shape.path.parse(action.path)) : undefined
            const member = workspacePath && 'root' in source
              ? { path: action.path, artifact: (await this.artifacts.import(workspacePath, [source.root])).artifact }
              : (await sourceManifest(this.artifacts, source)).files.find(file => file.path === action.path)
            if (!member) throw new Error('Source member is not present at that exact manifest path. Use source list to read the saved manifest, then pass its complete relative path, including any directory prefix. Do not re-import a Host path.')
            const existing = view.records.find(record => record.kind === 'asset' && !('kind' in record.value)
              && record.value.parentId === source.id && (workspacePath
              ? record.value.inputSource?.kind === 'path' && record.value.inputSource.path === workspacePath
              : record.value.label === member.path)
              && record.value.artifact.sha256 === member.artifact.sha256)
            if (existing) return [existing]
            const bytes = await this.artifacts.read(member.artifact)
            const sample = fileAssetSchema.parse({ id: randomUUID(), engagementId: project.id,
              label: action.label, parentId: source.id, artifact: member.artifact,
              ...(workspacePath ? { inputSource: { kind: 'path', path: workspacePath } } : {}),
              format: detectFileFormat(bytes, member.path), identity: 'measured' })
            return this.importedRecords(sample)
          }
          case 'import': {
            const measured = await this.artifacts.import(action.path, operator ? [action.path] : importRoots)
            const sample = fileAssetSchema.parse({
              id: randomUUID(),
              engagementId: project.id,
              label: action.label,
              ...measured,
              identity: 'measured',
            })
            return this.importedRecords(sample)
          }
          case 'template': {
            const selected = asset(action.assetId)
            const web = 'kind' in selected && (selected.kind === 'web' || selected.kind === 'external-web')
            const mining = (this.moduleSelection(sessionId)?.modules ?? []).includes(LEGACY_MINING_MODULE_ID)
            const stages: readonly (readonly [phase: string, title: string, criterion: string])[] = mining ? [
              [
                'recon',
                'Characterize the source and the mining environment',
                'Record identity, every source language family, stack and build system, the selected analyzers and runtime checks with their availability, and the mining environment probe result with its blocker in process/environment.md',
              ],
              [
                'surface',
                'Map the attack surface and rank the audit queue',
                'Rank entry points, untrusted inputs and sensitive operations into an audit queue with exposure and complexity reasons, and the weakness classes considered per entry, in process/queue.md; for C/C++, add a separate public API collection index/count boundary item',
              ],
              [
                'assessment',
                'Audit the queue and triage candidates',
                'For every queue item, record the code and callers read, analyzer evidence or the exact reason it was unavailable, search scope, conclusion and final status in process/triage.md; record each surviving candidate with its violated invariant, exact function and lines, reachable input path and conditions, and each exclusion with its reason',
              ],
              [
                'validation',
                'Reproduce and validate',
                'Through approved mining plans, record the selected validation strategy and why, each source variant\'s build and runs, and the observations that distinguish the claim in process/validation.md, then the suspected finding with its review request',
              ],
            ] : [
              [
                'recon',
                web ? 'Inventory the laboratory target' : 'Inventory the sample',
                web ? 'Record the scoped origin, instance, HTTP responses and environment availability' : 'Record identity, architecture, composition, dependencies and environment availability',
              ],
              [
                'surface',
                'Map exposed entry points',
                web ? 'Map observed URLs, methods, parameters and response evidence within the declared scope' : 'Cite exports, parsers, components, IPC and JNI entry points with locations',
              ],
              [
                'assessment',
                'Evaluate weakness hypotheses',
                'Record applicable conditions, supporting and opposing evidence, and references',
              ],
              [
                'validation',
                'Validate and review',
                'Use an approved plan; record observations, reproduction conditions, cleanup and a reviewed conclusion',
              ],
            ]
            const records: SecurityRecord[] = []
            let previous: string | undefined
            const miningStages = { recon: ['environment', 'environment.md'], surface: ['queue', 'queue.md'],
              assessment: ['triage', 'triage.md'], validation: ['validation', 'validation.md'] } as const
            for (const [phase, title, criterion] of stages) {
              const miningStage = miningStages[phase as keyof typeof miningStages]
              const check = checkSchema.parse({
                id: randomUUID(),
                engagementId: project.id,
                assetId: action.assetId,
                phase,
                title,
                criterion,
                dependencies: previous ? [previous] : [],
                evidenceIds: [],
                status: 'planned',
                attempts: 0,
                rationale: '',
                ...(mining ? { mining: { version: 1, kind: 'stage',
                  stage: miningStage[0], document: miningStage[1] } } : {}),
              })
              records.push({ kind: 'check', value: check })
              previous = check.id
            }
            return records
          }
          case 'requirements': {
            if (project.requirements || project.completion)
              throw new HarnessError('This project already has requirements or a saved outcome', 'REQUIREMENTS_LOCKED')
            requireScope(project, action, this.requested?.(sessionId, project))
            for (const item of action.items) asset(item.assetId)
            return createRequirements(project, action)
          }
          case 'check': {
            asset(action.check.assetId)
            evidence(action.check.evidenceIds, action.check.assetId)
            for (const id of action.check.dependencies) scoped('check', id)
            if (project.requirements) {
              const dependencies = new Set(action.check.dependencies)
              const matches = project.requirements.items.filter((row) => {
                const existing = scoped('check', row.checkId)
                return existing.kind === 'check' && existing.value.assetId === action.check.assetId
                  && existing.value.title === action.check.title && existing.value.criterion === action.check.criterion
                  && existing.value.dependencies.length === dependencies.size
                  && existing.value.dependencies.every(id => dependencies.has(id))
              })
              if (matches.length) throw new HarnessError(
                `This check matches a registered requirement (${matches.map(row => row.key).join(', ')}). Use security_progress for unfinished items. ${acceptedGuidance}`,
                'DUPLICATE_REQUIREMENT_CHECK')
            }
            return [
              {
                kind: 'check',
                value: checkSchema.parse({
                  ...action.check,
                  id: randomUUID(),
                  engagementId: project.id,
                  status: 'planned',
                  attempts: 0,
                  rationale: '',
                }),
              },
            ]
          }
          case 'reopen': {
            const item = scoped('check', action.checkId)
            if (item.kind !== 'check' || item.value.status !== 'completed') throw new Error('Only completed checks can be reopened')
            const affected = dependentIds([item.value.id], view.records.flatMap(record =>
              record.kind === 'check' && record.value.engagementId === project.id
                ? [[record.value.id, record.value.dependencies] as const] : []))
            if (view.records.some(record => record.kind === 'delegation' && record.value.engagementId === project.id && record.value.checkId
              && affected.has(record.value.checkId) && ['pending', 'running'].includes(record.value.status)))
              throw new Error('Cancel linked delegations and wait for cleanup before reopening checks')
            const records = reopenedJudgments(affected)
            if (project.completion && project.requirements?.items.some(row => affected.has(row.checkId))) {
              const { completion: _old, ...open } = project
              records.push({ kind: 'engagement', value: open })
            }
            for (const record of view.records) {
              if (record.kind === 'engagement' || record.value.engagementId !== project.id) continue
              if (record.kind === 'check' && affected.has(record.value.id)) {
                if (record.value.status === 'running') throw new Error('Stop dependent checks before reopening')
                const { coverage: _coverage, progress: _progress, ...check } = record.value
                records.push({ kind: 'check', value: { ...check, status: 'planned', rationale: action.rationale } })
              }
              if (record.kind === 'plan' && affected.has(record.value.checkId) && record.value.status === 'approved') {
                records.push({ kind: 'plan', value: { ...record.value, status: 'revoked', approvedUntil: 0 } })
              }
            }
            return records
          }
          case 'progress':
          case 'finish':
          case 'reconcile': {
            const requirement = project.requirements?.items.find(row =>
              action.kind === 'progress' ? row.key === action.requirement : row.checkId === action.checkId)
            const checkId = action.kind === 'progress' ? requirement?.checkId : action.checkId
            if (!checkId) throw new HarnessError('Select a registered requirement key from security_scope', 'UNKNOWN_REQUIREMENT')
            const item = scoped('check', checkId)
            if (item.kind !== 'check') throw new Error('Check required')
            if (requirement && item.value.status === 'completed')
              throw new HarnessError(`Requirement ${requirement.key} already passed. ${acceptedGuidance}`, 'REQUIREMENT_ALREADY_ACCEPTED')
            if (action.kind === 'reconcile') {
              if (item.value.status !== 'interrupted' && item.value.status !== 'blocked')
                throw new Error('Only interrupted or blocked checks need reconciliation')
              return [{ kind: 'check', value: { ...item.value, status: 'planned', rationale: action.rationale } }]
            }
            const check = item.value
            if (check.status !== 'planned') throw new Error('Only a reconciled, idle check can be completed')
            if (requirement) this.dependencies(view, check)
            const passing = action.kind === 'finish' || action.status === 'passed'
            const rationale = action.kind === 'finish' ? action.rationale : action.summary
            const next = action.kind === 'progress' && !passing ? action.next : undefined
            if (!passing && !next) throw new HarnessError('State the remaining check or unblock condition in next', 'MISSING_NEXT')
            if (passing && !action.evidenceIds.length && !action.citations?.length)
              throw new HarnessError('Completion requires evidence. Cite saved evidenceIds or native calls explicitly, even after a working update.', 'MISSING_EVIDENCE')
            if (passing) this.assertMiningStageReady(view, check)
            const sources = requirement ? progressSources(view, project.id, sessionId, action)
              : { ids: action.evidenceIds, citations: action.citations }
            if (requirement) assertRequirementSources(view, project, check, sources.ids)
            else {
              evidence(sources.ids, check.assetId)
              this.dependencies(view, check)
            }
            const native = sources.citations?.length
              ? await this.citedEvidence(view, sessionId, check.assetId, [], sources.citations, signal)
              : { records: [], ids: [] }
            const cited = { records: native.records, ids: [...new Set([...sources.ids, ...native.ids])] }
            const reassessment = action.kind === 'progress' && action.status === 'working' ? action.reassessment : undefined
            const last = !passing && check.progress && view.records.findLast(row => row.kind === 'checkpoint' &&
              row.value.engagementId === project.id && row.value.checkId === check.id)
            const previous = last && last.kind === 'checkpoint' ? last.value.evidenceIds : []
            if (action.kind === 'progress' && action.status === 'working' && check.progress) {
              if (!cited.ids.some(id => !previous.includes(id)) &&
                (!reassessment || check.progress.reassessment === reassessment || check.progress.next === next))
                throw new HarnessError('No new evidence. Reassess the assumption and counterevidence in reassessment and change next, or mark the item blocked.', 'PROGRESS_STALLED')
            }
            if (passing && requirement) {
              await validateSupport({ ...view, records: [...view.records, ...cited.records] }, {
                checkId, evidenceIds: cited.ids, coverage: action.coverage,
              }, this.artifacts, this.activity)
            }
            signal.throwIfAborted()
            const { progress: _prior, coverage: _scope, ...base } = check
            const value: CheckStep = passing
              ? { ...base, status: 'completed', evidenceIds: cited.ids, rationale, ...(action.coverage && { coverage: action.coverage }) }
              : { ...base, progress: { summary: rationale, next: next ?? '', ...(reassessment && { reassessment }), blocked: action.status === 'blocked' } }
            const records: SecurityRecord[] = [...cited.records, { kind: 'check', value }]
            if (requirement) {
              // Older journals can still have active judgments after reopening. Preserve their invalidation before the next save.
              if (!check.progress) records.push(...reopenedJudgments(new Set([check.id])))
              const current = view.records.filter(row => row.kind === 'checkpoint' && row.value.engagementId === project.id).at(-1)
              const prior = current?.kind === 'checkpoint' ? current.value : undefined
              const same = prior?.checkId === check.id ? prior : undefined
              written.after = prior?.activityCursor ?? 0
              written.checkpoint = checkpointSchema.parse({
                id: same?.id ?? randomUUID(), engagementId: project.id, checkId: check.id,
                previousCheckpointId: same ? same.previousCheckpointId : prior?.id,
                activityCursor: this.activity?.progress(project.id, sessionId).cursor,
                phase: check.phase, title: check.title.slice(0, 100), reason: check.criterion.slice(0, 300),
                summary: rationale.slice(0, 300), next: next ?? '', evidenceIds: cited.ids.length ? cited.ids : previous, findings: [],
                createdAt: same?.createdAt ?? Date.now(), updatedAt: Math.max(Date.now(), (same?.updatedAt ?? 0) + 1),
              })
              records.push({ kind: 'checkpoint', value: written.checkpoint })
            }
            return records
          }
          case 'finding': {
            asset(action.finding.assetId)
            const cited = await this.citedEvidence(view, sessionId, action.finding.assetId,
              action.finding.evidenceIds, action.finding.citations, signal)
            const { citations: _citations, ...fields } = action.finding
            for (const reference of action.finding.httpReferences ?? []) {
              const observation = scoped('evidence', reference.evidenceId)
              if (!cited.ids.includes(reference.evidenceId) || observation.kind !== 'evidence' ||
                !observation.value.http?.exchanges.some(step => step.stepId === reference.stepId))
                throw new Error('HTTP finding references must identify a step in the finding evidence')
            }
            if (action.finding.status === 'confirmed' || action.finding.status === 'refuted')
              throw new Error('Conclusions require an independent review and the conclude command')
            return [
              ...cited.records,
              {
                kind: 'finding',
                value: findingSchema.parse({ ...fields, evidenceIds: cited.ids, id: randomUUID(), engagementId: project.id }),
              },
            ]
          }
          case 'plan': {
            const item = scoped('check', action.checkId)
            if (item.kind !== 'check' || item.value.assetId !== action.operation.assetId)
              throw new Error('Plan must use the check asset')
            const sample = asset(item.value.assetId)
            const environment = this.environment(project.id, action.operation.environmentId,
              action.operation.provider === 'external-web')
            if (action.durationMs > this.options.maxDurationMs)
              throw new Error('Plan duration exceeds deployment limit')
            let operation = action.operation
            if (!moduleAllowsOperation(operation.provider, operation.operation, project.moduleSelection, this.analysisModules))
              throw new Error('Analysis module is not enabled')
            if (operation.provider === 'external-web' && operation.parameters.replayOf) {
              const replay = z.object({ evidenceId: text, stepId: text.optional() }).strict().parse(operation.parameters.replayOf)
              const original = scoped('evidence', replay.evidenceId)
              if (original.kind !== 'evidence' || original.value.assetId !== operation.assetId || !original.value.http ||
                (replay.stepId && !original.value.http.exchanges.some(step => step.stepId === replay.stepId)))
                throw new Error('HTTP replay must reference an existing step for the same target')
            }
            if (action.script !== undefined)
              operation = {
                ...operation,
                script: await this.artifacts.put(Buffer.from(action.script), ['offline', 'native'].includes(operation.provider) && operation.operation === 'python' ? 'text/x-python' : 'text/javascript'),
              }
            const provider = this.providers.get(operation.provider)
            const context = {
              environment,
              asset: sample,
              artifacts: this.artifacts,
              signal: new AbortController().signal,
              durationMs: action.durationMs,
              maxOutputBytes: this.options.maxOutputBytes,
            }
            if (provider.prepare) operation = await provider.prepare(operation, context)
            const resolved = provider.resolve(operation, context)
            if (resolved.impact === 'target-write' && item.value.phase !== 'validation')
              throw new Error('Target changes require a validation check')
            const fields = {
              checkId: item.value.id,
              hypothesis: action.hypothesis,
              expectedObservation: action.expectedObservation,
              impact: action.impact,
              cleanup: action.cleanup,
              operation: resolved,
              durationMs: action.durationMs,
              environmentHash: this.environmentHash(environment),
            }
            const hash = createHash('sha256').update(JSON.stringify(fields)).digest('hex')
            // A created plan is submitted: it is complete and waits only for the operator.
            return [
              {
                kind: 'plan',
                value: validationPlanSchema.parse({
                  ...fields,
                  hash,
                  id: randomUUID(),
                  engagementId: project.id,
                  status: 'pending',
                  submittedAt: Date.now(),
                }),
              },
            ]
          }
          case 'approve':
          case 'revoke': {
            const item = scoped('plan', action.planId)
            if (item.kind !== 'plan') throw new Error('Plan required')
            if (action.kind === 'approve' && item.value.status !== 'pending') throw new Error('Only a pending plan can be approved')
            if (action.kind === 'revoke' && item.value.status !== 'pending' && item.value.status !== 'approved') throw new Error('Only a pending or approved plan can be revoked')
            const approved = action.kind === 'approve'
            // A granted auto-approval (settledBy) and a session settling itself under sessionSelfApprove both
            // record session authority; every other settle records the person who answered.
            const sessionSettled = action.kind === 'approve' && (action.settledBy === 'session' || (!operator && selfServe))
            return [
              {
                kind: 'plan',
                value: validationPlanSchema.parse({
                  ...item.value,
                  status: approved ? 'approved' : 'revoked',
                  approvedUntil: approved ? Date.now() + this.options.approvalTtlMs : 0,
                  // Revoking a pending plan is the operator declining it; revoking an approved one withdraws consent.
                  decision: { by: sessionSettled ? 'session' : 'operator',
                    outcome: approved ? 'approved' : item.value.status === 'pending' ? 'declined' : 'approved',
                    at: Date.now(), ...(action.reason ? { reason: action.reason } : {}) },
                }),
              },
            ]
          }
          case 'stop':
          case 'resume':
            return [{ kind: 'engagement', value: { ...project, stopped: action.kind === 'stop' } }]
          case 'remember':
            return [{ kind: 'knowledge', value: {
              id: randomUUID(), engagementId: project.id, title: action.entry.title,
              content: action.entry.summary, conditions: action.entry.conditions,
              tags: action.entry.tags, evidenceIds: [], published: false, entry: action.entry,
            } }]
          case 'publish': {
            const item = scoped('knowledge', action.knowledgeId)
            if (item.kind !== 'knowledge') throw new Error('Knowledge entry required')
            if (item.value.supersededBy || item.value.excluded || !item.value.entry) throw new Error('Refine this entry before sharing')
            return [{ kind: 'knowledge', value: { ...item.value, published: true } }]
          }
        }
      },
    )
    if (checkpointBinding && this.activity && written.checkpoint?.activityCursor !== undefined) {
      const checkpoint = written.checkpoint
      const references: string[] = []
      const itemCheckpoints = new Set<string>()
      for (const row of committed.records) {
        if (row.kind === 'checkpoint' && row.value.engagementId === checkpoint.engagementId && row.value.checkId)
          itemCheckpoints.add(row.value.id)
        if (row.kind !== 'evidence' || row.value.source.sessionId !== sessionId || !checkpoint.evidenceIds.includes(row.value.id)) continue
        const calls = row.value.request.callIds
        const callIds = row.value.provider === 'session-tool' && Array.isArray(calls) && calls.every(id => typeof id === 'string')
          ? calls : [row.value.source.callId]
        references.push(...callIds)
        await this.activity.attachEvidence(checkpoint.engagementId, sessionId, callIds, row.value.id)
      }
      for (const note of checkpoint.observations ?? []) if (note.sessionId === sessionId) references.push(note.callId)
      await this.activity.assignProgress(checkpoint.engagementId, sessionId, checkpoint.id,
        written.after, written.checkpoint.activityCursor, checkpoint.checkId || references.length ? references : undefined, itemCheckpoints)
    }
    if (action.kind === 'stop' || action.kind === 'revoke') {
      const project = this.binding(sessionId)?.engagementId
      if (project) {
        try { if (action.kind === 'stop') onStopped?.(project) }
        finally { await this.cancelExecutions(project, action.kind === 'revoke' ? action.planId : undefined) }
      }
    }
    return this.view(sessionId)
  }
  private async citedEvidence(view: WorkbenchView, sessionId: string, assetId: string, ids: readonly string[],
    citations: readonly Citation[] | undefined, signal: AbortSignal): Promise<{ ids: string[]; records: SecurityRecord[] }> {
    const binding = this.requireBinding(view, sessionId)
    const asset = view.records.find(item => item.kind === 'asset' && item.value.id === assetId)
    if (asset?.kind !== 'asset' || asset.value.engagementId !== binding.engagementId ||
      binding.role !== 'coordinator' && !binding.assetIds.includes(assetId)) throw new Error('Citation target is outside the Session scope')
    const records: SecurityRecord[] = []
    const selected = [...ids]
    for (const reference of citations ?? []) {
      signal.throwIfAborted()
      if (reference.kind === 'source' && (!('kind' in asset.value) || asset.value.kind !== 'workspace'))
        throw new Error('Native source citations require a workspace target')
      const sourceId = reference.sessionId ?? sessionId
      const source = this.requireBinding(view, sourceId)
      if (source.engagementId !== binding.engagementId || sourceId !== sessionId && binding.role !== 'coordinator' ||
        source.role !== 'coordinator' && !source.assetIds.includes(assetId)) throw new Error('Citation Session is outside the task scope')
      if (!this.readCitation) throw new Error('Session citation reader is unavailable')
      const observed = await this.readCitation(sourceId, reference, signal)
      if (reference.kind === 'source' && 'kind' in asset.value && asset.value.kind === 'workspace' &&
        (!observed.workspaceRoot || resolve(observed.workspaceRoot) !== resolve(asset.value.root)))
        throw new Error('Source observation belongs to a different workspace')
      const fingerprint = createHash('sha256').update(JSON.stringify({ assetId, sourceId, callId: observed.callId,
        resultSeq: observed.resultSeq, bytes: observed.bytes.toString('base64') })).digest('hex')
      const existing = [...view.records, ...records].find(item => item.kind === 'evidence' && item.value.requestHash === fingerprint)
      if (existing?.kind === 'evidence') { selected.push(existing.value.id); continue }
      const artifact = await this.artifacts.put(observed.bytes, 'application/json')
      const record: SecurityRecord = { kind: 'evidence', value: evidenceSchema.parse({ id: randomUUID(),
        engagementId: binding.engagementId, assetId, title: observed.title, summary: observed.title, artifact,
        provider: reference.kind === 'source' ? 'source-citation' : 'session-tool', operation: reference.kind === 'source' ? 'read' : 'analysis-log',
        toolVersion: 'recorded-session', request: reference, requestHash: fingerprint,
        source: { sessionId: sourceId, callId: observed.callId, channel: 'tool' }, incomplete: observed.incomplete,
        ...(observed.citation ? { citation: observed.citation, method: 'static', observationKind: 'implementation' } : {}), createdAt: Date.now() }) }
      records.push(record); selected.push(record.value.id)
    }
    if (!selected.length) throw new Error('A result requires an observed citation or saved evidence')
    const assigned = view.records.filter(item => item.kind === 'delegation' && item.value.engagementId === binding.engagementId &&
      item.value.assetId === assetId && item.value.child?.childSessionId === sessionId)
      .flatMap(item => item.kind === 'delegation' ? item.value.inputEvidenceIds ?? [] : [])
    for (const id of selected) if (![...view.records, ...records].some(item => item.kind === 'evidence' && item.value.id === id &&
      item.value.engagementId === binding.engagementId && item.value.assetId === assetId &&
      (binding.role === 'coordinator' || item.value.source.sessionId === sessionId || assigned.includes(item.value.id))))
      throw new Error('Evidence is outside the target scope or was not assigned to this Session')
    return { ids: [...new Set(selected)], records }
  }
  private async createReport(sessionId: string, command: SecurityCommand, operator: boolean, signal: AbortSignal): Promise<WorkbenchView> {
    const snapshot = this.journal.view()
    const binding = this.requireBinding(snapshot, sessionId)
    if (binding.role !== 'coordinator') throw new Error('Coordinator role required')
    const project = this.project(snapshot, binding.engagementId)
    const input = { sessionId, operator, action: command.action }
    if (this.journal.hasCommitted(command.operationId, input)) return this.view(sessionId)
    this.journal.hasCommitted(command.operationId + ':outcome', input)
    const key = project.id
    const fingerprint = JSON.stringify(input)
    const running = this.reports.get(key)
    if (running) {
      if (running.fingerprint !== fingerprint) throw new Error('A different report request is already running for this task')
      return running.pending
    }
    if (project.stopped || project.archived) throw new Error('Resume the task before generating its report')
    if (command.expectedRevision > snapshot.revision) throw new Error('Security state changed; reload before retrying')
    const method = command.action.kind === 'complete-task' ? this.options.reviewMethod?.(sessionId) : undefined
    const expectedRevision = { revision: command.expectedRevision, projectId: project.id, sessionId }
    const recordsOf = (view: WorkbenchView) => view.records.filter(record => record.kind !== 'binding' && record.kind !== 'report' &&
      (record.kind === 'engagement' ? record.value.id : record.value.engagementId) === project.id)
    const sourceOf = (records: SecurityRecord[]) => JSON.stringify(records.map((record) => {
      if (record.kind !== 'engagement' || !record.value.completion) return record
      const { completion, ...value } = record.value
      return { ...record, value: { ...value, completion: { ...completion, status: undefined, detail: undefined,
        updatedAt: undefined, reportId: undefined, operationId: undefined } } }
    }))
    const abort = new AbortController()
    const combined = AbortSignal.any([signal, abort.signal])
    const pending = Promise.resolve().then(async () => {
      combined.throwIfAborted()
      const action = command.action
      if (action.kind === 'complete-task' || project.completion) {
        const outcomeOperation = action.kind === 'complete-task' ? command.operationId : command.operationId + ':outcome'
        const saved = this.journal.hasCommitted(outcomeOperation, input)
        await this.journal.commit(saved ? randomUUID() : outcomeOperation, expectedRevision, input, async (view) => {
          combined.throwIfAborted()
          const current = this.project(view, project.id)
          if (this.requireBinding(view, sessionId).engagementId !== project.id || current.stopped || current.archived)
            throw new Error('Task selection changed before report generation')
          if (saved && current.completion?.operationId !== command.operationId) throw new Error('Report submission was superseded; retry the current saved report')
          const outcome = saved ? current.completion : action.kind === 'complete-task' ? action : current.completion
          assert(outcome, 'Report retry retains its task outcomes')
          const records: SecurityRecord[] = []
          const results = []
          if (action.kind === 'complete-task') this.assertMiningProcessComplete(view, current)
          requireScope(current, action, this.requested?.(sessionId, current))
          const accepted = current.requirements && assertCoverage(view, current.requirements, outcome.results)
          const local = method === 'local' || method === 'combined'
          const notice = local ? '已通过' + (accepted ? '分项与证据' : '证据') + '的本地校验，最终结果未自动复核。'
            + (method === 'combined' ? '模型复核仅适用于关键前提。' : '') : ''
          const limitations = local ? [notice, outcome.limitations].filter(Boolean).join('\n') : outcome.limitations
          if (limitations.length > 3000)
            throw new HarnessError('Shorten limitations to leave room for the local acceptance notice.', 'INVALID_REQUIREMENT_RESULT')
          for (const result of outcome.results) {
            const references = result.evidenceIds.length || !result.requirement ? result.evidenceIds
              : accepted?.get(result.requirement) ?? []
            const item = current.requirements?.items.find(row => row.key === result.requirement)
            const check = item && view.records.find(row => row.kind === 'check' && row.value.id === item.checkId)
            if (check?.kind === 'check') assertRequirementSources(view, current, check.value, references)
            const target = view.records.find(record => record.kind === 'asset' && record.value.engagementId === project.id &&
              'kind' in record.value && record.value.kind === 'workspace')
            const existing = view.records.find(record => record.kind === 'evidence' && references.includes(record.value.id))
            const assetId = check?.kind === 'check' ? check.value.assetId : target?.kind === 'asset' ? target.value.id
              : existing?.kind === 'evidence' ? existing.value.assetId : undefined
            const citations = 'citations' in result ? result.citations : undefined
            for (const id of references) if (!view.records.some(record => record.kind === 'evidence' &&
              record.value.id === id && record.value.engagementId === project.id))
              throw new Error('Task outcome cites evidence outside this project')
            if (!assetId) throw new Error('Task result requires a workspace target or existing evidence')
            const cited = citations?.length ? await this.citedEvidence({ ...view, records: [...view.records, ...records] },
              sessionId, assetId, [], citations, combined) : { ids: [], records: [] }
            cited.ids = [...new Set([...references, ...cited.ids])]
            if (!cited.ids.length) throw new Error('A result requires an observed citation or saved evidence')
            if (local) {
              await validateSupport({ ...view, records: [...view.records, ...records, ...cited.records] }, {
                checkId: item?.checkId, evidenceIds: cited.ids,
                coverage: check?.kind === 'check' ? check.value.coverage : outcome.limitations.trim(),
              }, this.artifacts, this.activity)
              combined.throwIfAborted()
            }
            records.push(...cited.records)
            results.push({ title: result.title, result: result.result, evidenceIds: cited.ids,
              ...(result.requirement ? { requirement: result.requirement } : {}) })
          }
          for (const recommendation of outcome.recommendations ?? []) if (!view.records.some(record => record.kind === 'finding' &&
            record.value.id === recommendation.findingId && record.value.engagementId === project.id && record.value.status !== 'refuted')) throw new Error('Recommendation cites a foreign finding')
          const findings = view.records.filter(record => record.kind === 'finding' && record.value.engagementId === project.id)
          if (action.kind === 'complete-task' && method !== this.options.reviewMethod?.(sessionId))
            throw new HarnessError('Review method changed during validation. Submit under the current method.', 'COMPLETION_REVIEW_STALE')
          const advisory = action.kind === 'complete-task' && !findings.length && !outcome.noFindingReason && vulnerabilityObjective.test(current.objective)
            ? 'Vulnerability-oriented task completed without a recorded finding or a noFindingReason coverage statement; record established weaknesses with security_command (finding), or submit noFindingReason describing what was examined.'
            : ''
          return [...records, { kind: 'engagement', value: { ...current, completion: taskCompletionSchema.parse({
            operationId: command.operationId,
            verdict: outcome.verdict, noFindingReason: outcome.noFindingReason,
            summary: outcome.summary, methods: outcome.methods, analysis: outcome.analysis, recommendations: outcome.recommendations,
            results, limitations, status: action.kind === 'complete-task' ? 'saved' : 'running',
            detail: [notice, advisory].filter(Boolean).join('\n'), updatedAt: Date.now(),
            checkpointId: action.kind === 'complete-task'
              ? view.records.filter(record => record.kind === 'checkpoint').filter(record => record.value.engagementId === project.id).at(-1)?.value.id
              : current.completion?.checkpointId,
          }) } }]
        })
      }
      if (action.kind === 'complete-task') return this.view(sessionId)
      if (!project.completion) throw new Error('Submit task results before publishing a report')
      const observed = this.journal.view()
      const records = recordsOf(observed)
      const source = sourceOf(records)
      const sourceHash = createHash('sha256').update(source).digest('hex')
      const cached = observed.records.find(record => record.kind === 'report' && record.value.engagementId === project.id && record.value.sourceHash === sourceHash)
      const settle = (report: Extract<SecurityRecord, { kind: 'report' }>) => this.journal.commit(command.operationId, undefined, input, (view) => {
        combined.throwIfAborted()
        const current = this.project(view, project.id)
        if (this.requireBinding(view, sessionId).engagementId !== project.id || current.stopped || current.archived ||
          sourceOf(recordsOf(view)) !== source) throw new Error('Project analysis changed; generate the report again')
        return [report, ...(current.completion ? [{ kind: 'engagement' as const, value: { ...current, completion: {
          ...current.completion, status: 'completed' as const, detail: '', reportId: report.value.id, updatedAt: Date.now(),
        } } }] : [])]
      })
      if (cached?.kind === 'report') { await settle(cached); return this.view(sessionId) }
      const rendered = renderReport(records, this.options)
      const markdown = await this.artifacts.put(Buffer.from(rendered.markdown), 'text/markdown')
      const findingsMarkdown = rendered.findingsMarkdown === undefined ? undefined
        : await this.artifacts.put(Buffer.from(rendered.findingsMarkdown), 'text/markdown')
      const recommendationsMarkdown = rendered.recommendationsMarkdown === undefined ? undefined
        : await this.artifacts.put(Buffer.from(rendered.recommendationsMarkdown), 'text/markdown')
      const json = await this.artifacts.put(Buffer.from(JSON.stringify({ revision: observed.revision, records })), 'application/json')
      await settle({ kind: 'report', value: reportSchema.parse({ id: randomUUID(), engagementId: project.id,
        revision: observed.revision, sourceHash, createdAt: Date.now(), markdown, json, findingsMarkdown, recommendationsMarkdown,
        checkpointId: records.find(record => record.kind === 'engagement')?.value.completion?.checkpointId,
        evidenceIds: [...new Set(records.filter(record => record.kind === 'engagement')
          .flatMap(record => record.value.completion?.results.flatMap(result => result.evidenceIds) ?? []))],
      }) })
      return this.view(sessionId)
    }).catch(async (error: unknown) => {
      const current = this.journal.view().records.find(record => record.kind === 'engagement' && record.value.id === project.id)
      if (current?.kind === 'engagement' && current.value.completion?.status === 'running') {
        await this.journal.commit(randomUUID(), undefined, { reportFailure: command.operationId }, (view) => {
          const latest = this.project(view, project.id)
          assert(latest.completion, 'Failed report retains saved outcomes')
          return [{ kind: 'engagement', value: { ...latest, completion: { ...latest.completion,
            status: combined.aborted ? 'interrupted' : 'failed', detail: String(error), updatedAt: Date.now(),
          } } }]
        })
      }
      throw error
    })
    const release = this.trackDelegation(project.id, abort, pending)
    const settled = pending.finally(() => { release(); this.reports.delete(key) })
    this.reports.set(key, { fingerprint, pending: settled })
    return settled
  }
  /** Persist a reviewer-authored conclusion without granting execution authority.
   * @param sessionId - independently bound reviewer Session.
   * @param input - review fields supplied by the reviewer tool; findingHash may default to the admission-bound finding.
   * @returns committed review visible to the reviewer. */
  async review(sessionId: string, input: unknown): Promise<WorkbenchView> {
    const schema = reviewSchema.omit({ id: true, engagementId: true, assetId: true, reviewerSessionId: true, createdAt: true })
      .extend({ basis: reviewSchema.shape.basis.unwrap(), findingHash: reviewSchema.shape.findingHash.optional() })
    const proposal = schema.parse(input)
    await this.journal.commit(randomUUID(), undefined, { sessionId, proposal }, (view) => {
      const binding = this.requireBinding(view, sessionId)
      if (binding.role !== 'reviewer') throw new Error('An independently bound reviewer is required')
      if (this.project(view, binding.engagementId).stopped) throw new Error('Project is stopped')
      const assignment = view.records.filter(item => item.kind === 'delegation'
        && item.value.child?.childSessionId === sessionId && item.value.finding).at(-1)
      const bound = assignment?.kind === 'delegation' && assignment.value.finding?.id === proposal.findingId
        ? assignment.value.finding : undefined
      const expectedHash = proposal.findingHash ?? bound?.hash
      if (!expectedHash) throw new Error('Supply findingHash, or review the finding named in your task data')
      const finding = this.view(sessionId).records.find(item => item.kind === 'finding' && item.value.id === proposal.findingId)
      if (finding?.kind !== 'finding' || findingHash(finding.value) !== expectedHash)
        throw new Error(bound !== undefined && proposal.findingHash === undefined
          ? 'The finding changed after this review was dispatched; do not submit a new hash. Return the verified analysis through structured_output'
          : 'Finding is unavailable or changed')
      for (const id of [...proposal.supportingEvidenceIds, ...proposal.opposingEvidenceIds]) {
        const observation = view.records.find(item => item.kind === 'evidence' && item.value.id === id)
        if (observation?.kind !== 'evidence' || observation.value.engagementId !== binding.engagementId || observation.value.assetId !== finding.value.assetId)
          throw new Error('Review evidence belongs to another asset')
        if (observation.value.source.sessionId === sessionId) throw new Error('Reviewer must be independent of evidence collection')
      }
      return [{ kind: 'review', value: reviewSchema.parse({ ...proposal, findingHash: expectedHash, id: randomUUID(),
        engagementId: binding.engagementId, assetId: finding.value.assetId, reviewerSessionId: sessionId, createdAt: Date.now() }) }]
    })
    return this.view(sessionId)
  }
  /** Read a project for the authenticated operator without changing a Session binding.
   * @param projectId - selected project identifier.
   * @returns project records excluding role bindings. */
  projectView(projectId: string): WorkbenchView {
    const view = this.journal.view()
    this.project(view, projectId)
    return this.withObservationHistory({ revision: view.revision, records: view.records.filter(item => item.kind !== 'binding' &&
      (item.kind === 'engagement' ? item.value.id : item.value.engagementId) === projectId) }, projectId)
  }
  private withObservationHistory(view: WorkbenchView, projectId: string): WorkbenchView {
    const history = this.journal.checkpointObservationHistory(projectId)
    return history.observations.length ? { ...view, observationHistory: history } : view
  }
  private openReportRead(projectId: string, reportId: string, signal: AbortSignal) {
    const record = this.projectView(projectId).records.find(item => item.kind === 'report' && item.value.id === reportId)
    if (record?.kind !== 'report') throw new Error('Report is outside the project scope')
    const abort = new AbortController()
    const combined = AbortSignal.any([signal, abort.signal])
    const done = Promise.withResolvers<void>()
    this.reportReads.set(abort, { project: projectId, done: done.promise })
    const release = () => {
      this.reportReads.delete(abort)
      done.resolve()
    }
    return { report: record.value, signal: combined, release }
  }
  /** Read one immutable report while preventing deletion of its artifacts.
   * @param projectId - owning project.
   * @param reportId - report selected in that project.
   * @param format - required report artifact.
   * @param signal - caller cancellation.
   * @returns verified report text, or rejects when unavailable or cancelled.
   */
  async readReport(projectId: string, reportId: string,
    format: 'markdown' | 'json' | 'findingsMarkdown' | 'recommendationsMarkdown', signal: AbortSignal): Promise<string> {
    if (this.disposed || this.purging) throw new Error('Report reads are unavailable during cleanup')
    const read = this.openReportRead(projectId, reportId, signal)
    try {
      const artifact = read.report[format]
      if (!artifact) throw new Error('This report does not contain the requested artifact')
      read.signal.throwIfAborted()
      const bytes = await this.artifacts.read(artifact)
      read.signal.throwIfAborted()
      return bytes.toString('utf8')
    } finally { read.release() }
  }
  /** Export the selected immutable report while retaining its artifact reads.
   * @param projectId - authenticated operator's selected project.
   * @param reportId - report belonging to that project.
   * @param maxBytes - complete uncompressed archive limit.
   * @param request - download method and cancellation.
   * @returns streamed ZIP or HEAD metadata; deletion and disposal cancel owned reads.
   */
  async exportReport(projectId: string, reportId: string, maxBytes: number, request: Request): Promise<Response> {
    if (this.disposed || this.purging) throw new Error('Evidence exports are unavailable during cleanup')
    const read = this.openReportRead(projectId, reportId, request.signal)
    try {
      return await reportExportResponse(this.artifacts, read.report, maxBytes,
        new Request(request, { signal: read.signal }), read.release)
    } catch (error) { read.release(); throw error }
  }
  /** Read active coordinator bindings without opening or rebinding a Session.
   * @param projectId - existing project identifier.
   * @returns coordinator IDs; clients intersect their accessible Session directory. */
  projectSessions(projectId: string): string[] {
    const view = this.journal.view()
    this.project(view, projectId)
    return view.records.flatMap(item => item.kind === 'binding' && item.value.engagementId === projectId &&
      item.value.role === 'coordinator' && item.value.active !== false ? [item.value.sessionId] : [])
  }
  private requireBinding(view: WorkbenchView, sessionId: string): SessionBinding {
    const record = view.records.find(item => item.kind === 'binding' && item.value.sessionId === sessionId)
    if (record?.kind !== 'binding' || record.value.active === false) throw new Error('Select a security project first')
    return record.value
  }
  private project(view: WorkbenchView, id: string) {
    const record = view.records.find(item => item.kind === 'engagement' && item.value.id === id)
    if (record?.kind !== 'engagement') throw new Error('Unknown security project')
    return record.value
  }
  private environment(projectId: string, environmentId: string, allowExternalContainer: boolean = false): SecurityEnvironment {
    const project = this.project(this.journal.view(), projectId)
    const environment = this.options.environments.find(item => item.id === environmentId)
    if (!project.environmentIds.includes(environmentId) || !environment)
      throw new Error('Environment is outside project scope')
    if (environment.externalContainer && !allowExternalContainer)
      throw new Error('Dedicated analysis providers require managed file access; use the external container catalog command for native execution')
    return environment
  }
  private dependencies(view: WorkbenchView, check: CheckStep): void {
    const missing = check.dependencies.filter(id => !view.records.some(item =>
      item.kind === 'check' && item.value.id === id && item.value.status === 'completed'))
    if (!missing.length) return
    const items = this.project(view, check.engagementId).requirements?.items
    const requirement = items?.find(row => row.checkId === check.id)
    if (!items || !requirement) throw new Error('Check dependencies are incomplete')
    const keys = items.filter(row => missing.includes(row.checkId)).map(row => row.key)
    throw new HarnessError(`Check dependencies are incomplete for ${requirement.key}. Use security_progress to pass ${keys.join(', ')} before retrying ${requirement.key}.`,
      'REQUIREMENT_DEPENDENCIES_INCOMPLETE')
  }
  private assertMiningStageReady(view: WorkbenchView, check: CheckStep): void {
    if (check.mining?.kind !== 'stage') return
    const project = this.project(view, check.engagementId)
    const children = view.records.flatMap(record => record.kind === 'check'
      && record.value.engagementId === project.id && record.value.mining
      ? [record.value] : [])
    if (check.mining.stage === 'environment') {
      if (!check.mining.languageFamilies.length)
        throw new HarnessError('Record the detected source language families before finishing environment characterization', 'MINING_PROCESS_INCOMPLETE')
      const analyzers = children.filter(item => item.mining?.kind === 'analyzer')
      if (!analyzers.length || analyzers.some(item => item.status !== 'completed' && item.status !== 'blocked'))
        throw new HarnessError('Record every selected analyzer as usable or unavailable before finishing environment characterization', 'MINING_PROCESS_INCOMPLETE')
      if (analyzers.some(item => item.mining?.kind === 'analyzer' && !item.mining.evidenceIds.length
        && !item.mining.unavailableReason))
        throw new HarnessError('Each analyzer requires evidence or an exact unavailable reason', 'MINING_PROCESS_INCOMPLETE')
      return
    }
    const queue = children.filter(item => item.mining?.kind === 'queue-item')
    if (check.mining.stage === 'queue') {
      if (!queue.length) throw new HarnessError('Register the ranked audit queue before finishing attack-surface mapping', 'MINING_PROCESS_INCOMPLETE')
      const environmentStage = children.find(item => item.mining?.kind === 'stage'
        && item.mining.stage === 'environment')
      const cFamily = environmentStage?.mining?.kind === 'stage'
        && environmentStage.mining.languageFamilies.includes('c-cpp')
      if (cFamily && !queue.some(item => item.mining?.kind === 'queue-item'
        && item.mining.category === 'public-api-boundary'))
        throw new HarnessError('The C/C++ queue requires a separate public API index/count boundary item', 'MINING_PROCESS_INCOMPLETE')
      return
    }
    if (check.mining.stage === 'triage') {
      if (!queue.length || queue.some(item => item.mining?.kind !== 'queue-item' || !item.mining.finalStatus
        || !item.mining.codeAndCallers || !item.mining.searchScope || !item.mining.conclusion
        || (!item.mining.analyzerEvidenceIds.length && !item.mining.analyzerUnavailableReason)))
        throw new HarnessError('Every queue item must record code and callers, analyzer evidence or its exact unavailable reason, search scope, conclusion and final status', 'MINING_PROCESS_INCOMPLETE')
      return
    }
    const variants = children.filter(item => item.mining?.kind === 'variant')
    if (project.mining?.validationMode === 'none') {
      if (!project.mining.confirmations.staticOnly)
        throw new HarnessError('Static-only validation was not confirmed at task creation', 'MINING_PROCESS_INCOMPLETE')
      return
    }
    const expected = project.mining?.validationMode === 'all-variants'
      ? [project.mining.source.assetId, project.mining.fixReference?.assetId].filter((id): id is string => !!id)
      : [project.mining?.source.assetId ?? check.assetId]
    if (expected.some(assetId => !variants.some(item => item.assetId === assetId && item.status === 'completed'
      && item.mining?.kind === 'variant' && item.mining.evidenceIds.length)))
      throw new HarnessError('Record a completed build with evidence for every preflighted source variant', 'MINING_PROCESS_INCOMPLETE')
  }
  private assertMiningProcessComplete(view: WorkbenchView, project: Engagement): void {
    if (!project.mining && project.moduleSelection?.modules.includes(LEGACY_MINING_MODULE_ID) !== true) return
    const stages = view.records.flatMap(record => record.kind === 'check' && record.value.engagementId === project.id
      && record.value.mining?.kind === 'stage' ? [record.value] : [])
    if (stages.length !== 4 || stages.some(check => check.status !== 'completed'))
      throw new HarnessError('Complete all four structured mining stages before submitting the task outcome', 'MINING_PROCESS_INCOMPLETE')
    for (const check of stages) this.assertMiningStageReady(view, check)
  }
  /**
   * Recover unsettled checks without repeating any external operation.
   * @returns completion after interrupted state is durable.
   */
  async recover(): Promise<void> {
    await this.withArtifactCleanup(() => this.finishPurges())
    const view = this.journal.view()
    const legacyProjects = new Set<string>(view.records.flatMap(item => item.kind === 'engagement' && isLegacyMiningProject(item.value)
      ? [item.value.id] : []))
    const writable = (item: SecurityRecord): boolean => !legacyProjects.has(
      item.kind === 'engagement' ? item.value.id : item.value.engagementId,
    )
    const records: SecurityRecord[] = view.records
      .filter(item => writable(item) && item.kind === 'check' && item.value.status === 'running')
      .map(item =>
        item.kind === 'check'
          ? {
            kind: 'check',
            value: {
              ...item.value,
              status: 'interrupted',
              rationale: 'Verify target and provider state before retrying',
            },
          }
          : item,
      )
    for (const item of view.records) {
      if (!writable(item)) continue
      if (item.kind === 'engagement' && item.value.completion?.status === 'running')
        records.push({ kind: 'engagement', value: { ...item.value, completion: { ...item.value.completion,
          status: 'interrupted', detail: 'Host restarted before report publication; retry the saved outcomes', updatedAt: Date.now(),
        } } })
      if (item.kind === 'delegation' && (item.value.status === 'pending' || item.value.status === 'running'))
        records.push({ kind: 'delegation', value: { ...item.value, status: 'interrupted', settledAt: Date.now(), handoff: handoff(view, item.value, 'interrupted'),
          detail: 'Host restarted before the worker settled; review saved evidence before dispatching another assignment' } })
      if (item.kind === 'plan' && item.value.status === 'approved')
        records.push({ kind: 'plan', value: { ...item.value, status: 'revoked', approvedUntil: 0 } })
      if (item.kind === 'execution' && item.value.status === 'running')
        records.push({
          kind: 'execution',
          value: {
            ...item.value,
            status: 'interrupted',
            detail: 'Reconcile external state; this execution will not be replayed',
          },
        })
    }
    if (records.length)
      await this.journal.commit(randomUUID(), view.revision, { recovery: view.revision }, () => records)
  }
  private async finishPurges(): Promise<void> {
    for (const purge of this.journal.pendingPurges()) {
      await this.removeImprovements?.(purge.projectId)
      await this.activity?.removeProject(purge.projectId)
      const retained = await referencedArtifacts(this.artifacts, this.journal.view().records)
      for (const hash of purge.artifacts) if (!retained.has(hash)) await this.artifacts.remove(hash)
      await this.journal.finishPurge(purge.projectId)
    }
  }
  /** Read reviewed cross-project reference material.
   * @returns published knowledge, which is never executable authority. */
  sharedKnowledge(): SecurityRecord[] {
    return this.journal.view().records.filter(item => item.kind === 'knowledge' && item.value.published && !item.value.supersededBy && !item.value.excluded)
  }

  /** Check every mutable prerequisite before approval or job allocation.
   * @param sessionId - coordinating Session.
   * @param planId - pending or approved validation plan.
   * @param allowPending - accept a pending plan while preparing its approval prompt.
   * @param operationId - optional retry identity allowed to reuse its own execution.
   * @returns the immutable plan when execution can proceed after any required approval.
   */
  assertExecutionReady(sessionId: string, planId: string, allowPending: boolean,
    operationId?: string): ValidationPlan {
    const view = this.journal.view()
    const binding = this.requireBinding(view, sessionId)
    if (binding.role !== 'coordinator') throw new HarnessError('Only the coordinator executes validation plans', 'PLAN_NOT_EXECUTABLE')
    const project = this.project(view, binding.engagementId)
    assertWritableProject(project)
    if (project.stopped || project.archived) throw new HarnessError('The analysis task is inactive or stopped', 'PLAN_NOT_EXECUTABLE')
    const record = view.records.find(item => item.kind === 'plan' && item.value.id === planId
      && item.value.engagementId === binding.engagementId)
    if (record?.kind !== 'plan') throw new HarnessError('Unknown validation plan for this task', 'PLAN_NOT_EXECUTABLE')
    const plan = record.value
    const pending = allowPending && plan.status === 'pending'
    if (!pending && (plan.status !== 'approved' || (plan.approvedUntil ?? 0) <= Date.now()))
      throw new HarnessError('Plan is not approved or its approval expired', 'PLAN_NOT_EXECUTABLE')
    const environment = this.environment(binding.engagementId, plan.operation.environmentId,
      plan.operation.provider === 'external-web')
    if (this.environmentHash(environment) !== plan.environmentHash)
      throw new HarnessError('Environment configuration changed; prepare another plan', 'PLAN_NOT_EXECUTABLE')
    if (!moduleAllowsOperation(plan.operation.provider, plan.operation.operation, project.moduleSelection, this.analysisModules))
      throw new HarnessError('The analysis module for this plan is not enabled', 'PLAN_NOT_EXECUTABLE')
    this.providers.get(plan.operation.provider)
    if (!view.records.some(item => item.kind === 'asset' && item.value.id === plan.operation.assetId
      && item.value.engagementId === binding.engagementId))
      throw new HarnessError('The validation plan asset is unavailable', 'PLAN_NOT_EXECUTABLE')
    const check = view.records.find(item => item.kind === 'check' && item.value.id === plan.checkId
      && item.value.engagementId === binding.engagementId)
    if (check?.kind !== 'check' || check.value.status !== 'planned')
      throw new HarnessError('The validation check is not ready for execution', 'PLAN_NOT_EXECUTABLE')
    if (consumesCheckAttempt(check.value, plan) && check.value.attempts >= project.maxAttempts)
      throw new HarnessError('The validation check attempt budget is exhausted', 'PLAN_NOT_EXECUTABLE')
    this.dependencies(view, check.value)
    if (view.records.some(item => item.kind === 'delegation' && item.value.checkId === plan.checkId
      && (item.value.status === 'pending' || item.value.status === 'running')))
      throw new HarnessError('The validation check already has an active assignment', 'CHECK_BUSY')
    if (plan.operation.approvalUse === 'single-execution') {
      const used = view.records.find(item => item.kind === 'execution' && item.value.planId === planId)
      if (used?.kind === 'execution' && used.value.id !== operationId)
        throw new HarnessError('This plan has already been used; prepare a new replay plan', 'PLAN_NOT_EXECUTABLE')
    }
    return plan
  }

  /**
   * Execute an approved plan once for an operation identity.
   * @param sessionId - coordinating session.
   * @param planId - immutable approved plan.
   * @param operationId - durable retry identity.
   * @param expectedRevision - state observed before execution.
   * @param callId - originating logged tool call.
   * @param signal - owning tool or job cancellation.
   * @returns project view after evidence settles; failed or cancelled executions reject after saving diagnostics, including retries.
   */
  async execute(
    sessionId: string,
    planId: string,
    operationId: string,
    expectedRevision: number,
    callId: string,
    signal: AbortSignal,
  ): Promise<WorkbenchView> {
    if (!this.journal.view().records.some(item => item.kind === 'execution' && item.value.id === operationId))
      this.assertExecutionReady(sessionId, planId, false, operationId)
    return this.withArtifactWrite(() => this.executeImpl(sessionId, planId, operationId, expectedRevision, callId, signal))
  }
  private async executeImpl(
    sessionId: string, planId: string, operationId: string, expectedRevision: number,
    callId: string, signal: AbortSignal,
  ): Promise<WorkbenchView> {
    const initial = this.journal.view()
    const binding = this.requireBinding(initial, sessionId)
    if (binding.role !== 'coordinator') throw new Error('Only the coordinator executes validation plans')
    const prior = initial.records.find(item => item.kind === 'execution' && item.value.id === operationId)
    if (prior?.kind === 'execution') {
      if (prior.value.planId !== planId || prior.value.engagementId !== binding.engagementId)
        throw new Error('Execution identity was reused')
      for (const record of initial.records) if (record.kind === 'evidence' && record.value.planId === planId
        && record.value.engagementId === binding.engagementId)
        await this.activity?.attachEvidence(binding.engagementId, record.value.source.sessionId,
          [record.value.source.callId], record.value.id)
      if (prior.value.status === 'failed' || prior.value.status === 'interrupted') throw new Error(prior.value.detail)
      return this.view(sessionId)
    }
    const entry = initial.records.find(
      item => item.kind === 'plan' && item.value.id === planId && item.value.engagementId === binding.engagementId,
    )
    if (entry?.kind !== 'plan') throw new Error('Unknown validation plan')
    const plan = entry.value
    const environment = this.environment(binding.engagementId, plan.operation.environmentId,
      plan.operation.provider === 'external-web')
    if (this.environmentHash(environment) !== plan.environmentHash)
      throw new Error('Environment configuration changed; prepare another plan')
    const sample = this.view(sessionId).records.find(item => item.kind === 'asset' && item.value.id === plan.operation.assetId)
    if (sample?.kind !== 'asset') throw new Error('Plan asset is unavailable')
    const provider = this.providers.get(plan.operation.provider)
    const key = provider.resourceKey ? provider.resourceKey(plan.operation, sample.value) : environment.id
    const lease = this.lease(binding.engagementId, environment.id, planId, key)
    const combined = AbortSignal.any([signal, lease.signal])
    let state: 'pending' | 'running' | 'settled' = 'pending'
    try {
      combined.throwIfAborted()
      await this.journal.commit(operationId + ':start', expectedRevision, { sessionId, planId }, (view) => {
        const project = this.project(view, binding.engagementId)
        if (!moduleAllowsOperation(plan.operation.provider, plan.operation.operation, project.moduleSelection, this.analysisModules))
          throw new Error('Analysis module is not enabled')
        const current = view.records.find(item => item.kind === 'plan' && item.value.id === planId)
        if (
          project.stopped ||
          current?.kind !== 'plan' ||
          current.value.status !== 'approved' ||
          (current.value.approvedUntil ?? 0) <= Date.now()
        )
          throw new Error('Plan is not approved or project is stopped')
        if (plan.operation.approvalUse === 'single-execution' && view.records.some(record =>
          record.kind === 'execution' && record.value.planId === planId))
          throw new Error('This plan has already been used; prepare a new replay plan')
        const item = view.records.find(item => item.kind === 'check' && item.value.id === plan.checkId)
        if (item?.kind !== 'check' || item.value.status !== 'planned')
          throw new Error('Check must be planned before execution')
        const consumesAttempt = consumesCheckAttempt(item.value, plan)
        if (consumesAttempt && item.value.attempts >= project.maxAttempts) throw new Error('Check attempt budget exhausted')
        this.dependencies(view, item.value)
        if (view.records.some(row => row.kind === 'delegation' && row.value.checkId === plan.checkId &&
          ['pending', 'running'].includes(row.value.status))) throw new HarnessError('Check already delegated', 'CHECK_BUSY')
        return [
          {
            kind: 'check',
            value: { ...item.value, status: 'running',
              attempts: item.value.attempts + (consumesAttempt ? 1 : 0), ownerSessionId: sessionId },
          },
          {
            kind: 'execution',
            value: {
              id: operationId,
              engagementId: project.id,
              assetId: item.value.assetId,
              planId,
              status: 'running',
              detail: '',
            },
          },
        ]
      })
      state = 'running'
      combined.throwIfAborted()
      // Executing an approved mining plan may start or revive its configured managed
      // container; containerId is excluded from the environment hash, so the
      // recorded plan stays valid across the lifecycle action (same precedent as the
      // tool-adapter observation path).
      if (plan.operation.provider === 'mining' && environment.kind === 'docker'
        && !environment.externalContainer) {
        await this.environments.get('local').manager.ensureRunning(environment, combined)
      }
      const context = {
        environment,
        asset: sample.value,
        artifacts: this.artifacts,
        signal: combined,
        durationMs: plan.durationMs,
        maxOutputBytes: this.options.maxOutputBytes,
      }
      if (!moduleAllowsOperation(plan.operation.provider, plan.operation.operation, this.moduleSelection(sessionId), this.analysisModules))
        throw new Error('Analysis module is not enabled')
      const resolved = provider.resolve(plan.operation, context)
      if (JSON.stringify(resolved) !== JSON.stringify(plan.operation))
        throw new Error('Provider resolution changed; prepare a new plan')
      const result = await this.runObserved(sessionId, callId, provider, resolved, context)
      let failure: string | undefined
      const artifact = await this.artifacts.put(result.bytes, result.mediaType)
      const evidenceId = randomUUID()
      await this.journal.commit(operationId + ':settle', undefined, { operationId, artifact }, (view) => {
        failure = result.failure ?? (combined.aborted ? String(combined.reason) : undefined)
        const item = view.records.find(item => item.kind === 'check' && item.value.id === plan.checkId)
        if (item?.kind !== 'check') throw new Error('Executing check disappeared')
        return [
          {
            kind: 'evidence',
            value: evidenceSchema.parse({
              id: evidenceId,
              engagementId: binding.engagementId,
              assetId: sample.value.id,
              checkId: plan.checkId,
              planId,
              title: plan.operation.provider + ' ' + plan.operation.operation,
              summary: result.summary,
              artifact,
              provider: plan.operation.provider,
              operation: plan.operation.operation,
              toolVersion: result.toolVersion,
              request: plan.operation.parameters,
              source: { sessionId, callId, channel: callId.startsWith('operator:') ? 'operator' : 'tool' },
              incomplete: result.incomplete || failure !== undefined,
              failure, cleanup: result.cleanup, method: result.method, observationKind: result.observationKind, http: result.http,
              createdAt: Date.now(),
            }),
          },
          {
            kind: 'check',
            value: {
              ...item.value,
              status: combined.aborted ? 'interrupted' : failure !== undefined ? 'blocked' : 'planned',
              evidenceIds: [...item.value.evidenceIds, evidenceId],
              rationale: 'Review collected evidence against the check criterion',
            },
          },
          {
            kind: 'execution',
            value: {
              id: operationId,
              engagementId: binding.engagementId,
              assetId: sample.value.id,
              planId,
              status: combined.aborted ? 'interrupted' : failure !== undefined ? 'failed' : 'completed',
              detail: JSON.stringify({ failure, evidenceId, cleanup: result.cleanup, cancelled: combined.aborted }),
            },
          },
        ]
      })
      state = 'settled'
      await this.activity?.attachEvidence(binding.engagementId, sessionId, [callId], evidenceId)
      if (failure !== undefined) throw new Error(failure + ' (evidenceId: ' + evidenceId + ')')
      return this.view(sessionId)
    } catch (error) {
      if (state === 'running') {
        const detail = error instanceof Error ? error.message : String(error)
        const failure = await this.artifacts.put(Buffer.from(detail), 'text/plain')
        const failureEvidenceId = randomUUID()
        const committed = await this.journal.commit(operationId + ':failed', undefined, { operationId, detail }, (view) => {
          const item = view.records.find(item => item.kind === 'check' && item.value.id === plan.checkId)
          if (item?.kind !== 'check') throw new Error('Executing check disappeared')
          return [
            {
              kind: 'evidence',
              value: evidenceSchema.parse({
                id: failureEvidenceId,
                engagementId: binding.engagementId,
                assetId: item.value.assetId,
                checkId: plan.checkId,
                planId,
                title: 'Execution failed',
                summary: detail.slice(0, this.options.maxOutputBytes),
                artifact: failure,
                provider: plan.operation.provider,
                operation: plan.operation.operation,
                toolVersion: 'unavailable after failure',
                request: plan.operation.parameters,
                source: { sessionId, callId },
                incomplete: true,
                failure: detail,
                createdAt: Date.now(),
              }),
            },
            {
              kind: 'check',
              value: { ...item.value, status: combined.aborted ? 'interrupted' : 'blocked', rationale: detail },
            },
            {
              kind: 'execution',
              value: {
                id: operationId,
                engagementId: binding.engagementId,
                assetId: item.value.assetId,
                planId,
                status: combined.aborted ? 'interrupted' : 'failed',
                detail: detail + ' (evidenceId: ' + failureEvidenceId + ')',
              },
            },
          ]
        })
        for (const record of committed.records) if (record.kind === 'evidence' && record.value.source.sessionId === sessionId
          && record.value.source.callId === callId)
          await this.activity?.attachEvidence(binding.engagementId, sessionId, [callId], record.value.id)
      }
      throw error
    } finally {
      lease.release()
    }
  }
  /** Cancel active provider work and await cleanup.
   * @returns completion after every active provider reaches cleanup. */
  async dispose(): Promise<void> {
    this.disposed = true
    const reads = [...this.reportReads]
    for (const [abort] of reads) abort.abort(new Error('Security workbench disposed'))
    const runs = [...this.active.values(), ...[...this.delegated].map(([controller, job]) => ({ ...job, controller }))]
    runs.forEach((run) => {
      run.controller.abort(new Error('Security workbench disposed'))
    })
    await Promise.allSettled(runs.map(run => run.done))
    await Promise.all(reads.map(([, read]) => read.done))
  }

  /**
   * Collect read-only static evidence without granting a validation capability.
   * @param sessionId - explicitly bound owner or child.
   * @param operation - static provider request.
   * @param callId - originating logged call.
   * @param signal - owner cancellation.
   * @returns committed evidence; failed or cancelled collection rejects after saving diagnostics, including identical retries.
   */
  async observe(
    sessionId: string,
    operation: AnalysisOperation,
    callId: string,
    signal: AbortSignal,
  ): Promise<SecurityRecord> {
    return (await this.observeWithSource(sessionId, operation, callId, signal)).record
  }
  /** Collect or replay an observation and identify the call that ran the provider.
   * @param sessionId - explicitly bound owner or child.
   * @param operation - static provider request.
   * @param callId - originating logged call.
   * @param signal - owner cancellation.
   * @param reuseOfflineMetadata - allow dedicated offline tools to read an identical completed observation.
   * @returns the committed record and whether this caller collected it.
   */
  async observeWithSource(sessionId: string, operation: AnalysisOperation, callId: string,
    signal: AbortSignal, reuseOfflineMetadata?: boolean): Promise<ObservationResult> {
    this.assertSessionWritable(sessionId)
    const reuse = reuseOfflineMetadata === true && operation.provider === 'tool-adapter'
      && offlineMetadataTools.has(operation.operation.slice(0, operation.operation.indexOf('.')))
    return this.withArtifactWrite(() => this.observeImpl(sessionId, operation, callId, signal, reuse))
  }

  /** Execute one registered static step and admit its validated output through the standard evidence path.
   * @param sessionId - bound coordinator or delegated Session.
   * @param request - registered task, named step, fixed target and JSON input.
   * @param callId - originating logged tool call.
   * @param signal - caller cancellation lifetime.
   * @returns committed evidence; the step cannot directly change findings, reviews or reports.
   */
  async observeAnalysisStep(sessionId: string, request: {
    taskId: string
    stepId: string
    assetId: string
    environmentId: string
    input: JsonValue
  }, callId: string, signal: AbortSignal): Promise<SecurityRecord> {
    this.assertSessionWritable(sessionId)
    const binding = this.binding(sessionId)
    if (!binding) throw new Error('Select a security project first')
    const taskId = analysisTaskIdSchema.parse(request.taskId)
    const stepId = analysisStepIdSchema.parse(request.stepId)
    const step = this.taskDefinitions.executableStep(taskId, stepId, binding.role, this.moduleSelection(sessionId))
    const input = step.execution.inputSchema.parse(request.input)
    const operation = operationSchema.parse(step.execution.operation(input,
      { assetId: request.assetId, environmentId: request.environmentId }))
    if (operation.assetId !== request.assetId || operation.environmentId !== request.environmentId)
      throw new Error('Analysis step cannot change its admitted target')
    if (operation.impact !== 'observe' || operation.script !== undefined)
      throw new Error('Analysis steps can only request static observations')
    const owners = this.analysisModules.ownersOfOperation(operation.provider, operation.operation)
    if (!owners.some(owner => step.moduleIds.includes(owner.id)))
      throw new Error('Analysis step operation is not owned by its registered module')
    const admission = { taskId, stepId, title: step.title, input, execution: step.execution }
    const result = await this.withArtifactWrite(() => this.observeImpl(sessionId, operation, callId, signal, false, admission))
    return result.record
  }

  private async observeImpl(sessionId: string, operation: AnalysisOperation, callId: string,
    signal: AbortSignal, reuseOfflineMetadata: boolean, step?: AnalysisStepAdmission): Promise<ObservationResult> {
    const key = sessionId + ':' + callId
    const fingerprint = createHash('sha256').update(JSON.stringify({ operation,
      ...(step ? { taskId: step.taskId, stepId: step.stepId, input: step.input } : {}) })).digest('hex')
    const existing = this.observations.get(key)
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error('Observation callId was already used for different input')
      return { record: (await existing.pending).record, collected: false }
    }
    const pending = this.collectObservation(sessionId, operation, callId, signal, fingerprint, reuseOfflineMetadata, step)
    this.observations.set(key, { fingerprint, pending })
    try { return await pending }
    finally { this.observations.delete(key) }
  }

  private async collectObservation(sessionId: string, operation: AnalysisOperation, callId: string,
    signal: AbortSignal, fingerprint: string, reuseOfflineMetadata: boolean,
    step?: AnalysisStepAdmission): Promise<ObservationResult> {
    const view = this.view(sessionId)
    const binding = this.binding(sessionId)
    if (!binding) throw new Error('Select a security project first')
    const sample = view.records.find(item => item.kind === 'asset' && item.value.id === operation.assetId)
    if (sample?.kind !== 'asset') throw new Error('Asset is outside the session scope')
    if (step) this.taskDefinitions.executableStep(step.taskId, step.stepId, binding.role, this.moduleSelection(sessionId))
    else if (!canObserve(binding.role, operation.provider, operation.operation))
      throw new Error('This role cannot collect the requested observation')
    if (!moduleAllowsOperation(operation.provider, operation.operation, this.moduleSelection(sessionId), this.analysisModules))
      throw new Error('Analysis module is not enabled; select the module before collecting evidence')
    if (operation.script || (!step && !['binary', 'android', 'source', 'packet-capture', 'tool-adapter'].includes(operation.provider)))
      throw new Error('Use an approved plan for dynamic or programmable operations')
    const previous = view.records.find(item => item.kind === 'evidence' &&
      item.value.source.sessionId === sessionId && item.value.source.callId === callId && !item.value.planId)
    if (previous?.kind === 'evidence') {
      if (previous.value.requestHash !== fingerprint) throw new Error('Observation callId was already used for different input')
      await this.activity?.attachEvidence(binding.engagementId, sessionId, [callId], previous.value.id)
      if (previous.value.failure !== undefined) throw new Error(previous.value.failure)
      return { record: previous, collected: false }
    }
    if (this.project(this.journal.view(), binding.engagementId).stopped) throw new Error('Project is stopped')
    const environment = this.environment(binding.engagementId, operation.environmentId)
    const provider = this.providers.get(operation.provider)
    const key = provider.resourceKey ? provider.resourceKey(operation, sample.value) : environment.id
    const lease = this.lease(binding.engagementId, environment.id, '', key)
    const combined = AbortSignal.any([signal, lease.signal, AbortSignal.timeout(this.options.maxDurationMs)])
    try {
      combined.throwIfAborted()
      const snapshot = { ...environment, tools: structuredClone(environment.tools) }
      const inputEvidence = (provider.inputEvidenceIds?.(operation) ?? []).map((id) => {
        const record = view.records.find(item => item.kind === 'evidence' && item.value.id === id)
        if (record?.kind !== 'evidence' || record.value.assetId !== sample.value.id)
          throw new Error('Input evidence is outside the session asset scope')
        return record.value
      })
      const context = { environment: snapshot, asset: sample.value, artifacts: this.artifacts, signal: combined, inputEvidence,
        durationMs: this.options.maxDurationMs, maxOutputBytes: this.options.maxOutputBytes }
      const resolved = provider.resolve(operation, context)
      if (resolved.impact !== 'observe') throw new Error('Static observations cannot modify analysis state or targets')
      if (reuseOfflineMetadata && 'format' in sample.value) {
        const latest = view.records.findLast(item => item.kind === 'evidence' && !item.value.planId
          && item.value.source.sessionId === sessionId && item.value.requestHash === fingerprint)
        if (latest?.kind === 'evidence' && latest.value.method === 'static' && latest.value.observationKind === 'inventory'
          && !latest.value.incomplete && latest.value.failure === undefined)
          return { record: latest, collected: false }
      }
      let result: AnalysisResult
      try { result = await this.runObserved(sessionId, callId, provider, resolved, context, async () => {
        if (operation.provider === 'tool-adapter' && !artifactReaders.has(operation.operation.split('.', 1)[0] ?? '')
          && environment.kind === 'docker' && !environment.externalContainer) {
          await this.environments.get('local').manager.ensureRunning(environment, combined)
          if (environment.containerId) snapshot.containerId = environment.containerId
          if (environment.resolvedImageId) snapshot.resolvedImageId = environment.resolvedImageId
        }
      }) }
      catch (error) {
        const bytes = Buffer.from(error instanceof Error ? error.message : String(error))
          .subarray(0, Math.min(this.options.maxOutputBytes, this.options.maxArtifactBytes))
        result = { bytes, mediaType: 'text/plain', summary: bytes.toString('utf8'), incomplete: true,
          failure: bytes.toString('utf8'), toolVersion: 'unavailable after failure' }
      }
      if (step && result.failure === undefined) {
        try {
          const output = step.execution.outputSchema.parse(JSON.parse(Buffer.from(result.bytes).toString('utf8')))
          result = step.execution.evidenceAdapter(output, result)
        } catch (error) {
          const failure = error instanceof Error ? error.message : String(error)
          result = { ...result, incomplete: true, failure }
        }
      }
      if (combined.aborted && operation.provider === 'tool-adapter' && environment.kind === 'docker' && environment.containerId) {
        try {
          await Promise.all(this.providers.list().map(async (provider) => {
            await this.providers.get(provider).closeEnvironment?.(environment.id)
          }))
          await this.environments.get('local').manager.stop(environment, new AbortController().signal)
        }
        catch (error) { result = { ...result, incomplete: true, failure: result.failure ?? 'Container cleanup failed', cleanup: String(error) } }
      }
      const artifact = await this.artifacts.put(result.bytes, result.mediaType)
      const committed = await this.journal.commit(sessionId + ':' + callId, undefined, { operation,
        ...(step ? { taskId: step.taskId, stepId: step.stepId, input: step.input } : {}) }, () => {
        const failure = result.failure ?? (combined.aborted ? String(combined.reason) : undefined)
        return [{ kind: 'evidence', value: evidenceSchema.parse({
          id: randomUUID(), engagementId: binding.engagementId, assetId: sample.value.id,
          title: step?.title ?? operation.provider + ' ' + operation.operation, summary: result.summary,
          artifact, provider: operation.provider, operation: operation.operation, toolVersion: result.toolVersion,
          request: resolved.parameters, requestHash: fingerprint,
          source: { sessionId, callId, channel: callId.startsWith('operator:') ? 'operator' : 'tool' },
          incomplete: result.incomplete || failure !== undefined,
          failure, cleanup: result.cleanup, method: result.method, observationKind: result.observationKind, createdAt: Date.now(),
        }) }]
      })
      const saved = committed.records.find(item => item.kind === 'evidence' &&
        item.value.source.sessionId === sessionId && item.value.source.callId === callId && !item.value.planId)
      if (saved?.kind !== 'evidence') throw new Error('Observation commit did not publish its evidence')
      await this.activity?.attachEvidence(binding.engagementId, sessionId, [callId], saved.value.id)
      if (saved.value.failure !== undefined) throw new Error(saved.value.failure)
      return { record: saved, collected: true }
    } finally {
      lease.release()
    }
  }
}
