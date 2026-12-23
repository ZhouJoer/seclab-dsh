/** Serialized durable project journal with idempotent revision-guarded mutations. */

import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { MiningError } from './error.ts'
import {
  miningDomain,
  type StoredMiningAnalyzerRun,
  type StoredMiningDynamicValidationRun,
  type StoredMiningReviewBatch,
  type StoredMiningStageRun,
  type MiningFindingOperationReceipt,
  type MiningOperationReceipt,
  type StoredMiningFinding,
  type StoredMiningProject,
} from './domain.ts'
import {
  MINING_CHECKS,
  type CancelMiningProjectRequest, type CompleteMiningAcquisitionRequest, type CompleteMiningAnalysisRequest,
  type CompleteMiningMachineReviewRequest, type CompleteMiningSignoffRequest, type CompleteMiningValidationRequest,
  type CreateMiningProjectRequest, type FailMiningProjectRequest, type MiningActiveProjectState,
  type MiningAnalyzerId, type MiningAnalyzerRun, type MiningAnalyzerRunId, type MiningAnalyzerRunState,
  type MiningConfirmedFinding, type MiningDynamicValidationResult, type MiningDynamicValidationRun,
  type MiningDynamicValidationRunState,
  type MiningFinding, type MiningFindingId, type MiningMachineRunId, type MiningOperationId, type MiningProject,
  type MiningExtensionPlan, type MiningExtensionPlanEntry, type MiningProjectId, type MiningProjectIntentRequest,
  type MiningReport, type MiningReportId,
  type MiningReviewBatch, type MiningReviewBatchId, type MiningReviewBatchState, type MiningReviewRun,
  type MiningReviewRunState, type MiningReviewTaskResult, type MiningReviewWorkerId, type MiningSnapshot,
  type MiningSnapshotId, type MiningSourceLocation, type ProposeMiningFindingRequest, type ResumeMiningProjectRequest,
  type RunMiningDynamicValidationRequest, type SignoffMiningFindingRequest, type StartMiningAcquisitionRequest,
  type MiningStageRun, type MiningStageRunId, type MiningStageRunState,
} from './types.ts'

type MiningDomain = Domain<typeof miningDomain>
type MiningAnalyzerTerminalState = Exclude<MiningAnalyzerRunState, { kind: 'running' }>
type MiningDynamicValidationTerminalState = Exclude<MiningDynamicValidationRunState, { kind: 'running' }>
type MiningReviewRunTerminalState = Exclude<MiningReviewRunState, { kind: 'running' }>
type MiningReviewBatchTerminalState = Exclude<MiningReviewBatchState, { kind: 'running' }>
type MiningStageRunTerminalState = Exclude<MiningStageRunState, { kind: 'running' }>

interface CreateStoredMiningProjectRequest extends CreateMiningProjectRequest {
  readonly extensionPlan: MiningExtensionPlan
}

const retryOriginalOperationSemantics = {
  owner: 'caller',
  outcome: 'not-committed',
  retry: 'same-operation',
  cancellation: 'not-applicable',
} as const

type MiningLifecycleIntent =
  | { readonly kind: 'start-acquisition' }
  | { readonly kind: 'source-ready'; readonly snapshotId: MiningSnapshotId }
  | { readonly kind: 'analysis-complete' }
  | { readonly kind: 'validation-complete'; readonly reportId: MiningReportId }
  | { readonly kind: 'machine-review-complete'; readonly reviewBatchId: MiningReviewBatchId }
  | { readonly kind: 'signoff-complete'; readonly reviewerId: SignoffMiningFindingRequest['reviewerId'] }
  | {
    readonly kind: 'fail'
    readonly phase: FailMiningProjectRequest['phase']
    readonly code: FailMiningProjectRequest['code']
  }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'resume' }

/** Result of idempotently opening one analyzer run. */
export interface MiningAnalyzerRunStart {
  readonly run: MiningAnalyzerRun
  /** Whether the caller must execute or resume this run. */
  readonly execute: boolean
}

/** Result of idempotently opening one dynamic-validation run. */
export interface MiningDynamicValidationRunStart {
  readonly run: MiningDynamicValidationRun
  /** Whether the caller must execute or resume this run. */
  readonly execute: boolean
}

/** Result of idempotently opening one machine-review batch. */
export interface MiningReviewBatchStart {
  readonly batch: MiningReviewBatch
  /** Whether the caller must execute or resume this batch. */
  readonly execute: boolean
}

/** Result of idempotently opening one extension-stage attempt. */
export interface MiningStageRunStart {
  readonly run: MiningStageRun
  /** Whether the caller must execute this attempt. */
  readonly execute: boolean
}

/** Storage dependency required by the journal. */
export interface MiningJournalContext {
  readonly storageDomain: {
    open(spec: typeof miningDomain): Promise<MiningDomain>
  }
  /** Notify live readers after one serialized journal operation settles successfully. */
  readonly miningMutationCommitted?: () => void
}

/** Durable project journal; one instance is the sole writer of its open domain. */
export class MiningProjectJournal {
  private domain: MiningDomain | undefined
  private writes: Promise<void> = Promise.resolve()

  /** @param ctx - Context carrying the routed storage-domain facility. */
  constructor(private readonly ctx: MiningJournalContext) {}

  /**
   * Open the journal domain.
   * @returns resolution after persisted records have passed schema validation.
   */
  async open(): Promise<void> {
    this.domain = await this.ctx.storageDomain.open(miningDomain)
  }

  /**
   * Mark work that the previous process left active as interrupted.
   * @param interruptedAt - Timestamp recorded on recovered active projects.
   * @returns counts of every active durable record moved to `interrupted`.
   */
  recoverInterrupted(interruptedAt: number): Promise<{
    projects: number
    analyzerRuns: number
    dynamicValidationRuns: number
    reviewRuns: number
    reviewBatches: number
    stageRuns: number
  }> {
    return this.enqueue(async () => {
      const projects = this.projectsTable()
      let recoveredProjects = 0
      for (const [id, stored] of projects.entries()) {
        if (!isActive(stored.state)) continue
        const next = publicProject({
          ...stored,
          revision: stored.revision + 1,
          state: { kind: 'interrupted', previous: stored.state, interruptedAt },
          updatedAt: interruptedAt,
        })
        await projects.put(id, { ...next, operations: stored.operations })
        recoveredProjects += 1
      }
      const analyzerRuns = this.analyzerRunsTable()
      let recoveredAnalyzerRuns = 0
      for (const [id, stored] of analyzerRuns.entries()) {
        if (stored.state.kind !== 'running') continue
        await analyzerRuns.put(id, {
          ...stored,
          state: {
            kind: 'interrupted',
            startedAt: stored.state.startedAt,
            interruptedAt,
          },
        })
        recoveredAnalyzerRuns += 1
      }
      const dynamicValidationRuns = this.dynamicValidationRunsTable()
      let recoveredDynamicValidationRuns = 0
      for (const [id, stored] of dynamicValidationRuns.entries()) {
        if (stored.state.kind !== 'running') continue
        await dynamicValidationRuns.put(id, {
          ...stored,
          state: { kind: 'interrupted', startedAt: stored.state.startedAt, interruptedAt },
        })
        recoveredDynamicValidationRuns += 1
      }
      const reviewRuns = this.reviewRunsTable()
      let recoveredReviewRuns = 0
      for (const [id, stored] of reviewRuns.entries()) {
        if (stored.state.kind !== 'running') continue
        await reviewRuns.put(id, {
          ...stored,
          state: { kind: 'interrupted', startedAt: stored.state.startedAt, interruptedAt },
        })
        recoveredReviewRuns += 1
      }
      const reviewBatches = this.reviewBatchesTable()
      let recoveredReviewBatches = 0
      for (const [id, stored] of reviewBatches.entries()) {
        if (stored.state.kind !== 'running') continue
        await reviewBatches.put(id, {
          ...stored,
          state: { kind: 'interrupted', startedAt: stored.state.startedAt, interruptedAt },
        })
        recoveredReviewBatches += 1
      }
      const stageRuns = this.stageRunsTable()
      let recoveredStageRuns = 0
      for (const [id, stored] of stageRuns.entries()) {
        if (stored.state.kind !== 'running') continue
        await stageRuns.put(id, {
          ...stored,
          state: { kind: 'interrupted', startedAt: stored.state.startedAt, interruptedAt },
        })
        recoveredStageRuns += 1
      }
      return {
        projects: recoveredProjects,
        analyzerRuns: recoveredAnalyzerRuns,
        dynamicValidationRuns: recoveredDynamicValidationRuns,
        reviewRuns: recoveredReviewRuns,
        reviewBatches: recoveredReviewBatches,
        stageRuns: recoveredStageRuns,
      }
    })
  }

