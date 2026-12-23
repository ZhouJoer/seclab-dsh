/** Dedicated Session lifecycle and Remote control plane for security mining v2. */

import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { MiningError } from '@deepseek-ai/dsh-security-mining'
import {
  type MiningHumanReviewerId,
  type MiningOperationId,
  type MiningProject,
  type MiningProjectId,
  type MiningSource,
} from '@deepseek-ai/dsh-security-mining/types'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import {
  Remote,
  RemoteError,
  TypertRemoteService,
  remoteErrorOf,
  type Principal,
  type TypertResource,
} from '@deepseek-ai/dsh-typert-protocol'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-tools'
import { MiningControllerError } from './error.ts'
import { MiningSessionJournal } from './journal.ts'
import {
  MINING_PROJECT_BOUND_RECORD,
  miningSessionProjection,
  type MiningSessionProjectionState,
} from './projection.ts'
import type {
  AdoptMiningSessionRequest,
  AdoptMiningSessionValue,
  CancelMiningSessionRequest,
  CreateMiningSessionRequest,
  CreateMiningSessionValue,
  MiningFollowFrame,
  MiningListFollowFrame,
  MiningListRequest,
  MiningListValue,
  MiningUnboundListValue,
  MiningPreflightRequest,
  MiningPreflightValue,
  MiningProjectRequest,
  MiningProjectView,
  MiningRunAction,
  MiningRunRequest,
  MiningRunValue,
  MiningSessionBinding,
  MiningSessionOperationId,
  MiningSessionRequest,
  ResumeMiningSessionRequest,
  SignoffMiningSessionRequest,
  SignoffMiningSessionValue,
} from './types.ts'

export { MiningControllerError } from './error.ts'
export type { MiningSessionProjectionState, MiningSessionProjectionValue } from './projection.ts'
export type * from './types.ts'

const SECURITY_MINING_AGENT_PRESET = 'security-mining'
const SECURITY_MINING_REQUIRED_TOOLS = [
  'security_mining_scope',
  'security_mining_run',
  'security_mining_snapshot',
  'security_mining_read',
  'security_mining_glob',
  'security_mining_search',
] as const
const SECURITY_MINING_ALLOWED_TOOLS = new Set([
  ...SECURITY_MINING_REQUIRED_TOOLS,
  'skill',
  'create_goal',
  'update_goal',
  'get_goal',
  'todo_write',
])

/** One coalescing project follower. */
class MiningFollower {
  private dirty = false
  private wake: (() => void) | undefined

  /** Mark the current view stale and wake its reader. */
  touch(): void {
    this.dirty = true
    this.wake?.()
  }

  /**
   * Wait for a project change or cancellation.
   * @param signal - generation cancellation.
   * @returns true for a change and false after cancellation.
   */
  async changed(signal: AbortSignal): Promise<boolean> {
    const abort = (): void => { this.wake?.() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      while (!this.dirty && !signal.aborted) {
        await new Promise<void>((resolve) => { this.wake = resolve })
        this.wake = undefined
      }
    } finally {
      signal.removeEventListener('abort', abort)
    }
    this.dirty = false
    return !signal.aborted
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Session ownership, Remote API, and model-safe command routing for mining v2. */
    securityMiningController: SecurityMiningController
  }

  interface Events {
    /** A mining project changed through the controller command path.
     * @mode parallel
     * @param sessionId - Dedicated Session whose project changed.
     */
    'security-mining/changed'(sessionId: import('@deepseek-ai/dsh-session').SessionId): void
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertResourceMap {
    /** One mining-v2 project identity. */
    'mining-project': TypertResource<MiningProjectId>
  }

  interface RemoteErrorDetailsMap {
    /** Structured mining controller or core failure. */
    'security-mining/failed': { readonly code: string }
  }
}

/** Product-level controller that keeps core project state separate from Session ownership. */
export class SecurityMiningController extends TypertRemoteService {
  static inject = [
    'agents',
    'agentPresets',
    'remoteAccess',
    'securityMining',
    'sessionController',
    'sessionProjections',
    'storageDomain',
    'typert',
    'tools',
    'workspaceRegistry',
  ]

  private readonly journal: MiningSessionJournal
  private readonly lifetime = new AbortController()
  private readonly pending = new Set<Promise<unknown>>()
  private readonly creations = new Map<MiningSessionOperationId, Promise<CreateMiningSessionValue>>()
  private readonly adoptions = new Map<MiningSessionOperationId, Promise<AdoptMiningSessionValue>>()
  private readonly restrictedAgents = new WeakSet<Agent>()
  private bindingProjection!: ProjectionHandle<MiningSessionProjectionState>