  /**
   * Open one idempotent durable extension-stage attempt.
   * @param request - Locked plan entry, input digest, retry link and caller operation.
   * @param now - Timestamp owned by the service.
   * @returns a terminal replay or a newly created running attempt.
   */
  beginStageRun(
    request: {
      readonly operationId: MiningOperationId
      readonly projectId: MiningProjectId
      readonly entry: MiningExtensionPlanEntry
      readonly inputDigest: string
      readonly retryOf?: MiningStageRunId
    },
    now: number,
  ): Promise<MiningStageRunStart> {
    return this.enqueue(async () => {
      const project = this.requireProject(request.projectId)
      const locked = project.extensionPlan?.entries.find(entry => entry.id === request.entry.id)
      if (locked === undefined || locked.version !== request.entry.version || locked.slot !== request.entry.slot) {
        throw new MiningError(
          'MINING_EXTENSION_PLAN_INVALID',
          `Mining extension '${request.entry.id}' is not locked for project '${request.projectId}'.`,
        )
      }
      if (request.retryOf !== undefined) this.assertStageRetry(request, locked)
      const id = stageRunIdFor(request.operationId)
      const fingerprint = stageRunFingerprint(request)
      const runs = this.stageRunsTable()
      const existing = runs.get(id)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningError(
            'MINING_OPERATION_REUSED',
            `Mining operation '${request.operationId}' was already used for different extension input.`,
          )
        }
        return { run: publicStageRun(existing), execute: existing.state.kind === 'running' }
      }
      const run: StoredMiningStageRun = {
        id,
        operationId: request.operationId,
        projectId: request.projectId,
        extensionId: locked.id,
        extensionVersion: locked.version,
        slot: locked.slot,
        inputDigest: request.inputDigest,
        ...request.retryOf === undefined ? {} : { retryOf: request.retryOf },
        state: { kind: 'running', startedAt: now },
        fingerprint,
      }
      await runs.put(id, run)
      return { run: publicStageRun(run), execute: true }
    })
  }

  /**
   * Settle one active extension-stage attempt.
   * @param id - Durable attempt identity.
   * @param state - Completed, failed, blocked or cancelled state.
   * @returns detached settled attempt.
   */
  finishStageRun(id: MiningStageRunId, state: MiningStageRunTerminalState): Promise<MiningStageRun> {
    return this.enqueue(async () => {
      const runs = this.stageRunsTable()
      const current = runs.get(id)
      if (current === undefined) {
        throw new MiningError('MINING_STAGE_RUN_NOT_FOUND', `Mining stage run '${id}' does not exist.`)
      }
      if (current.state.kind !== 'running') return publicStageRun(current)
      const settled: StoredMiningStageRun = { ...current, state }
      await runs.put(id, settled)
      return publicStageRun(settled)
    })
  }

  /**
   * Read one durable extension-stage attempt.
   * @param id - Attempt identity.
   * @returns detached attempt, or `undefined` when absent.
   */
  stageRun(id: MiningStageRunId): MiningStageRun | undefined {
    const run = this.stageRunsTable().get(id)
    return run === undefined ? undefined : publicStageRun(run)
  }

  /**
   * List durable extension attempts.
   * @param projectId - Optional owning project.
   * @returns attempts ordered by start time and identity.
   */
  stageRuns(projectId?: MiningProjectId): MiningStageRun[] {
    return [...this.stageRunsTable().entries()]
      .map(([, run]) => run)
      .filter(run => projectId === undefined || run.projectId === projectId)
      .map(publicStageRun)
      .sort((left, right) => left.state.startedAt - right.state.startedAt || left.id.localeCompare(right.id))
  }

  /**
   * Open one idempotent durable analyzer run.
   * @param request - Project, snapshot, analyzer, retry link and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns a terminal replay, a resumable running record, or a newly created running record.
   */
  beginAnalyzerRun(
    request: {
      readonly operationId: MiningOperationId
      readonly projectId: MiningProjectId
      readonly snapshotId: MiningSnapshotId
      readonly analyzerId: MiningAnalyzerId
      readonly retryOf?: MiningAnalyzerRunId
    },
    now: number,
  ): Promise<MiningAnalyzerRunStart> {
    return this.enqueue(async () => {
      this.assertProjectSnapshot(request.projectId, request.snapshotId)
      if (request.retryOf !== undefined) this.assertAnalyzerRetry(request)
      const id = analyzerRunIdFor(request.operationId)
      const fingerprint = analyzerRunFingerprint(request)
      const runs = this.analyzerRunsTable()
      const existing = runs.get(id)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningError(
            'MINING_OPERATION_REUSED',
            `Mining operation '${request.operationId}' was already used for different input.`,
          )
        }
        return { run: publicAnalyzerRun(existing), execute: existing.state.kind === 'running' }
      }
      const run: StoredMiningAnalyzerRun = {
        id,
        operationId: request.operationId,
        fingerprint,
        projectId: request.projectId,
        analyzerId: request.analyzerId,
        snapshotId: request.snapshotId,
        ...request.retryOf === undefined ? {} : { retryOf: request.retryOf },
        state: { kind: 'running', startedAt: now },
      }
      await runs.put(id, run)
      return { run: publicAnalyzerRun(run), execute: true }
    })
  }

  /**
   * Replace one running analyzer record with its durable terminal state.
   * @param id - Analyzer run identity.
   * @param state - Completed, failed, cancelled or interrupted state.
   * @returns detached terminal run record.
   */
  finishAnalyzerRun(id: MiningAnalyzerRunId, state: MiningAnalyzerTerminalState): Promise<MiningAnalyzerRun> {
    return this.enqueue(async () => {
      const runs = this.analyzerRunsTable()
      const stored = runs.get(id)
      if (stored === undefined) {
        throw new MiningError('MINING_ANALYZER_RUN_NOT_FOUND', `Mining analyzer run '${id}' does not exist.`)
      }
      if (stored.state.kind !== 'running') return publicAnalyzerRun(stored)
      const next: StoredMiningAnalyzerRun = { ...stored, state }
      await runs.put(id, next)
      return publicAnalyzerRun(next)
    })
  }

  /**
   * Read one analyzer run.
   * @param id - Durable analyzer run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  analyzerRun(id: MiningAnalyzerRunId): MiningAnalyzerRun | undefined {
    const run = this.analyzerRunsTable().get(id)
    return run === undefined ? undefined : publicAnalyzerRun(run)
  }

  /**
   * List analyzer runs, optionally restricted to one snapshot.
   * @param snapshotId - Optional immutable source identity.
   * @returns detached records in start-time and identity order.
   */
  analyzerRuns(snapshotId?: MiningSnapshotId): MiningAnalyzerRun[] {
    return [...this.analyzerRunsTable().entries()]
      .map(([, run]) => run)
      .filter(run => snapshotId === undefined || run.snapshotId === snapshotId)
      .map(publicAnalyzerRun)
      .sort((left, right) => left.state.startedAt - right.state.startedAt || left.id.localeCompare(right.id))
  }

  /**
   * Open one idempotent durable dynamic-validation run.
   * @param request - Project, validator, hypothesis, retry link and caller idempotency key.
   * @param snapshotId - Snapshot already bound to the project.
   * @param now - Timestamp owned by the service.
   * @returns a terminal replay, a resumable running record, or a newly created running record.
   */
  beginDynamicValidationRun(
    request: RunMiningDynamicValidationRequest,
    snapshotId: MiningSnapshotId,
    now: number,
  ): Promise<MiningDynamicValidationRunStart> {
    return this.enqueue(async () => {
      const project = this.assertProjectSnapshot(request.projectId, snapshotId)
      if (project.state.kind !== 'validating') {
        throw new MiningError(
          'MINING_INVALID_TRANSITION',
          `Mining project '${project.id}' runs dynamic validation only while validating, not '${project.state.kind}'.`,
        )
      }
      this.assertNoPendingReport(project)
      const snapshot = this.snapshotsTable().get(snapshotId)
      if (snapshot === undefined) {
        throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${snapshotId}' does not exist.`)
      }
      assertSnapshotLocations(snapshot, request.subject.locations, 'MINING_SOURCE_INVALID')
      if (request.retryOf !== undefined) this.assertDynamicValidationRetry(request, snapshotId)
      const id = dynamicValidationRunIdFor(request.operationId)
      const fingerprint = dynamicValidationFingerprint(request, snapshotId)
      const runs = this.dynamicValidationRunsTable()
      const existing = runs.get(id)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningError(
            'MINING_OPERATION_REUSED',
            `Mining operation '${request.operationId}' was already used for different input.`,
          )
        }
        return { run: publicDynamicValidationRun(existing), execute: existing.state.kind === 'running' }
      }
      const run: StoredMiningDynamicValidationRun = {
        id,
        operationId: request.operationId,
        fingerprint,
        projectId: request.projectId,
        snapshotId,
        validatorId: request.validatorId,
        subject: cloneValidationSubject(request.subject),
        ...request.retryOf === undefined ? {} : { retryOf: request.retryOf },
        state: { kind: 'running', startedAt: now },
      }
      await runs.put(id, run)
      return { run: publicDynamicValidationRun(run), execute: true }
    })
  }

  /**
   * Replace one running dynamic-validation record with its durable terminal state.
   * @param id - Dynamic-validation run identity.
   * @param state - Completed, failed, cancelled or interrupted state.
   * @returns detached terminal run record.
   */
  finishDynamicValidationRun(
    id: MiningMachineRunId,
    state: MiningDynamicValidationTerminalState,
  ): Promise<MiningDynamicValidationRun> {
    return this.enqueue(async () => {
      const runs = this.dynamicValidationRunsTable()
      const stored = runs.get(id)
      if (stored === undefined) {
        throw new MiningError('MINING_DYNAMIC_RUN_NOT_FOUND', `Mining dynamic-validation run '${id}' does not exist.`)
      }
      if (stored.state.kind !== 'running') return publicDynamicValidationRun(stored)
      const next: StoredMiningDynamicValidationRun = { ...stored, state }
      await runs.put(id, next)
      return publicDynamicValidationRun(next)
    })
  }

  /**
   * Read one durable dynamic-validation run.
   * @param id - Run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  dynamicValidationRun(id: MiningMachineRunId): MiningDynamicValidationRun | undefined {
    const run = this.dynamicValidationRunsTable().get(id)
    return run === undefined ? undefined : publicDynamicValidationRun(run)
  }

  /**
   * List durable dynamic-validation runs.
   * @param projectId - Optional owning project.
   * @returns records ordered by start time and identity.
   */
  dynamicValidationRuns(projectId?: MiningProjectId): MiningDynamicValidationRun[] {
    return [...this.dynamicValidationRunsTable().entries()]
      .map(([, run]) => run)
      .filter(run => projectId === undefined || run.projectId === projectId)
      .map(publicDynamicValidationRun)
      .sort((left, right) => left.state.startedAt - right.state.startedAt || left.id.localeCompare(right.id))
  }

  /**
   * Open one idempotent durable machine-review batch.
   * @param request - Operation, project, worker and fixed finding order.
   * @param now - Timestamp owned by the service.
   * @returns a terminal replay, a resumed interrupted batch, or a newly created running record.
   */
  beginReviewBatch(
    request: {
      readonly operationId: MiningOperationId
      readonly projectId: MiningProjectId
      readonly workerId: MiningReviewWorkerId
      readonly findingIds: readonly MiningFindingId[]
    },
    now: number,
  ): Promise<MiningReviewBatchStart> {
    return this.enqueue(async () => {
      const project = this.requireProject(request.projectId)
      if (project.state.kind !== 'awaiting-machine-review') {
        throw new MiningError(
          'MINING_INVALID_TRANSITION',
          `Mining project '${project.id}' runs machine review only while awaiting machine review, not '${project.state.kind}'.`,
        )
      }
      const id = reviewBatchIdFor(request.operationId)
      const fingerprint = reviewBatchFingerprint(request)
      const batches = this.reviewBatchesTable()
      const existing = batches.get(id)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningError(
            'MINING_OPERATION_REUSED',
            `Mining operation '${request.operationId}' was already used for different input.`,
          )
        }
        if (existing.state.kind === 'running') {
          return { batch: publicReviewBatch(existing), execute: true }
        }
        if (existing.state.kind === 'interrupted') {
          const resumed: StoredMiningReviewBatch = {
            ...existing,
            state: { kind: 'running', startedAt: now },
          }
          await batches.put(id, resumed)
          return { batch: publicReviewBatch(resumed), execute: true }
        }
        return { batch: publicReviewBatch(existing), execute: false }
      }
      const pending = [...batches.entries()]
        .map(([, batch]) => batch)
        .find(batch => batch.projectId === request.projectId
          && (batch.state.kind === 'running' || batch.state.kind === 'interrupted'))
      if (pending !== undefined) {
        throw new MiningError(
          'MINING_REVIEW_BATCH_INCOMPLETE',
          `Mining project '${request.projectId}' has an unfinished review batch; retry operation '${pending.operationId}'.`,
          { semantics: retryOriginalOperationSemantics },
        )
      }
      const batch: StoredMiningReviewBatch = {
        id,
        operationId: request.operationId,
        fingerprint,
        projectId: request.projectId,
        workerId: request.workerId,
        findingIds: [...request.findingIds],
        state: { kind: 'running', startedAt: now },
      }
      await batches.put(id, batch)
      return { batch: publicReviewBatch(batch), execute: true }
    })
  }

  /**
   * Open the durable worker attempt for one finding in a running batch.
   * @param batchId - Owning durable batch.
   * @param findingId - Fixed batch target.
   * @param now - Timestamp owned by the service.
   * @returns existing attempt or a newly created running record.
   */
  beginReviewRun(batchId: MiningReviewBatchId, findingId: MiningFindingId, now: number): Promise<MiningReviewRun> {
    return this.enqueue(async () => {
      const batch = this.reviewBatchesTable().get(batchId)
      if (batch === undefined) {
        throw new MiningError('MINING_REVIEW_BATCH_NOT_FOUND', `Mining review batch '${batchId}' does not exist.`)
      }
      if (batch.state.kind !== 'running' || !batch.findingIds.includes(findingId)) {
        throw new MiningError(
          'MINING_REVIEW_BATCH_INCOMPLETE',
          `Mining review batch '${batchId}' cannot start finding '${findingId}' while '${batch.state.kind}'.`,
        )
      }
      const id = reviewRunIdFor(batchId, findingId)
      const runs = this.reviewRunsTable()
      const existing = runs.get(id)
      if (existing !== undefined) {
        if (existing.state.kind !== 'interrupted') return publicReviewRun(existing)
        const resumed: MiningReviewRun = { ...existing, state: { kind: 'running', startedAt: now } }
        await runs.put(id, resumed)
        return publicReviewRun(resumed)
      }
      const run: MiningReviewRun = {
        id,
        batchId,
        projectId: batch.projectId,
        findingId,
        workerId: batch.workerId,
        state: { kind: 'running', startedAt: now },
      }
      await runs.put(id, run)
      return publicReviewRun(run)
    })
  }

  /**
   * Persist one worker decision before applying it to the finding journal.
   * @param id - Review run identity.
   * @param decision - Independent worker decision and rationale.
   * @param now - Timestamp owned by the service.
   * @returns detached completed review run.
   */
  recordReviewDecision(
    id: MiningMachineRunId,
    decision: { readonly decision: 'accept' | 'reject'; readonly rationale: string },
    now: number,
  ): Promise<MiningReviewRun> {
    return this.finishReviewRun(id, {
      kind: 'completed',
      startedAt: this.requireReviewRun(id).state.startedAt,
      completedAt: now,
      decision: decision.decision,
      rationale: decision.rationale,
    })
  }

  /**
   * Finish one running review attempt without a decision.
   * @param id - Review run identity.
   * @param state - Failed, cancelled or interrupted terminal state.
   * @returns detached terminal review run.
   */
  finishReviewRun(id: MiningMachineRunId, state: MiningReviewRunTerminalState): Promise<MiningReviewRun> {
    return this.enqueue(async () => {
      const runs = this.reviewRunsTable()
      const stored = runs.get(id)
      if (stored === undefined) {
        throw new MiningError('MINING_REVIEW_RUN_NOT_FOUND', `Mining review run '${id}' does not exist.`)
      }
      if (stored.state.kind !== 'running') return publicReviewRun(stored)
      const next: MiningReviewRun = { ...stored, state }
      await runs.put(id, next)
      return publicReviewRun(next)
    })
  }

  /**
   * Apply one already durable worker decision to its finding exactly once.
   * @param id - Completed review run identity.
   * @param now - Timestamp owned by the service.
   * @returns durable reviewed finding.
   */
  applyReviewRun(id: MiningMachineRunId, now: number): Promise<MiningFinding> {
    return this.enqueue(async () => {
      const runs = this.reviewRunsTable()
      const run = runs.get(id)
      if (run === undefined) {
        throw new MiningError('MINING_REVIEW_RUN_NOT_FOUND', `Mining review run '${id}' does not exist.`)
      }
      if (run.state.kind !== 'completed') {
        throw new MiningError('MINING_REVIEW_BATCH_INCOMPLETE', `Mining review run '${id}' has no durable decision.`)
      }
      const findings = this.findingsTable()
      const stored = findings.get(run.findingId)
      if (stored === undefined) {
        throw new MiningError('MINING_FINDING_NOT_FOUND', `Mining finding '${run.findingId}' does not exist.`)
      }
      const operationId = reviewApplicationOperationId(id)
      const fingerprint = JSON.stringify(['review-run', id, run.state.decision, run.state.rationale])
      const receipt = stored.operations[operationId]
      let next: MiningFinding
      if (receipt !== undefined) {
        next = replayFindingReceipt(operationId, receipt, fingerprint)
      } else {
        if (stored.disposition.kind !== 'awaiting-machine-review') return findingNotReviewable(stored)
        if (id === stored.evidence.producerRunId) {
          throw new MiningError(
            'MINING_REVIEW_NOT_INDEPENDENT',
            `Machine run '${id}' produced the evidence and cannot independently review it.`,
          )
        }
        next = {
          ...publicFinding(stored),
          disposition: run.state.decision === 'accept'
            ? {
              kind: 'awaiting-human-signoff',
              machineReview: { reviewerRunId: id, rationale: run.state.rationale, reviewedAt: run.state.completedAt },
            }
            : { kind: 'rejected', stage: 'machine-review', rationale: run.state.rationale, decidedAt: run.state.completedAt },
          updatedAt: now,
        }
        await findings.put(run.findingId, {
          ...next,
          operations: { ...stored.operations, [operationId]: { fingerprint, result: next } },
        })
      }
      if (run.state.appliedAt === undefined) {
        await runs.put(id, { ...run, state: { ...run.state, appliedAt: now } })
      }
      return publicFinding(next)
    })
  }

  /**
   * Replace one running review batch with its durable terminal state.
   * @param id - Review batch identity.
   * @param state - Completed, cancelled or interrupted state.
   * @returns detached terminal batch record.
   */
  finishReviewBatch(id: MiningReviewBatchId, state: MiningReviewBatchTerminalState): Promise<MiningReviewBatch> {
    return this.enqueue(async () => {
      const batches = this.reviewBatchesTable()
      const stored = batches.get(id)
      if (stored === undefined) {
        throw new MiningError('MINING_REVIEW_BATCH_NOT_FOUND', `Mining review batch '${id}' does not exist.`)
      }
      if (stored.state.kind !== 'running') return publicReviewBatch(stored)
      const next: StoredMiningReviewBatch = { ...stored, state }
      await batches.put(id, next)
      return publicReviewBatch(next)
    })
  }

  /**
   * Read one durable review batch.
   * @param id - Batch identity.
   * @returns detached batch record, or `undefined` when absent.
   */
  reviewBatch(id: MiningReviewBatchId): MiningReviewBatch | undefined {
    const batch = this.reviewBatchesTable().get(id)
    return batch === undefined ? undefined : publicReviewBatch(batch)
  }

  /**
   * Read the deterministic review batch owned by one idempotency key.
   * @param operationId - Caller operation identity.
   * @returns detached batch record, or `undefined` before that operation begins.
   */
  reviewBatchForOperation(operationId: MiningOperationId): MiningReviewBatch | undefined {
    return this.reviewBatch(reviewBatchIdFor(operationId))
  }

  /**
   * List durable review batches.
   * @param projectId - Optional owning project.
   * @returns batches ordered by start time and identity.
   */
  reviewBatches(projectId?: MiningProjectId): MiningReviewBatch[] {
    return [...this.reviewBatchesTable().entries()]
      .map(([, batch]) => batch)
      .filter(batch => projectId === undefined || batch.projectId === projectId)
      .map(publicReviewBatch)
      .sort((left, right) => left.state.startedAt - right.state.startedAt || left.id.localeCompare(right.id))
  }

  /**
   * Read one durable review run.
   * @param id - Worker run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  reviewRun(id: MiningMachineRunId): MiningReviewRun | undefined {
    const run = this.reviewRunsTable().get(id)
    return run === undefined ? undefined : publicReviewRun(run)
  }

  /**
   * List durable review runs.
   * @param batchId - Optional owning batch.
   * @returns runs ordered by start time and identity.
   */
  reviewRuns(batchId?: MiningReviewBatchId): MiningReviewRun[] {
    return [...this.reviewRunsTable().entries()]
      .map(([, run]) => run)
      .filter(run => batchId === undefined || run.batchId === batchId)
      .map(publicReviewRun)
      .sort((left, right) => left.state.startedAt - right.state.startedAt || left.id.localeCompare(right.id))
  }

  /**
   * Create one draft project, or return the first result of an identical retry.
   * @param request - Caller operation, title and source selection.
   * @param now - Timestamp owned by the service.
   * @returns the created project snapshot.
   */
  create(request: CreateStoredMiningProjectRequest, now: number): Promise<MiningProject> {
    return this.enqueue(async () => {
      const projects = this.projectsTable()
      const id = projectIdFor(request.operationId)
      const fingerprint = createFingerprint(request)
      const existing = projects.get(id)
      if (existing !== undefined) return replay(existing, request.operationId, fingerprint)
      const project: MiningProject = {
        id,
        title: request.title,
        source: request.source,
        mode: 'full',
        checks: MINING_CHECKS,
        lifecycleVersion: 3,
        extensionPlan: request.extensionPlan,
        revision: 1,
        state: { kind: 'draft' },
        createdAt: now,
        updatedAt: now,
      }
      const receipt: MiningOperationReceipt = { fingerprint, result: project }
      await projects.put(id, {
        ...project,
        operations: { [request.operationId]: receipt },
      })
      return project
    })
  }

  /**
   * Start immutable source acquisition for one draft project.
   * @param request - Project revision and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the durable acquiring project.
   */
  startAcquisition(request: StartMiningAcquisitionRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'start-acquisition' }, now)
  }

  /**
   * Bind one captured snapshot and enter source analysis.
   * @param request - Project revision, operation and selected snapshot.
   * @param now - Timestamp owned by the service.
   * @returns the durable reviewing project.
   */
  completeAcquisition(request: CompleteMiningAcquisitionRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'source-ready', snapshotId: request.snapshotId }, now)
  }

  /**
   * Finish source analysis and enter finding validation.
   * @param request - Project revision and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the durable validating project.
   */
  completeAnalysis(request: CompleteMiningAnalysisRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'analysis-complete' }, now)
  }

  /**
   * Lock validation inputs and create the service-owned durable report.
   * @param request - Project revision and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the project awaiting machine review with a service-generated report identity.
   */
  completeValidation(request: CompleteMiningValidationRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'validation-complete', reportId: reportIdFor(request.operationId) }, now)
  }

  /**
   * Advance after one durable review batch and every candidate review have settled.
   * @param request - Project revision, operation and durable review batch.
   * @param now - Timestamp owned by the service.
   * @returns the project awaiting authenticated human signoff.
   */
  completeMachineReview(request: CompleteMiningMachineReviewRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'machine-review-complete', reviewBatchId: request.reviewBatchId }, now)
  }

  /**
   * Finalize the durable report under one authenticated human identity.
   * @param request - Project revision, operation and authenticated reviewer.
   * @param now - Timestamp owned by the service.
   * @returns the completed project.
   */
  completeSignoff(request: CompleteMiningSignoffRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'signoff-complete', reviewerId: request.reviewerId }, now)
  }

  /**
   * Stop one nonterminal project with a classified failure.
   * @param request - Project revision, failure phase, code and operation.
   * @param now - Timestamp owned by the service.
   * @returns the failed project.
   */
  failProject(request: FailMiningProjectRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'fail', phase: request.phase, code: request.code }, now)
  }

  /**
   * Cancel one nonterminal project.
   * @param request - Project revision and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the cancelled project.
   */
  cancelProject(request: CancelMiningProjectRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'cancel' }, now)
  }

  /**
   * Resume the exact active state retained by restart recovery.
   * @param request - Project revision and caller idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the resumed project.
   */
  resumeProject(request: ResumeMiningProjectRequest, now: number): Promise<MiningProject> {
    return this.advance(request, { kind: 'resume' }, now)
  }

  /**
   * Submit one evidence-complete major finding for independent review.
   * @param request - Finding content and its evidence.
   * @param now - Timestamp owned by the service.
   * @returns the durable finding awaiting machine review.
   */
  proposeFinding(request: ProposeMiningFindingRequest, now: number): Promise<MiningFinding> {
    return this.enqueue(async () => {
      const project = this.projectsTable().get(request.projectId)
      if (project === undefined) {
        throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
      }
      if (project.state.kind !== 'validating') {
        throw new MiningError(
          'MINING_FINDING_NOT_REVIEWABLE',
          `Mining project '${request.projectId}' accepts findings only while validating, not '${project.state.kind}'.`,
        )
      }
      this.assertNoPendingReport(project)
      validateFinding(request)
      const snapshot = project.snapshotId === undefined ? undefined : this.snapshotsTable().get(project.snapshotId)
      if (snapshot === undefined) {
        throw new MiningError(
          'MINING_EVIDENCE_INCOMPLETE',
          `Mining project '${request.projectId}' has no available source snapshot for finding evidence.`,
        )
      }
      assertSnapshotLocations(snapshot, findingLocations(request), 'MINING_EVIDENCE_INCOMPLETE')
      if (request.evidence.kind === 'dynamic-confirmation') {
        const run = this.dynamicValidationRunsTable().get(request.evidence.producerRunId)
        if (run === undefined || run.projectId !== request.projectId || run.state.kind !== 'completed'
          || run.state.result.kind !== 'confirmed'
          || JSON.stringify(evidenceFingerprint(run.state.result.evidence))
            !== JSON.stringify(evidenceFingerprint(request.evidence))) {
          throw new MiningError(
            'MINING_EVIDENCE_INCOMPLETE',
            'Dynamic finding evidence must match a completed durable validation run from the same project.',
          )
        }
      }
      const findings = this.findingsTable()
      const id = findingIdFor(request.operationId)
      const fingerprint = proposalFingerprint(request)
      const existing = findings.get(id)
      if (existing !== undefined) return replayFinding(existing, request.operationId, fingerprint)
      const finding: MiningFinding = {
        id,
        projectId: request.projectId,
        kind: request.kind,
        severity: request.severity,
        title: request.title,
        summary: request.summary,
        locations: request.locations.map(location => ({ ...location })),
        evidence: cloneEvidence(request.evidence),
        disposition: { kind: 'awaiting-machine-review' },
        createdAt: now,
        updatedAt: now,
      }
      await findings.put(id, {
        ...finding,
        operations: { [request.operationId]: { fingerprint, result: finding } },
      })
      return publicFinding(finding)
    })
  }

  /**
   * Record an authenticated human decision after machine acceptance.
   * @param request - Human identity, decision, rationale and idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the resulting confirmed or rejected finding.
   */
  signoffFinding(request: SignoffMiningFindingRequest, now: number): Promise<MiningFinding> {
    return this.mutateFinding(request.findingId, request.operationId, humanSignoffFingerprint(request), (stored) => {
      if (stored.disposition.kind !== 'awaiting-human-signoff') return findingNotReviewable(stored)
      return {
        ...publicFinding(stored),
        disposition: request.decision === 'accept'
          ? {
            kind: 'confirmed',
            machineReview: stored.disposition.machineReview,
            humanSignoff: { reviewerId: request.reviewerId, rationale: request.rationale, signedAt: now },
          }
          : { kind: 'rejected', stage: 'human-signoff', rationale: request.rationale, decidedAt: now },
        updatedAt: now,
      }
    })
  }

  /**
   * List findings of one project in creation order.
   * @param projectId - Owning project.
   * @returns detached finding snapshots.
   */
  findings(projectId: MiningProjectId): MiningFinding[] {
    return [...this.findingsTable().entries()]
      .map(([, finding]) => finding)
      .filter(finding => finding.projectId === projectId)
      .map(publicFinding)
      .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
  }

  /**
   * Read the latest durable report generation referenced by one project.
   * @param projectId - Project whose current report is requested.
   * @returns the persisted report projection and its exact generation basis.
   */
  report(projectId: MiningProjectId): MiningReport {
    const project = this.get(projectId)
    if (project === undefined) {
      throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${projectId}' does not exist.`)
    }
    const reportId = projectReportId(project)
    if (reportId === undefined) {
      throw new MiningError('MINING_REPORT_NOT_FOUND', `Mining project '${projectId}' has not generated a durable report.`)
    }
    const report = this.reportsTable().get(reportId)
    if (report === undefined || report.project.id !== projectId) {
      throw new MiningError('MINING_REPORT_NOT_FOUND', `Mining report '${reportId}' does not exist for project '${projectId}'.`)
    }
    return publicReport(report)
  }

  /**
   * Read one durable report by service-generated identity.
   * @param id - Report identity.
   * @returns detached report projection, or `undefined` when absent.
   */
  reportById(id: MiningReportId): MiningReport | undefined {
    const report = this.reportsTable().get(id)
    return report === undefined ? undefined : publicReport(report)
  }

  /**
   * Retain one immutable source snapshot by its content identity.
   * @param snapshot - Copied files and coverage manifest.
   * @returns the existing equivalent snapshot or the newly stored snapshot.
   */
  saveSnapshot(snapshot: MiningSnapshot): Promise<MiningSnapshot> {
    return this.enqueue(async () => {
      const snapshots = this.snapshotsTable()
      const existing = snapshots.get(snapshot.id)
      if (existing !== undefined) return publicSnapshot(existing)
      await snapshots.put(snapshot.id, snapshot)
      return publicSnapshot(snapshot)
    })
  }

  /**
   * Read one immutable source snapshot manifest.
   * @param id - Snapshot identity.
   * @returns the manifest, or `undefined` when absent.
   */
  snapshot(id: MiningSnapshotId): MiningSnapshot | undefined {
    const snapshot = this.snapshotsTable().get(id)
    return snapshot === undefined ? undefined : publicSnapshot(snapshot)
  }

  /**
   * Read one current project snapshot.
   * @param id - Project identifier.
   * @returns the project, or `undefined` when it is absent.
   */
  get(id: MiningProjectId): MiningProject | undefined {
    const stored = this.projectsTable().get(id)
    return stored === undefined ? undefined : publicProject(stored)
  }

  /**
   * List current project snapshots by creation time and identifier.
   * @returns stable snapshots detached from internal operation receipts.
   */
  list(): MiningProject[] {
    return [...this.projectsTable().entries()]
      .map(([, project]) => publicProject(project))
      .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
  }

  /**
   * Drain queued writes and close the open domain.
   * @returns resolution after the storage handle is released.
   */
  async close(): Promise<void> {
    await this.writes
    await this.domain?.close()
    this.domain = undefined
  }

  private projectsTable(): KvTable<MiningProjectId, StoredMiningProject> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('projects')
  }

  private findingsTable(): KvTable<MiningFindingId, StoredMiningFinding> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('findings')
  }

  private snapshotsTable(): KvTable<MiningSnapshotId, MiningSnapshot> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('snapshots')
  }

  private analyzerRunsTable(): KvTable<MiningAnalyzerRunId, StoredMiningAnalyzerRun> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('analyzer_runs')
  }

  private dynamicValidationRunsTable(): KvTable<MiningMachineRunId, StoredMiningDynamicValidationRun> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('dynamic_validation_runs')
  }

  private reviewRunsTable(): KvTable<MiningMachineRunId, MiningReviewRun> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('review_runs')
  }

  private reviewBatchesTable(): KvTable<MiningReviewBatchId, StoredMiningReviewBatch> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('review_batches')
  }

  private reportsTable(): KvTable<MiningReportId, MiningReport> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('reports')
  }

  private stageRunsTable(): KvTable<MiningStageRunId, StoredMiningStageRun> {
    if (this.domain === undefined) throw new MiningError('MINING_NOT_READY', 'The security mining journal is not open.')
    return this.domain.table('stage_runs')
  }

  private advance(
    request: MiningProjectIntentRequest,
    intent: MiningLifecycleIntent,
    now: number,
  ): Promise<MiningProject> {
    return this.enqueue(async () => {
      let reportCommitted = false
      try {
        const projects = this.projectsTable()
        const stored = projects.get(request.projectId)
        if (stored === undefined) {
          throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
        }
        const fingerprint = lifecycleFingerprint(intent)
        const receipt = stored.operations[request.operationId]
        if (receipt !== undefined) return replayReceipt(request.operationId, receipt, fingerprint)
        if (stored.revision !== request.expectedRevision) {
          throw new MiningError(
            'MINING_STALE_REVISION',
            `Mining project '${request.projectId}' is at revision ${stored.revision}, not ${request.expectedRevision}.`,
          )
        }
        let snapshotId = stored.snapshotId
        if (intent.kind === 'source-ready') {
          const snapshot = this.snapshotsTable().get(intent.snapshotId)
          if (snapshot === undefined) {
            throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${intent.snapshotId}' does not exist.`)
          }
          if (!sameSource(stored.source, snapshot.source)) {
            throw new MiningError('MINING_SOURCE_INVALID', 'The selected snapshot was captured from a different project source.')
          }
          snapshotId = snapshot.id
        }
        const state = nextState(stored, intent, now)
        let next = publicProject({
          ...stored,
          lifecycleVersion: stored.lifecycleVersion === 3 ? 3 : 2,
          ...snapshotId === undefined ? {} : { snapshotId },
          revision: stored.revision + 1,
          state,
          updatedAt: now,
        })
        next = await this.prepareReportTransition(stored, next, intent, now)
        reportCommitted = intent.kind === 'validation-complete'
          || intent.kind === 'machine-review-complete'
          || intent.kind === 'signoff-complete'
        await projects.put(request.projectId, {
          ...next,
          operations: {
            ...stored.operations,
            [request.operationId]: { fingerprint, result: next },
          },
        })
        return next
      } catch (cause) {
        if (cause instanceof MiningError) throw cause
        if (cause instanceof TypeError || cause instanceof RangeError
          || cause instanceof ReferenceError || cause instanceof SyntaxError) throw cause
        throw new MiningError(
          'MINING_STORAGE_FAILED',
          `Mining project '${request.projectId}' could not durably apply '${intent.kind}'; retry the same operation.`,
          {
            cause,
            semantics: {
              owner: 'storage',
              outcome: reportCommitted ? 'partial' : 'unknown',
              retry: 'same-operation',
              cancellation: 'not-applicable',
            },
          },
        )
      }
    })
  }

  private async prepareReportTransition(
    stored: StoredMiningProject,
    next: MiningProject,
    intent: MiningLifecycleIntent,
    now: number,
  ): Promise<MiningProject> {
    let reportId: MiningReportId | undefined
    let desiredStage = -1
    if (intent.kind === 'analysis-complete') {
      const active = [...this.analyzerRunsTable().entries()].some(([, run]) =>
        run.projectId === stored.id && run.state.kind === 'running')
      if (active) {
        throw new MiningError(
          'MINING_INVALID_TRANSITION',
          `Mining project '${stored.id}' cannot finish analysis while a durable analyzer run is active.`,
        )
      }
    } else if (intent.kind === 'validation-complete') {
      const active = [...this.dynamicValidationRunsTable().entries()].some(([, run]) =>
        run.projectId === stored.id && run.state.kind === 'running')
      if (active) {
        throw new MiningError(
          'MINING_INVALID_TRANSITION',
          `Mining project '${stored.id}' cannot finish validation while a durable validation run is active.`,
        )
      }
      const pending = [...this.reportsTable().entries()]
        .map(([, report]) => report)
        .find(report => report.project.id === stored.id && report.project.revision > stored.revision)
      if (pending !== undefined && pending.id !== intent.reportId) {
        throw new MiningError(
          'MINING_REPORT_INVALID',
          `Mining project '${stored.id}' has a pending report operation; retry the operation that created '${pending.id}'.`,
          { semantics: retryOriginalOperationSemantics },
        )
      }
      reportId = intent.reportId
      desiredStage = 0
    } else if (intent.kind === 'machine-review-complete') {
      if (stored.state.kind !== 'awaiting-machine-review') return invalid(stored, intent)
      this.assertReviewCompletion(stored, intent.reviewBatchId)
      reportId = stored.state.reportId
      desiredStage = 1
    } else if (intent.kind === 'signoff-complete') {
      if (stored.state.kind !== 'awaiting-signoff') return invalid(stored, intent)
      this.assertSignoffReady(stored)
      reportId = stored.state.reportId
      desiredStage = 2
    }
    if (reportId === undefined) return next
    const reports = this.reportsTable()
    const existing = reports.get(reportId)
    if (existing !== undefined && reportStage(existing) === desiredStage) {
      assertReportProject(existing, next)
      return publicProject(existing.project)
    }
    if (existing !== undefined && reportStage(existing) > desiredStage) {
      throw new MiningError(
        'MINING_REPORT_INVALID',
        `Mining report '${reportId}' is newer than the requested project lifecycle intent.`,
      )
    }
    const report = this.buildReport(reportId, next, now)
    await reports.put(reportId, report)
    return next
  }

  private buildReport(id: MiningReportId, project: MiningProject, generatedAt: number): MiningReport {
    if (project.snapshotId === undefined) {
      throw new MiningError('MINING_REPORT_INVALID', `Mining project '${project.id}' has no bound snapshot for report '${id}'.`)
    }
    const snapshot = this.snapshotsTable().get(project.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${project.snapshotId}' does not exist.`)
    }
    const all = this.findings(project.id)
    const findings = all.filter(isConfirmedFinding)
    const includedFindingIds = findings.map(finding => finding.id)
    const included = new Set<MiningFindingId>(includedFindingIds)
    const omittedFindingIds = all.filter(finding => !included.has(finding.id)).map(finding => finding.id)
    const basis = {
      projectRevision: project.revision,
      findingVersions: all.map(finding => ({ findingId: finding.id, updatedAt: finding.updatedAt })),
      ...project.state.kind === 'awaiting-signoff' || project.state.kind === 'completed'
        ? { machineReviewId: project.state.machineReviewId }
        : {},
      ...project.state.kind === 'completed' ? { signedBy: project.state.signedBy } : {},
    }
    const content = {
      id,
      project,
      snapshot: publicSnapshot(snapshot),
      findings,
      includedFindingIds,
      omittedFindingIds,
      omittedFindings: omittedFindingIds.length,
      generatedAt,
      basis,
    }
    return {
      ...content,
      contentDigest: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    }
  }

  private assertReviewCompletion(project: StoredMiningProject, batchId: MiningReviewBatchId): void {
    const batch = this.reviewBatchesTable().get(batchId)
    if (batch === undefined || batch.projectId !== project.id) {
      throw new MiningError(
        'MINING_REVIEW_BATCH_NOT_FOUND',
        `Mining review batch '${batchId}' does not belong to project '${project.id}'.`,
      )
    }
    if (batch.state.kind !== 'completed') {
      throw new MiningError(
        'MINING_REVIEW_BATCH_INCOMPLETE',
        `Mining review batch '${batchId}' has not reached a completed state.`,
        batch.state.kind === 'cancelled' ? undefined : { semantics: retryOriginalOperationSemantics },
      )
    }
    if (batch.state.results.some(result => result.kind !== 'reviewed')) {
      throw new MiningError(
        'MINING_REVIEW_BATCH_INCOMPLETE',
        `Mining review batch '${batchId}' has not completed every selected finding.`,
      )
    }
    if (project.state.kind !== 'awaiting-machine-review') return invalid(project, { kind: 'machine-review-complete', reviewBatchId: batchId })
    const report = this.reportsTable().get(project.state.reportId)
    if (report === undefined) {
      throw new MiningError('MINING_REPORT_NOT_FOUND', `Mining report '${project.state.reportId}' does not exist.`)
    }
    for (const findingId of [...report.includedFindingIds, ...report.omittedFindingIds]) {
      const finding = this.findingsTable().get(findingId)
      if (finding === undefined || finding.projectId !== project.id || finding.disposition.kind === 'awaiting-machine-review') {
        throw new MiningError(
          'MINING_REVIEW_BATCH_INCOMPLETE',
          `Mining finding '${findingId}' has no applied durable machine-review decision.`,
        )
      }
      const applied = [...this.reviewRunsTable().entries()].some(([, run]) =>
        run.projectId === project.id
        && run.findingId === findingId
        && run.state.kind === 'completed'
        && run.state.appliedAt !== undefined)
      if (!applied) {
        throw new MiningError(
          'MINING_REVIEW_BATCH_INCOMPLETE',
          `Mining finding '${findingId}' is not linked to an applied durable review run.`,
        )
      }
    }
  }

  private assertSignoffReady(project: StoredMiningProject): void {
    if (project.state.kind !== 'awaiting-signoff') {
      throw new MiningError(
        'MINING_INVALID_TRANSITION',
        `Mining project '${project.id}' cannot complete signoff while '${project.state.kind}'.`,
      )
    }
    const report = this.reportsTable().get(project.state.reportId)
    if (report === undefined) {
      throw new MiningError('MINING_REPORT_NOT_FOUND', `Mining report '${project.state.reportId}' does not exist.`)
    }
    for (const findingId of [...report.includedFindingIds, ...report.omittedFindingIds]) {
      const finding = this.findingsTable().get(findingId)
      if (finding === undefined || finding.projectId !== project.id) {
        throw new MiningError('MINING_FINDING_NOT_FOUND', `Mining finding '${findingId}' does not exist for signoff.`)
      }
      if (finding.disposition.kind === 'awaiting-machine-review' || finding.disposition.kind === 'awaiting-human-signoff') {
        throw new MiningError(
          'MINING_FINDING_NOT_REVIEWABLE',
          `Mining finding '${findingId}' must reach a terminal review decision before project signoff.`,
        )
      }
    }
  }

  private requireProject(id: MiningProjectId): StoredMiningProject {
    const project = this.projectsTable().get(id)
    if (project === undefined) throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${id}' does not exist.`)
    return project
  }

  private assertNoPendingReport(project: StoredMiningProject): void {
    const locked = [...this.reportsTable().entries()].some(([, report]) =>
      report.project.id === project.id && report.project.revision > project.revision)
    if (locked) {
      throw new MiningError(
        'MINING_REPORT_INVALID',
        `Mining project '${project.id}' has a pending durable report operation; retry that operation before changing findings.`,
        { semantics: retryOriginalOperationSemantics },
      )
    }
  }

  private assertProjectSnapshot(projectId: MiningProjectId, snapshotId: MiningSnapshotId): StoredMiningProject {
    const project = this.requireProject(projectId)
    if (project.snapshotId !== snapshotId || this.snapshotsTable().get(snapshotId) === undefined) {
      throw new MiningError(
        'MINING_SOURCE_INVALID',
        `Mining snapshot '${snapshotId}' is not the immutable source bound to project '${projectId}'.`,
      )
    }
    return project
  }

  private assertStageRetry(
    request: {
      readonly projectId: MiningProjectId
      readonly entry: MiningExtensionPlanEntry
      readonly inputDigest: string
      readonly retryOf?: MiningStageRunId
    },
    entry: MiningExtensionPlanEntry,
  ): void {
    const retryOf = request.retryOf
    if (retryOf === undefined) return
    const prior = this.stageRunsTable().get(retryOf)
    const retryable = prior?.state.kind === 'failed' || prior?.state.kind === 'cancelled'
      || prior?.state.kind === 'interrupted' || prior?.state.kind === 'blocked'
    if (!retryable || entry.retry === 'never' || prior.projectId !== request.projectId
      || prior.extensionId !== entry.id || prior.extensionVersion !== entry.version || prior.slot !== entry.slot
      || prior.inputDigest !== request.inputDigest) {
      throw new MiningError('MINING_RUN_RETRY_INVALID', `Mining stage run '${retryOf}' cannot be retried with this input.`)
    }
  }

  private assertAnalyzerRetry(request: {
    readonly projectId: MiningProjectId
    readonly snapshotId: MiningSnapshotId
    readonly analyzerId: MiningAnalyzerId
    readonly retryOf?: MiningAnalyzerRunId
  }): void {
    const retryOf = request.retryOf
    if (retryOf === undefined) return
    const prior = this.analyzerRunsTable().get(retryOf)
    const retryable = prior?.state.kind === 'failed' || prior?.state.kind === 'cancelled' || prior?.state.kind === 'interrupted'
    if (!retryable || prior.projectId !== request.projectId || prior.snapshotId !== request.snapshotId
      || prior.analyzerId !== request.analyzerId) {
      throw new MiningError('MINING_RUN_RETRY_INVALID', `Mining analyzer run '${retryOf}' cannot be retried with this input.`)
    }
  }

  private assertDynamicValidationRetry(
    request: RunMiningDynamicValidationRequest,
    snapshotId: MiningSnapshotId,
  ): void {
    const retryOf = request.retryOf
    if (retryOf === undefined) return
    const prior = this.dynamicValidationRunsTable().get(retryOf)
    const retryable = prior?.state.kind === 'failed' || prior?.state.kind === 'cancelled' || prior?.state.kind === 'interrupted'
    if (!retryable || prior.projectId !== request.projectId || prior.snapshotId !== snapshotId
      || prior.validatorId !== request.validatorId
      || validationSubjectFingerprint(prior.subject) !== validationSubjectFingerprint(request.subject)) {
      throw new MiningError(
        'MINING_RUN_RETRY_INVALID',
        `Mining dynamic-validation run '${retryOf}' cannot be retried with this input.`,
      )
    }
  }

  private requireReviewRun(id: MiningMachineRunId): MiningReviewRun {
    const run = this.reviewRunsTable().get(id)
    if (run === undefined) throw new MiningError('MINING_REVIEW_RUN_NOT_FOUND', `Mining review run '${id}' does not exist.`)
    return run
  }

  private mutateFinding(
    findingId: MiningFindingId,
    operationId: MiningOperationId,
    fingerprint: string,
    mutate: (stored: StoredMiningFinding) => MiningFinding,
  ): Promise<MiningFinding> {
    return this.enqueue(async () => {
      const findings = this.findingsTable()
      const stored = findings.get(findingId)
      if (stored === undefined) {
        throw new MiningError('MINING_FINDING_NOT_FOUND', `Mining finding '${findingId}' does not exist.`)
      }
      const receipt = stored.operations[operationId]
      if (receipt !== undefined) return replayFindingReceipt(operationId, receipt, fingerprint)
      const next = mutate(stored)
      await findings.put(findingId, {
        ...next,
        operations: { ...stored.operations, [operationId]: { fingerprint, result: next } },
      })
      return publicFinding(next)
    })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(async () => {
      try {
        const value = await operation()
        this.ctx.miningMutationCommitted?.()
        return value
      } catch (cause) {
        if (cause instanceof MiningError) throw cause
        throw new MiningError(
          'MINING_STORAGE_FAILED',
          'The security mining journal could not durably finish a mutation; retry the same operation and inspect its record.',
          { cause },
        )
      }
    })
    this.writes = result.then(() => {}, () => {})
    return result
  }
}

/** Build the current public view without the internal operation receipts. */
function publicProject(project: MiningProject): MiningProject {
  return {
    id: project.id,
    title: project.title,
    source: { ...project.source },
    mode: project.mode,
    checks: [...project.checks],
    ...project.lifecycleVersion === undefined ? {} : { lifecycleVersion: project.lifecycleVersion },
    ...project.extensionPlan === undefined ? {} : { extensionPlan: cloneExtensionPlan(project.extensionPlan) },
    ...project.snapshotId === undefined ? {} : { snapshotId: project.snapshotId },
    revision: project.revision,
    state: cloneProjectState(project.state),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  }
}

function cloneExtensionPlan(plan: MiningExtensionPlan): MiningExtensionPlan {
  return {
    version: plan.version,
    entries: plan.entries.map(entry => ({
      ...entry,
      dependencies: entry.dependencies.map(dependency => ({ ...dependency })),
      authorities: [...entry.authorities],
      config: structuredClone(entry.config),
    })),
    digest: plan.digest,
  }
}

function cloneProjectState(state: MiningProject['state']): MiningProject['state'] {
  if (state.kind === 'interrupted') return { ...state, previous: { ...state.previous } }
  return { ...state }
}

function publicFinding(finding: MiningFinding): MiningFinding {
  return {
    id: finding.id,
    projectId: finding.projectId,
    kind: finding.kind,
    severity: finding.severity,
    title: finding.title,
    summary: finding.summary,
    locations: finding.locations.map(location => ({ ...location })),
    evidence: cloneEvidence(finding.evidence),
    disposition: cloneDisposition(finding.disposition),
    createdAt: finding.createdAt,
    updatedAt: finding.updatedAt,
  }
}