  /** @param ctx - Host services for storage, Sessions, mining core, projections, and Remote transport. */
  constructor(ctx: Context) {
    super(ctx, 'securityMiningController', { namespace: 'securityMining' })
    this.journal = new MiningSessionJournal(ctx)
  }

  protected async [Service.init](): Promise<void> {
    await this.journal.open()
    this.ctx.effect(() => async () => {
      this.lifetime.abort(new MiningControllerError('MINING_SESSION_NOT_FOUND', 'Mining Session controller is stopping.'))
      await Promise.allSettled([...this.pending])
      await this.journal.close()
    }, 'security-mining-controller.journal')
    this.ctx.effect(
      () => this.ctx.typert.resources.register('mining-project', { field: 'projectId' }),
      'security-mining-controller.project-resource',
    )
    this.ctx.effect(
      () => this.ctx.sessionController.registerReuseGuard(sessionId => !this.journal.ownsSession(sessionId)),
      'security-mining-controller.session-ownership',
    )
    this.bindingProjection = await this.ctx.sessionProjections.register(miningSessionProjection)
    this.ctx.on('agent/created', ({ agent }) => {
      if (this.ctx.agentPresets.composedPreset(agent.ctx) === SECURITY_MINING_AGENT_PRESET) this.prepareMiningAgent(agent)
    })
    for (const agent of this.ctx.agents.list()) {
      if (this.ctx.agentPresets.composedPreset(agent.ctx) === SECURITY_MINING_AGENT_PRESET) this.prepareMiningAgent(agent)
    }
    this.ctx.on('security-mining/mutated', () => { this.changedAll() })
    for (const operation of this.journal.operations()) {
      const task = this.reconcile(operation.operationId)
        .then((value) => { this.changed(value.binding.sessionId) })
        .catch((error: unknown) => {
          this.ctx.logger.error(
            `security-mining-controller: creation '${operation.operationId}' remains pending: ${errorMessage(error)}`,
          )
        })
      this.track(task)
    }
    for (const operation of this.journal.adoptions()) {
      const task = this.reconcileAdoption(operation.operationId)
        .then((value) => { this.changed(value.binding.sessionId) })
        .catch((error: unknown) => {
          this.ctx.logger.error(
            `security-mining-controller: adoption '${operation.operationId}' remains pending: ${errorMessage(error)}`,
          )
        })
      this.track(task)
    }
  }