function publicSnapshot(snapshot: MiningSnapshot): MiningSnapshot {
  return {
    ...snapshot,
    source: { ...snapshot.source },
    files: snapshot.files.map(file => ({ ...file })),
    coverageGaps: snapshot.coverageGaps.map(gap => ({ ...gap })),
    ...snapshot.git === undefined ? {} : { git: { ...snapshot.git } },
  }
}

function publicAnalyzerRun(run: MiningAnalyzerRun): MiningAnalyzerRun {
  return {
    id: run.id,
    ...run.projectId === undefined ? {} : { projectId: run.projectId },
    analyzerId: run.analyzerId,
    snapshotId: run.snapshotId,
    ...run.retryOf === undefined ? {} : { retryOf: run.retryOf },
    state: cloneAnalyzerRunState(run.state),
  }
}

function publicDynamicValidationRun(run: MiningDynamicValidationRun): MiningDynamicValidationRun {
  return {
    id: run.id,
    projectId: run.projectId,
    snapshotId: run.snapshotId,
    validatorId: run.validatorId,
    subject: cloneValidationSubject(run.subject),
    ...run.retryOf === undefined ? {} : { retryOf: run.retryOf },
    state: cloneDynamicValidationRunState(run.state),
  }
}

function publicStageRun(run: MiningStageRun): MiningStageRun {
  const state: MiningStageRunState = run.state.kind === 'completed'
    ? { ...run.state, output: cloneStageOutput(run.state.output), cleanup: { ...run.state.cleanup } }
    : run.state.kind === 'failed' || run.state.kind === 'cancelled'
      ? { ...run.state, cleanup: { ...run.state.cleanup } }
      : run.state.kind === 'blocked'
        ? { ...run.state, cleanup: { kind: 'not-required' } }
        : { ...run.state }
  return {
    id: run.id,
    operationId: run.operationId,
    projectId: run.projectId,
    extensionId: run.extensionId,
    extensionVersion: run.extensionVersion,
    slot: run.slot,
    inputDigest: run.inputDigest,
    ...run.retryOf === undefined ? {} : { retryOf: run.retryOf },
    state,
  }
}

function cloneStageOutput(output: Extract<MiningStageRunState, { kind: 'completed' }>['output']): typeof output {
  switch (output.kind) {
    case 'analysis-lead': return { ...output, locations: output.locations.map(location => ({ ...location })) }
    case 'validation-result': return { ...output, artifactRefs: [...output.artifactRefs] }
    case 'review-decision':
    case 'supplemental-artifact': return { ...output }
  }
}

function cloneDynamicValidationRunState(state: MiningDynamicValidationRunState): MiningDynamicValidationRunState {
  if (state.kind !== 'completed') return { ...state }
  return { ...state, result: cloneDynamicValidationResult(state.result) }
}

function cloneDynamicValidationResult(result: MiningDynamicValidationResult): MiningDynamicValidationResult {
  if (result.kind === 'confirmed') {
    return {
      ...result,
      evidence: {
        ...result.evidence,
        reproduction: [...result.evidence.reproduction],
        artifactRefs: [...result.evidence.artifactRefs],
      },
    }
  }
  return {
    ...result,
    reproduction: [...result.reproduction],
    artifactRefs: [...result.artifactRefs],
  }
}

function cloneValidationSubject<T extends RunMiningDynamicValidationRequest['subject']>(subject: T): T {
  return { ...subject, locations: subject.locations.map(location => ({ ...location })) }
}