  /**
   * Validate source syntax and list the exact implementations available for a new project.
   * @param request - Proposed source and extension activations.
   * @returns normalized source and relevant catalogs.
   */
  @Remote('preflight')
  preflight(request: MiningPreflightRequest): MiningPreflightValue {
    try {
      const source = resolveSource(request.source)
      const catalog = this.ctx.securityMining.extensionCatalog()
      const selected = (request.extensions ?? []).map((activation) => {
        const descriptor = catalog.find(item => item.id === activation.id)
        if (descriptor === undefined) {
          throw new MiningControllerError(
            'MINING_SESSION_INVALID_REQUEST',
            `Mining extension '${activation.id}' is not registered.`,
          )
        }
        return descriptor
      })
      return {
        source,
        extensions: selected,
        analyzers: this.ctx.securityMining.analyzers(),
        dynamicValidators: this.ctx.securityMining.dynamicValidators(),
        reviewWorkers: this.ctx.securityMining.reviewWorkerCatalog(),
      }
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Create or reconcile one project, its dedicated Session, binding record, and initial model objective.
   * @param request - Caller idempotency key and fixed project inputs.
   * @returns the durable binding and draft project.
   */
  @Remote('create')
  async create(request: CreateMiningSessionRequest): Promise<CreateMiningSessionValue> {
    try {
      const resolved = resolveCreateRequest(request)
      await this.journal.reserve(resolved, Date.now())
      const value = await this.reconcile(resolved.operationId)
      this.changed(value.binding.sessionId)
      return value
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Explicitly attach a dedicated Session to an early v2 project without rewriting the project.
   * @param request - Existing project, objective, Session directory, and retry identity.
   * @returns the durable binding and unchanged project.
   */
  @Remote({ resources: { 'mining-project': (request: AdoptMiningSessionRequest) => request.projectId } })
  async adopt(request: AdoptMiningSessionRequest): Promise<AdoptMiningSessionValue> {
    try {
      const resolved = resolveAdoptionRequest(request)
      const project = this.requireProject(resolved.projectId)
      if (project.extensionPlan === undefined) {
        throw new MiningControllerError('MINING_SESSION_BINDING_CONFLICT',
          `Mining project '${project.id}' has no locked extension plan and cannot be adopted.`)
      }
      await this.journal.reserveAdoption(resolved, Date.now())
      const value = await this.reconcileAdoption(resolved.operationId)
      this.changed(value.binding.sessionId)
      return value
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Read one Session-owned project without activating another Session.
   * @param request - Dedicated Session identity.
   * @returns current project and durable attempts.
   */
  @Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } })
  project(request: MiningSessionRequest): MiningProjectView {
    try {
      return this.viewForSession(request.sessionId)
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Read one project by its own Remote resource identity.
   * @param request - Mining project identity.
   * @returns current project and durable attempts.
   */
  @Remote({ resources: { 'mining-project': (request: MiningProjectRequest) => request.projectId } })
  projectById(request: MiningProjectRequest): MiningProjectView {
    try {
      return this.viewForProject(request.projectId)
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * List visible mining projects without resuming their Agents.
   * @param _request - Reserved future list filters.
   * @returns projects authorized through both Session and mining-project resources.
   */
  @Remote('list')
  list(_request: MiningListRequest): MiningListValue {
    const items = this.journal.bindings()
      .filter(binding => this.ctx.remoteAccess.allows({ kind: 'session', id: binding.sessionId })
        && this.ctx.remoteAccess.allows({ kind: 'mining-project', id: binding.projectId }))
      .map(binding => this.view(binding))
    return { items }
  }

  /**
   * Follow complete visible task-list replacements without resuming their Agents.
   * @param _request - Reserved future list filters.
   * @param signal - browser generation cancellation.
   * @returns opening snapshot followed by replacements after durable mining mutations.
   */
  @Remote({ mode: 'stream' })
  async *followList(_request: MiningListRequest, signal: AbortSignal): AsyncIterable<MiningListFollowFrame> {
    const follower = new MiningFollower()
    const dispose = this.ctx.on('security-mining/changed', () => { follower.touch() })
    try {
      yield { type: 'snapshot', value: this.list({}) }
      while (await follower.changed(signal)) yield { type: 'update', value: this.list({}) }
    } finally {
      dispose()
    }
  }

  /**
   * List early v2 projects that have not received a dedicated Session.
   * @param _request - Reserved future list filters.
   * @returns cold-readable projects authorized by their project resources.
   */
  @Remote('unbound')
  unbound(_request: MiningListRequest): MiningUnboundListValue {
    return { items: this.ctx.securityMining.projects()
      .filter(project => this.journal.bindingByProject(project.id) === undefined)
      .filter(project => this.ctx.remoteAccess.allows({ kind: 'mining-project', id: project.id })) }
  }

  /**
   * Follow coalesced project updates for one dedicated Session.
   * @param request - Dedicated Session identity.
   * @param signal - generation cancellation.
   * @returns opening snapshot followed by complete replacement values.
   */
  @Remote({ mode: 'stream', resources: { session: (request: MiningSessionRequest) => request.sessionId } })
  async *follow(request: MiningSessionRequest, signal: AbortSignal): AsyncIterable<MiningFollowFrame> {
    const follower = new MiningFollower()
    const changed = (sessionId: typeof request.sessionId): void => {
      if (sessionId !== request.sessionId) return
      follower.touch()
    }
    const dispose = this.ctx.on('security-mining/changed', changed)
    try {
      yield { type: 'snapshot', value: this.viewForSession(request.sessionId) }
      while (await follower.changed(signal)) {
        yield { type: 'update', value: this.viewForSession(request.sessionId) }
      }
    } finally {
      dispose()
    }
  }

  /**
   * Apply one model-safe project action selected through its dedicated Session.
   * @param request - Session, operation identity, and typed action.
   * @param signal - caller cancellation for executable work.
   * @returns durable result of the action.
   */
  @Remote({ resources: { session: (request: MiningRunRequest) => request.sessionId } })
  async run(request: MiningRunRequest, signal: AbortSignal): Promise<MiningRunValue> {
    try {
      const value = await this.runForSession(request.sessionId, request.operationId, request.action, signal)
      this.changed(request.sessionId)
      return value
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Cancel one nonterminal project.
   * @param request - Session selection, idempotency key, and revision guard.
   * @returns durable cancelled project.
   */
  @Remote({ resources: { session: (request: CancelMiningSessionRequest) => request.sessionId } })
  async cancel(request: CancelMiningSessionRequest): Promise<MiningProject> {
    try {
      const binding = this.requireBinding(request.sessionId)
      const project = await this.ctx.securityMining.cancelProject({
        operationId: miningOperation(request.operationId, 'cancel'),
        projectId: binding.projectId,
        expectedRevision: request.expectedRevision,
      })
      this.changed(request.sessionId)
      return project
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Resume one project whose active phase was interrupted by restart.
   * @param request - Session selection, idempotency key, and revision guard.
   * @returns durable resumed project.
   */
  @Remote({ resources: { session: (request: ResumeMiningSessionRequest) => request.sessionId } })
  async resume(request: ResumeMiningSessionRequest): Promise<MiningProject> {
    try {
      const binding = this.requireBinding(request.sessionId)
      const project = await this.ctx.securityMining.resumeProject({
        operationId: miningOperation(request.operationId, 'resume'),
        projectId: binding.projectId,
        expectedRevision: request.expectedRevision,
      })
      this.changed(request.sessionId)
      return project
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Read findings selected through a dedicated Session.
   * @param request - Session identity.
   * @returns durable findings.
   */
  @Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } })
  findings(request: MiningSessionRequest): readonly import('@deepseek-ai/dsh-security-mining').MiningFinding[] {
    try {
      return this.ctx.securityMining.findings(this.requireBinding(request.sessionId).projectId)
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Apply authenticated human decisions and finish the project signoff phase.
   * @param request - Session, revision, idempotency key, and explicit decisions.
   * @returns finalized project and findings.
   */
  @Remote({ resources: { session: (request: SignoffMiningSessionRequest) => request.sessionId } })
  async signoff(request: SignoffMiningSessionRequest): Promise<SignoffMiningSessionValue> {
    try {
      const principal = this.ctx.invocation?.peer.principal
      if (principal === undefined) {
        throw new MiningControllerError(
          'MINING_SESSION_AUTH_REQUIRED',
          'Mining signoff requires an authenticated Remote caller.',
        )
      }
      const binding = this.requireBinding(request.sessionId)
      const reviewerId = reviewerIdentity(principal)
      for (const decision of request.decisions) {
        await this.ctx.securityMining.signoffFinding({
          operationId: miningOperation(request.operationId, `finding:${decision.findingId}`),
          findingId: decision.findingId,
          reviewerId,
          decision: decision.decision,
          rationale: decision.rationale,
        })
      }
      const project = await this.ctx.securityMining.completeSignoff({
        operationId: miningOperation(request.operationId, 'complete'),
        projectId: binding.projectId,
        expectedRevision: request.expectedRevision,
        reviewerId,
      })
      this.changed(request.sessionId)
      return { project, findings: this.ctx.securityMining.findings(binding.projectId) }
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Read the current durable report.
   * @param request - Session identity.
   * @returns current report generation.
   */
  @Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } })
  report(request: MiningSessionRequest): import('@deepseek-ai/dsh-security-mining').MiningReport {
    try {
      return this.ctx.securityMining.report(this.requireBinding(request.sessionId).projectId)
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Resolve one Session binding for model tools.
   * @param sessionId - Calling Agent Session.
   * @returns detached binding.
   */
  binding(sessionId: import('@deepseek-ai/dsh-session').SessionId): MiningSessionBinding {
    return this.requireBinding(sessionId)
  }

  /**
   * Resolve the dedicated Session binding for a project-owned Host adapter.
   * @param projectId - Mining project that owns the operation.
   * @returns detached binding to its dedicated Session.
   */
  bindingForProject(projectId: MiningProjectId): MiningSessionBinding {
    const binding = this.journal.bindingByProject(projectId)
    if (binding === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_NOT_FOUND',
        `Mining project '${projectId}' has no dedicated Session binding.`,
      )
    }
    return binding
  }

  /**
   * Build the current project view for model tools.
   * @param sessionId - Calling Agent Session.
   * @returns complete view.
   */
  viewForSession(sessionId: import('@deepseek-ai/dsh-session').SessionId): MiningProjectView {
    return this.view(this.requireBinding(sessionId))
  }

  /**
   * Apply one model-safe action without exposing a caller-supplied project id.
   * @param sessionId - Calling Agent Session.
   * @param operationId - Stable tool-call-derived idempotency key.
   * @param action - Typed action without human signoff.
   * @param signal - tool cancellation.
   * @returns durable action result.
   */
  async runForSession(
    sessionId: import('@deepseek-ai/dsh-session').SessionId,
    operationId: MiningSessionOperationId,
    action: MiningRunAction,
    signal: AbortSignal,
  ): Promise<MiningRunValue> {
    const binding = this.requireBinding(sessionId)
    const projectId = binding.projectId
    const operationSignal = AbortSignal.any([signal, this.lifetime.signal])
    operationSignal.throwIfAborted()
    switch (action.kind) {
      case 'acquire':
        return await this.acquire(projectId, operationId, operationSignal)
      case 'run-analyzer': {
        const project = this.requireProject(projectId)
        const snapshotId = requireSnapshot(project)
        const run = await this.ctx.securityMining.runAnalyzer({
          operationId: miningOperation(operationId, 'analyzer'),
          projectId,
          snapshotId,
          analyzerId: action.analyzerId,
          ...(action.retryOf === undefined ? {} : { retryOf: action.retryOf }),
          signal: operationSignal,
        })
        return { kind: 'analyzer-run', run }
      }
      case 'run-extension': {
        const run = await this.ctx.securityMining.runExtensionStage({
          operationId: miningOperation(operationId, 'extension'),
          projectId,
          extensionId: action.extensionId,
          slot: action.slot,
          input: action.input,
          ...(action.retryOf === undefined ? {} : { retryOf: action.retryOf }),
          signal: operationSignal,
        })
        return { kind: 'extension-run', run }
      }
      case 'run-dynamic-validation': {
        const run = await this.ctx.securityMining.runDynamicValidation({
          operationId: miningOperation(operationId, 'validation'),
          projectId,
          validatorId: action.validatorId,
          subject: action.subject,
          ...(action.retryOf === undefined ? {} : { retryOf: action.retryOf }),
          signal: operationSignal,
        })
        return { kind: 'dynamic-validation-run', run }
      }
      case 'propose-finding': {
        const finding = await this.ctx.securityMining.proposeFinding({
          operationId: miningOperation(operationId, 'finding'),
          projectId,
          kind: action.findingKind,
          severity: action.severity,
          title: action.title,
          summary: action.summary,
          locations: action.locations,
          evidence: action.evidence,
        })
        return { kind: 'finding', finding }
      }
      case 'complete-analysis':
        return { kind: 'project', project: await this.ctx.securityMining.completeAnalysis({
          operationId: miningOperation(operationId, 'complete-analysis'),
          projectId,
          expectedRevision: action.expectedRevision,
        }) }
      case 'complete-validation':
        return { kind: 'project', project: await this.ctx.securityMining.completeValidation({
          operationId: miningOperation(operationId, 'complete-validation'),
          projectId,
          expectedRevision: action.expectedRevision,
        }) }
      case 'review-findings': {
        const batch = await this.ctx.securityMining.reviewFindings({
          operationId: miningOperation(operationId, 'review'),
          projectId,
          workerId: action.workerId,
          ...(action.findingIds === undefined ? {} : { findingIds: action.findingIds }),
          signal: operationSignal,
        })
        return { kind: 'review-batch', batch }
      }
      case 'complete-machine-review':
        return { kind: 'project', project: await this.ctx.securityMining.completeMachineReview({
          operationId: miningOperation(operationId, 'complete-review'),
          projectId,
          expectedRevision: action.expectedRevision,
          reviewBatchId: action.reviewBatchId,
        }) }
      default:
        return assertNever(action)
    }
  }

  private async reconcileAdoption(operationId: MiningSessionOperationId): Promise<AdoptMiningSessionValue> {
    const existing = this.adoptions.get(operationId)
    if (existing !== undefined) return existing
    const adoption = this.reconcileAdoptionOnce(operationId)
    this.adoptions.set(operationId, adoption)
    this.track(adoption)
    try {
      return await adoption
    } finally {
      if (this.adoptions.get(operationId) === adoption) this.adoptions.delete(operationId)
    }
  }

  private async reconcileAdoptionOnce(operationId: MiningSessionOperationId): Promise<AdoptMiningSessionValue> {
    const operation = this.journal.adoptions().find(candidate => candidate.operationId === operationId)
    if (operation === undefined) {
      throw new MiningControllerError('MINING_SESSION_NOT_FOUND',
        `Mining Session adoption '${operationId}' is not reserved.`)
    }
    const project = this.requireProject(operation.request.projectId)
    if (project.extensionPlan === undefined) {
      throw new MiningControllerError('MINING_SESSION_BINDING_CONFLICT',
        `Mining project '${project.id}' has no locked extension plan and cannot be adopted.`)
    }
    const current = this.journal.bindingByProject(project.id)
    if (current !== undefined && (current.sessionId !== operation.sessionId || current.operationId !== operationId)) {
      throw new MiningControllerError('MINING_SESSION_BINDING_CONFLICT',
        `Mining project '${project.id}' already belongs to Session '${current.sessionId}'.`)
    }
    const agent = await this.resolveCreationAgent(operation.sessionId, operation.request)
    const binding = current ?? await this.journal.bindAdoption(operationId, {
      operationId,
      sessionId: operation.sessionId,
      projectId: project.id,
      title: project.title,
      objective: operation.request.objective,
      source: project.source,
      extensionPlan: project.extensionPlan,
      boundAt: Date.now(),
    }, Date.now())
    this.ensureBindingRecord(agent, binding)
    this.ensureObjective(agent, binding)
    return { binding, project }
  }

  private async reconcile(operationId: MiningSessionOperationId): Promise<CreateMiningSessionValue> {
    const existing = this.creations.get(operationId)
    if (existing !== undefined) return existing
    const creation = this.reconcileOnce(operationId)
    this.creations.set(operationId, creation)
    this.track(creation)
    try {
      return await creation
    } finally {
      if (this.creations.get(operationId) === creation) this.creations.delete(operationId)
    }
  }

  private async reconcileOnce(operationId: MiningSessionOperationId): Promise<CreateMiningSessionValue> {
    const operation = this.journal.operation(operationId)
    if (operation === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_NOT_FOUND',
        `Mining Session operation '${operationId}' is not reserved.`,
      )
    }
    const agent = await this.resolveCreationAgent(operation.sessionId, operation.request)
    const project = await this.ctx.securityMining.createProject({
      operationId: miningOperation(operationId, 'create-project'),
      title: operation.request.title,
      source: operation.request.source,
      ...(operation.request.extensions === undefined ? {} : { extensions: operation.request.extensions }),
    })
    if (project.extensionPlan === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_BINDING_CONFLICT',
        `Mining project '${project.id}' has no locked extension plan.`,
      )
    }
    const current = this.journal.binding(operation.sessionId)
    const binding = current ?? await this.journal.bind(operationId, {
      operationId,
      sessionId: operation.sessionId,
      projectId: project.id,
      title: operation.request.title,
      objective: operation.request.objective,
      source: operation.request.source,
      ...(operation.request.origin === undefined ? {} : { origin: operation.request.origin }),
      extensionPlan: project.extensionPlan,
      boundAt: Date.now(),
    }, Date.now())
    this.ensureBindingRecord(agent, binding)
    this.ensureObjective(agent, binding)
    return { binding, project }
  }

  private async resolveCreationAgent(
    sessionId: import('@deepseek-ai/dsh-session').SessionId,
    placement: { readonly workspaceId?: WorkspaceId; readonly cwd?: string },
  ): Promise<Agent> {
    const resolved = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('agent' in resolved) {
      if (placement.workspaceId !== undefined) {
        const workspace = this.ctx.workspaceRegistry.get(placement.workspaceId)
        if (workspace === undefined) {
          throw new RemoteError('workspace/not-found', `workspace "${placement.workspaceId}" not found`, {
            workspaceId: placement.workspaceId,
          })
        }
        try {
          await workspace.attachSession(sessionId)
        } catch (error) {
          throw new RemoteError(
            'session/workspace-attach-failed',
            `session "${sessionId}" exists but could not attach to workspace "${workspace.id}": ${String(error)}`,
            { sessionId, workspaceId: workspace.id },
            { cause: error },
          )
        }
      }
      this.prepareMiningAgent(resolved.agent)
      return resolved.agent
    }
    if (resolved.error.code !== 'session/not-found') throw resolved.error
    const created = await this.ctx.sessionController.create({
      sessionId,
      ...(placement.workspaceId === undefined
        ? { cwd: placement.cwd ?? process.cwd() }
        : { workspaceId: placement.workspaceId }),
      agentPreset: SECURITY_MINING_AGENT_PRESET,
    })
    if (created.sessionId !== sessionId) {
      throw new MiningControllerError(
        'MINING_SESSION_BINDING_CONFLICT',
        `Reserved Session '${sessionId}' could not be created under its deterministic identity.`,
      )
    }
    const live = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('error' in live) throw live.error
    this.prepareMiningAgent(live.agent)
    return live.agent
  }

  private prepareMiningAgent(agent: Agent): void {
    const preset = this.ctx.agentPresets.composedPreset(agent.ctx)
    if (preset !== SECURITY_MINING_AGENT_PRESET) {
      throw new MiningControllerError(
        'MINING_SESSION_TOOLSET_UNAVAILABLE',
        `Mining Session '${agent.id}' composed preset '${preset ?? 'none'}', not '${SECURITY_MINING_AGENT_PRESET}'.`,
      )
    }
    const tools = this.ctx.tools.getAll(agent)
    const names = new Set(tools.map(tool => tool.name))
    const missing = SECURITY_MINING_REQUIRED_TOOLS.filter(name => !names.has(name))
    if (missing.length > 0) {
      throw new MiningControllerError(
        'MINING_SESSION_TOOLSET_UNAVAILABLE',
        `Mining Session '${agent.id}' is missing required tools: ${missing.join(', ')}. Rebuild artifacts and restart the security profile.`,
      )
    }
    if (!this.restrictedAgents.has(agent)) {
      agent.ctx.tools.restrict({ allow: [] })
      this.restrictedAgents.add(agent)
    }
    const unexpected = this.ctx.tools.getAll(agent).map(tool => tool.name)
      .filter(name => !SECURITY_MINING_ALLOWED_TOOLS.has(name))
    if (unexpected.length > 0) {
      throw new MiningControllerError(
        'MINING_SESSION_TOOLSET_UNAVAILABLE',
        `Mining Session '${agent.id}' still exposes tools outside its fixed lifecycle: ${unexpected.join(', ')}.`,
      )
    }
  }

  private ensureBindingRecord(agent: Agent, binding: MiningSessionBinding): void {
    const current = this.bindingProjection.stateOf(agent.session).binding
    if (current !== null
      && (current.operationId !== binding.operationId || current.projectId !== binding.projectId)) {
      throw new MiningControllerError(
        'MINING_SESSION_BINDING_CONFLICT',
        `Session '${binding.sessionId}' already belongs to mining project '${current.projectId}'.`,
      )
    }
    if (current === null) appendPluginRecord(agent.session, MINING_PROJECT_BOUND_RECORD, binding)
    const projected = this.bindingProjection.stateOf(agent.session).binding
    if (projected?.operationId !== binding.operationId || projected.projectId !== binding.projectId) {
      throw new MiningControllerError(
        'MINING_SESSION_BINDING_CONFLICT',
        `Session '${binding.sessionId}' did not project its mining binding.`,
      )
    }
  }

  private ensureObjective(agent: Agent, binding: MiningSessionBinding): void {
    if (this.bindingProjection.stateOf(agent.session).objectiveOperationIds.includes(binding.operationId)) return
    agent.followup(createUserMessage({
      content: [{
        type: 'text',
        text: `Security mining project: ${binding.title}\n\nObjective: ${binding.objective}`,
      }],
      source: {
        kind: 'security-mining-objective',
        operationId: binding.operationId,
        projectId: binding.projectId,
      },
    }))
  }

  private async acquire(
    projectId: MiningProjectId,
    operationId: MiningSessionOperationId,
    signal: AbortSignal,
  ): Promise<MiningRunValue> {
    let project = this.requireProject(projectId)
    if (project.state.kind === 'draft') {
      project = await this.ctx.securityMining.startAcquisition({
        operationId: miningOperation(operationId, 'start-acquisition'),
        projectId,
        expectedRevision: project.revision,
      })
    }
    if (project.state.kind === 'acquiring') {
      const snapshot = await this.ctx.securityMining.captureSnapshot({ source: project.source, signal })
      project = await this.ctx.securityMining.completeAcquisition({
        operationId: miningOperation(operationId, 'complete-acquisition'),
        projectId,
        expectedRevision: project.revision,
        snapshotId: snapshot.id,
      })
      return { kind: 'snapshot', project, snapshot }
    }
    const snapshotId = requireSnapshot(project)
    const snapshot = this.ctx.securityMining.snapshot(snapshotId)
    if (snapshot === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_BINDING_CONFLICT',
        `Mining project '${project.id}' refers to missing snapshot '${snapshotId}'.`,
      )
    }
    return { kind: 'snapshot', project, snapshot }
  }

  private requireBinding(sessionId: import('@deepseek-ai/dsh-session').SessionId): MiningSessionBinding {
    const binding = this.journal.binding(sessionId)
    if (binding === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_NOT_FOUND',
        `Session '${sessionId}' is not bound to a mining-v2 project.`,
      )
    }
    return binding
  }

  private requireProject(projectId: MiningProjectId): MiningProject {
    const project = this.ctx.securityMining.project(projectId)
    if (project === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_NOT_FOUND',
        `Mining project '${projectId}' does not exist.`,
      )
    }
    return project
  }

  private viewForProject(projectId: MiningProjectId): MiningProjectView {
    const binding = this.journal.bindingByProject(projectId)
    if (binding === undefined) {
      throw new MiningControllerError(
        'MINING_SESSION_NOT_FOUND',
        `Mining project '${projectId}' has no dedicated Session binding.`,
      )
    }
    return this.view(binding)
  }

  private view(binding: MiningSessionBinding): MiningProjectView {
    const project = this.requireProject(binding.projectId)
    const report = hasReport(project) ? this.ctx.securityMining.report(project.id) : null
    return {
      binding,
      project,
      findings: this.ctx.securityMining.findings(project.id),
      analyzerRuns: this.ctx.securityMining.analyzerRuns().filter(run => run.projectId === project.id),
      dynamicValidationRuns: this.ctx.securityMining.dynamicValidationRuns(project.id),
      stageRuns: this.ctx.securityMining.stageRuns(project.id),
      reviewBatches: this.ctx.securityMining.reviewBatches(project.id),
      report,
    }
  }

  private changed(sessionId: import('@deepseek-ai/dsh-session').SessionId): void {
    this.ctx.emit('security-mining/changed', sessionId)
  }

  private changedAll(): void {
    for (const binding of this.journal.bindings()) this.changed(binding.sessionId)
  }

  private track<T>(task: Promise<T>): void {
    this.pending.add(task)
    void task.finally(() => { this.pending.delete(task) }).catch(() => {})
  }
}

function resolveCreateRequest(request: CreateMiningSessionRequest): CreateMiningSessionRequest {
  const title = request.title.trim()
  const objective = request.objective.trim()
  if (title.length === 0 || objective.length === 0) {
    throw new MiningControllerError(
      'MINING_SESSION_INVALID_REQUEST',
      'Mining project title and objective must not be empty.',
    )
  }
  if (request.workspaceId !== undefined && request.cwd !== undefined) {
    throw new MiningControllerError(
      'MINING_SESSION_INVALID_REQUEST',
      'Mining Session creation accepts workspaceId or cwd, not both.',
    )
  }
  let placement: Pick<CreateMiningSessionRequest, 'workspaceId' | 'cwd'>
  if (request.workspaceId !== undefined) {
    placement = { workspaceId: request.workspaceId }
  } else {
    const cwd = request.cwd?.trim() || process.cwd()
    if (!isAbsolute(cwd)) {
      throw new MiningControllerError('MINING_SESSION_INVALID_REQUEST', 'Mining Session cwd must be absolute.')
    }
    placement = { cwd }
  }
  return {
    operationId: request.operationId,
    title,
    objective,
    source: resolveSource(request.source),
    ...(request.origin === undefined ? {} : { origin: request.origin }),
    extensions: request.extensions ?? [],
    ...placement,
  }
}

function resolveAdoptionRequest(request: AdoptMiningSessionRequest): AdoptMiningSessionRequest {
  const objective = request.objective.trim()
  if (objective.length === 0) {
    throw new MiningControllerError('MINING_SESSION_INVALID_REQUEST', 'Mining adoption objective must not be empty.')
  }
  const cwd = request.cwd?.trim() || process.cwd()
  if (!isAbsolute(cwd)) {
    throw new MiningControllerError('MINING_SESSION_INVALID_REQUEST', 'Mining Session cwd must be absolute.')
  }
  return { operationId: request.operationId, projectId: request.projectId, objective, cwd }
}

function resolveSource(source: MiningSource): MiningSource {
  switch (source.kind) {
    case 'local-directory': {
      const path = source.path.trim()
      if (!isAbsolute(path)) {
        throw new MiningControllerError(
          'MINING_SESSION_INVALID_REQUEST',
          'A local mining source must be an absolute directory path.',
        )
      }
      return { kind: 'local-directory', path }
    }
    case 'git': {
      let url: URL
      try {
        url = new URL(source.url)
      } catch (error) {
        throw new MiningControllerError('MINING_SESSION_INVALID_REQUEST', 'Mining Git source URL is invalid.', { cause: error })
      }
      const revision = source.revision.trim()
      if (url.protocol !== 'https:' || revision.length === 0) {
        throw new MiningControllerError(
          'MINING_SESSION_INVALID_REQUEST',
          'A Git mining source requires an HTTPS URL and a non-empty revision.',
        )
      }
      return { kind: 'git', url: url.href, revision }
    }
    default:
      return assertNever(source)
  }
}

function miningOperation(operationId: MiningSessionOperationId, step: string): MiningOperationId {
  return brandString<MiningOperationId>(`${operationId}:${step}`)
}

function reviewerIdentity(principal: Principal): MiningHumanReviewerId {
  const digest = createHash('sha256').update(canonicalJson(principal)).digest('hex').slice(0, 24)
  return brandString<MiningHumanReviewerId>(`human_${digest}`)
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

function requireSnapshot(project: MiningProject): NonNullable<MiningProject['snapshotId']> {
  const snapshotId = project.snapshotId
  if (snapshotId === undefined) {
    throw new MiningControllerError(
      'MINING_SESSION_INVALID_REQUEST',
      `Mining project '${project.id}' has no bound source snapshot.`,
    )
  }
  return snapshotId
}

function hasReport(project: MiningProject): boolean {
  return project.state.kind === 'awaiting-machine-review'
    || project.state.kind === 'awaiting-signoff'
    || project.state.kind === 'completed'
}

function remoteFailure(error: unknown): Error {
  if (remoteErrorOf(error) !== undefined) return error as Error
  if (error instanceof MiningControllerError || error instanceof MiningError) {
    return new RemoteError('security-mining/failed', error.message, { code: error.code })
  }
  return new RemoteError('security-mining/failed', errorMessage(error), { code: 'MINING_UNEXPECTED' })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default SecurityMiningController