function publicReviewRun(run: MiningReviewRun): MiningReviewRun {
  return { ...run, state: { ...run.state } }
}

function publicReviewBatch(batch: MiningReviewBatch): MiningReviewBatch {
  const state = batch.state.kind === 'completed' || batch.state.kind === 'cancelled'
    ? { ...batch.state, results: batch.state.results.map(cloneReviewTaskResult) }
    : { ...batch.state }
  return {
    id: batch.id,
    operationId: batch.operationId,
    projectId: batch.projectId,
    workerId: batch.workerId,
    findingIds: [...batch.findingIds],
    state,
  }
}

function cloneReviewTaskResult(result: MiningReviewTaskResult): MiningReviewTaskResult {
  if (result.kind === 'reviewed') return { ...result, finding: publicFinding(result.finding) }
  if (result.kind === 'cancelled') return { ...result, execution: { ...result.execution } }
  return { ...result }
}

function publicReport(report: MiningReport): MiningReport {
  return {
    id: report.id,
    project: publicProject(report.project),
    ...report.snapshot === undefined ? {} : { snapshot: publicSnapshot(report.snapshot) },
    findings: report.findings.map((finding) => {
      const cloned = publicFinding(finding)
      if (cloned.disposition.kind !== 'confirmed') {
        throw new MiningError('MINING_REPORT_INVALID', `Mining report '${report.id}' contains a non-confirmed finding.`)
      }
      return { ...cloned, disposition: cloned.disposition }
    }),
    includedFindingIds: [...report.includedFindingIds],
    omittedFindingIds: [...report.omittedFindingIds],
    omittedFindings: report.omittedFindings,
    contentDigest: report.contentDigest,
    generatedAt: report.generatedAt,
    basis: {
      projectRevision: report.basis.projectRevision,
      findingVersions: report.basis.findingVersions.map(version => ({ ...version })),
      ...report.basis.machineReviewId === undefined ? {} : { machineReviewId: report.basis.machineReviewId },
      ...report.basis.signedBy === undefined ? {} : { signedBy: report.basis.signedBy },
    },
  }
}

function cloneAnalyzerRunState(state: MiningAnalyzerRunState): MiningAnalyzerRunState {
  if (state.kind !== 'completed') return { ...state }
  return {
    ...state,
    inspection: {
      analyzer: state.inspection.analyzer,
      analyzerVersion: state.inspection.analyzerVersion,
      configurationDigest: state.inspection.configurationDigest,
      leads: state.inspection.leads.map(lead => ({
        ...lead,
        locations: lead.locations.map(location => ({ ...location })),
      })),
      coverageDiagnostics: state.inspection.coverageDiagnostics.map(diagnostic => ({
        ...diagnostic,
        ...diagnostic.location === undefined ? {} : { location: { ...diagnostic.location } },
      })),
      snapshotCoverageGaps: state.inspection.snapshotCoverageGaps.map(gap => ({ ...gap })),
    },
  }
}

function cloneEvidence(evidence: MiningFinding['evidence']): MiningFinding['evidence'] {
  if (evidence.kind === 'dynamic-confirmation') {
    return {
      ...evidence,
      reproduction: [...evidence.reproduction],
      artifactRefs: [...evidence.artifactRefs],
    }
  }
  return {
    ...evidence,
    entryPoint: { ...evidence.entryPoint },
    dangerousOperation: { ...evidence.dangerousOperation },
    trace: evidence.trace.map(step => ({ fact: step.fact, location: { ...step.location } })),
    requiredPreconditions: [...evidence.requiredPreconditions],
    eliminatedAlternatives: [...evidence.eliminatedAlternatives],
  }
}

function cloneDisposition(disposition: MiningFinding['disposition']): MiningFinding['disposition'] {
  if (disposition.kind === 'awaiting-machine-review' || disposition.kind === 'rejected') return { ...disposition }
  if (disposition.kind === 'awaiting-human-signoff') {
    return { ...disposition, machineReview: { ...disposition.machineReview } }
  }
  return {
    ...disposition,
    machineReview: { ...disposition.machineReview },
    humanSignoff: { ...disposition.humanSignoff },
  }
}

function projectIdFor(operationId: MiningOperationId): MiningProjectId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningProjectId>(`mining_${digest}`)
}

function findingIdFor(operationId: MiningOperationId): MiningFindingId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningFindingId>(`finding_${digest}`)
}

function analyzerRunIdFor(operationId: MiningOperationId): MiningAnalyzerRunId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningAnalyzerRunId>(`analyzer_${digest}`)
}

function dynamicValidationRunIdFor(operationId: MiningOperationId): MiningMachineRunId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningMachineRunId>(`validation_${digest}`)
}

function reviewBatchIdFor(operationId: MiningOperationId): MiningReviewBatchId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningReviewBatchId>(`review_${digest}`)
}

function reviewRunIdFor(batchId: MiningReviewBatchId, findingId: MiningFindingId): MiningMachineRunId {
  const digest = createHash('sha256').update(`${batchId}\0${findingId}`).digest('hex').slice(0, 24)
  return brandString<MiningMachineRunId>(`review-run_${digest}`)
}

function reviewApplicationOperationId(runId: MiningMachineRunId): MiningOperationId {
  return brandString<MiningOperationId>(`review-apply_${runId}`)
}

function reportIdFor(operationId: MiningOperationId): MiningReportId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningReportId>(`report_${digest}`)
}

function stageRunIdFor(operationId: MiningOperationId): MiningStageRunId {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return brandString<MiningStageRunId>(`stage_${digest}`)
}

function analyzerRunFingerprint(request: {
  readonly projectId: MiningProjectId
  readonly snapshotId: MiningSnapshotId
  readonly analyzerId: MiningAnalyzerId
  readonly retryOf?: MiningAnalyzerRunId
}): string {
  return JSON.stringify(['analyzer-run', request.projectId, request.snapshotId, request.analyzerId, request.retryOf ?? null])
}

function createFingerprint(request: CreateStoredMiningProjectRequest): string {
  const source = request.source.kind === 'git'
    ? ['git', request.source.url, request.source.revision]
    : ['local-directory', request.source.path]
  return JSON.stringify(['create', request.title, source, request.extensionPlan.digest])
}

function stageRunFingerprint(request: {
  readonly projectId: MiningProjectId
  readonly entry: MiningExtensionPlanEntry
  readonly inputDigest: string
  readonly retryOf?: MiningStageRunId
}): string {
  return JSON.stringify([
    'extension-stage',
    request.projectId,
    request.entry.id,
    request.entry.version,
    request.entry.slot,
    request.inputDigest,
    request.retryOf ?? null,
  ])
}

function lifecycleFingerprint(intent: MiningLifecycleIntent): string {
  switch (intent.kind) {
    case 'source-ready': return JSON.stringify([intent.kind, intent.snapshotId])
    case 'validation-complete': return JSON.stringify([intent.kind, intent.reportId])
    case 'machine-review-complete': return JSON.stringify([intent.kind, intent.reviewBatchId])
    case 'signoff-complete': return JSON.stringify([intent.kind, intent.reviewerId])
    case 'fail': return JSON.stringify([intent.kind, intent.phase, intent.code])
    case 'start-acquisition':
    case 'analysis-complete':
    case 'cancel':
    case 'resume': return JSON.stringify([intent.kind])
  }
}

function validationSubjectFingerprint(subject: RunMiningDynamicValidationRequest['subject']): string {
  return JSON.stringify([
    subject.findingKind,
    subject.hypothesis,
    subject.locations.map(locationFingerprint),
  ])
}

function dynamicValidationFingerprint(
  request: RunMiningDynamicValidationRequest,
  snapshotId: MiningSnapshotId,
): string {
  return JSON.stringify([
    'dynamic-validation',
    request.projectId,
    snapshotId,
    request.validatorId,
    validationSubjectFingerprint(request.subject),
    request.retryOf ?? null,
  ])
}

function reviewBatchFingerprint(request: {
  readonly projectId: MiningProjectId
  readonly workerId: MiningReviewWorkerId
  readonly findingIds: readonly MiningFindingId[]
}): string {
  return JSON.stringify(['review-batch', request.projectId, request.workerId, [...request.findingIds]])
}

function locationFingerprint(location: MiningFinding['locations'][number]): readonly (string | number | null)[] {
  return [location.path, location.line, location.column ?? null, location.symbol ?? null]
}

function evidenceFingerprint(evidence: MiningFinding['evidence']): unknown[] {
  if (evidence.kind === 'dynamic-confirmation') {
    return [
      evidence.kind,
      evidence.producerRunId,
      evidence.environment,
      [...evidence.reproduction],
      evidence.observedImpact,
      [...evidence.artifactRefs],
    ]
  }
  return [
    evidence.kind,
    evidence.producerRunId,
    locationFingerprint(evidence.entryPoint),
    locationFingerprint(evidence.dangerousOperation),
    evidence.trace.map(step => [locationFingerprint(step.location), step.fact]),
    [...evidence.requiredPreconditions],
    [...evidence.eliminatedAlternatives],
  ]
}

function proposalFingerprint(request: ProposeMiningFindingRequest): string {
  return JSON.stringify([
    'propose-finding',
    request.projectId,
    request.kind,
    request.severity,
    request.title,
    request.summary,
    request.locations.map(locationFingerprint),
    evidenceFingerprint(request.evidence),
  ])
}

function humanSignoffFingerprint(request: SignoffMiningFindingRequest): string {
  return JSON.stringify(['human-signoff', request.findingId, request.reviewerId, request.decision, request.rationale])
}

function replay(stored: StoredMiningProject, operationId: MiningOperationId, fingerprint: string): MiningProject {
  const receipt = stored.operations[operationId]
  if (receipt === undefined) {
    throw new MiningError('MINING_OPERATION_REUSED', `Mining operation '${operationId}' resolves to an existing project.`)
  }
  return replayReceipt(operationId, receipt, fingerprint)
}

function replayReceipt(
  operationId: MiningOperationId,
  receipt: MiningOperationReceipt,
  fingerprint: string,
): MiningProject {
  if (receipt.fingerprint !== fingerprint) {
    throw new MiningError('MINING_OPERATION_REUSED', `Mining operation '${operationId}' was already used for different input.`)
  }
  return publicProject(receipt.result)
}

function replayFinding(
  stored: StoredMiningFinding,
  operationId: MiningOperationId,
  fingerprint: string,
): MiningFinding {
  const receipt = stored.operations[operationId]
  if (receipt === undefined) {
    throw new MiningError('MINING_OPERATION_REUSED', `Mining operation '${operationId}' resolves to an existing finding.`)
  }
  return replayFindingReceipt(operationId, receipt, fingerprint)
}

function replayFindingReceipt(
  operationId: MiningOperationId,
  receipt: MiningFindingOperationReceipt,
  fingerprint: string,
): MiningFinding {
  if (receipt.fingerprint !== fingerprint) {
    throw new MiningError('MINING_OPERATION_REUSED', `Mining operation '${operationId}' was already used for different input.`)
  }
  return publicFinding(receipt.result)
}

function validateFinding(request: ProposeMiningFindingRequest): void {
  const nonblank = (value: string): boolean => value.trim().length > 0
  const locationsValid = request.locations.length > 0
    && request.locations.every(location => nonblank(location.path) && location.line > 0)
  const evidence = request.evidence
  const evidenceValid = evidence.kind === 'dynamic-confirmation'
    ? nonblank(evidence.environment)
      && evidence.reproduction.length > 0
      && evidence.reproduction.every(nonblank)
      && nonblank(evidence.observedImpact)
      && evidence.artifactRefs.length > 0
      && evidence.artifactRefs.every(nonblank)
    : nonblank(evidence.entryPoint.path)
      && nonblank(evidence.dangerousOperation.path)
      && evidence.trace.length >= 2
      && evidence.trace.every(step => nonblank(step.fact) && nonblank(step.location.path))
      && evidence.requiredPreconditions.length > 0
      && evidence.requiredPreconditions.every(nonblank)
      && evidence.eliminatedAlternatives.length > 0
      && evidence.eliminatedAlternatives.every(nonblank)
  if (!nonblank(request.title) || !nonblank(request.summary) || !locationsValid || !evidenceValid) {
    throw new MiningError(
      'MINING_EVIDENCE_INCOMPLETE',
      'A mining finding needs non-empty locations and either reproducible dynamic confirmation or a complete static proof.',
    )
  }
}

function findingLocations(request: ProposeMiningFindingRequest): MiningSourceLocation[] {
  if (request.evidence.kind === 'dynamic-confirmation') return [...request.locations]
  return [
    ...request.locations,
    request.evidence.entryPoint,
    request.evidence.dangerousOperation,
    ...request.evidence.trace.map(step => step.location),
  ]
}

function assertSnapshotLocations(
  snapshot: MiningSnapshot,
  locations: readonly MiningSourceLocation[],
  code: 'MINING_EVIDENCE_INCOMPLETE' | 'MINING_SOURCE_INVALID',
): void {
  const manifestPaths = new Set(snapshot.files.map(file => file.path))
  const outside = locations.find(location => !manifestPaths.has(location.path))
  if (outside === undefined) return
  throw new MiningError(
    code,
    `Source location '${outside.path}' is not an exact file path in snapshot '${snapshot.id}'.`,
  )
}

function findingNotReviewable(finding: StoredMiningFinding): never {
  throw new MiningError(
    'MINING_FINDING_NOT_REVIEWABLE',
    `Mining finding '${finding.id}' cannot be reviewed while '${finding.disposition.kind}'.`,
  )
}

function isActive(state: MiningProject['state']): state is MiningActiveProjectState {
  return state.kind === 'acquiring' || state.kind === 'reviewing' || state.kind === 'validating'
}

function isConfirmedFinding(finding: MiningFinding): finding is MiningConfirmedFinding {
  return finding.disposition.kind === 'confirmed'
}

function sameSource(left: MiningProject['source'], right: MiningProject['source']): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'local-directory') return right.kind === 'local-directory' && left.path === right.path
  return right.kind === 'git' && left.url === right.url && left.revision === right.revision
}

function projectReportId(project: MiningProject): MiningReportId | undefined {
  switch (project.state.kind) {
    case 'awaiting-machine-review':
    case 'awaiting-signoff':
    case 'completed': return project.state.reportId
    case 'draft':
    case 'acquiring':
    case 'reviewing':
    case 'validating':
    case 'failed':
    case 'cancelled':
    case 'interrupted': return undefined
  }
}

function reportStage(report: MiningReport): number {
  if (report.basis.signedBy !== undefined) return 2
  if (report.basis.machineReviewId !== undefined) return 1
  return 0
}

function assertReportProject(report: MiningReport, project: MiningProject): void {
  if (reportProjectFingerprint(report.project) !== reportProjectFingerprint(project)) {
    throw new MiningError(
      'MINING_REPORT_INVALID',
      `Mining report '${report.id}' does not match the project result retained for this operation.`,
    )
  }
}

function reportProjectFingerprint(project: MiningProject): string {
  const state = project.state.kind === 'awaiting-machine-review'
    ? [project.state.kind, project.state.reportId]
    : project.state.kind === 'awaiting-signoff'
      ? [project.state.kind, project.state.reportId, project.state.machineReviewId]
      : project.state.kind === 'completed'
        ? [project.state.kind, project.state.reportId, project.state.machineReviewId, project.state.signedBy]
        : [project.state.kind]
  return JSON.stringify([
    project.id,
    project.title,
    project.source,
    project.mode,
    project.checks,
    project.lifecycleVersion ?? null,
    project.extensionPlan?.digest ?? null,
    project.snapshotId ?? null,
    project.revision,
    state,
    project.createdAt,
  ])
}

function invalid(project: StoredMiningProject, transition: MiningLifecycleIntent): never {
  throw new MiningError(
    'MINING_INVALID_TRANSITION',
    `Mining project '${project.id}' cannot apply '${transition.kind}' while '${project.state.kind}'.`,
  )
}

function nextState(
  project: StoredMiningProject,
  transition: MiningLifecycleIntent,
  now: number,
): MiningProject['state'] {
  const current = project.state
  switch (transition.kind) {
    case 'start-acquisition':
      return current.kind === 'draft' ? { kind: 'acquiring', startedAt: now } : invalid(project, transition)
    case 'source-ready':
      return current.kind === 'acquiring'
        ? { kind: 'reviewing', snapshotId: transition.snapshotId, startedAt: now }
        : invalid(project, transition)
    case 'analysis-complete':
      return current.kind === 'reviewing'
        ? { kind: 'validating', snapshotId: current.snapshotId, startedAt: now }
        : invalid(project, transition)
    case 'validation-complete':
      return current.kind === 'validating'
        ? { kind: 'awaiting-machine-review', reportId: transition.reportId, enteredAt: now }
        : invalid(project, transition)
    case 'machine-review-complete':
      return current.kind === 'awaiting-machine-review'
        ? {
          kind: 'awaiting-signoff',
          reportId: current.reportId,
          machineReviewId: transition.reviewBatchId,
          enteredAt: now,
        }
        : invalid(project, transition)
    case 'signoff-complete':
      return current.kind === 'awaiting-signoff'
        ? {
          kind: 'completed',
          reportId: current.reportId,
          machineReviewId: current.machineReviewId,
          signedBy: transition.reviewerId,
          completedAt: now,
        }
        : invalid(project, transition)
    case 'fail':
      return current.kind === 'completed' || current.kind === 'cancelled' || current.kind === 'failed'
        ? invalid(project, transition)
        : { kind: 'failed', phase: transition.phase, code: transition.code, failedAt: now }
    case 'cancel':
      return current.kind === 'completed' || current.kind === 'cancelled'
        ? invalid(project, transition)
        : { kind: 'cancelled', cancelledAt: now }
    case 'resume':
      return current.kind === 'interrupted' ? current.previous : invalid(project, transition)
  }
}
