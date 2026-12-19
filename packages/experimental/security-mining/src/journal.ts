/** Serialized durable project journal with idempotent revision-guarded mutations. */

import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { MiningError } from './error.ts'
import {
  miningDomain,
  type StoredMiningAnalyzerRun,
  type MiningFindingOperationReceipt,
  type MiningOperationReceipt,
  type StoredMiningFinding,
  type StoredMiningProject,
} from './domain.ts'
import {
  MINING_CHECKS,
  type CreateMiningProjectRequest, type MiningActiveProjectState, type MiningAnalyzerId,
  type MiningAnalyzerRun, type MiningAnalyzerRunId, type MiningAnalyzerRunState, type MiningConfirmedFinding,
  type MiningFinding, type MiningFindingId,
  type MiningOperationId, type MiningProject, type MiningProjectId,
  type MiningProjectTransition, type MiningReport, type MiningSnapshot, type MiningSnapshotId,
  type ProposeMiningFindingRequest,
  type ReviewMiningFindingRequest, type SignoffMiningFindingRequest, type TransitionMiningProjectRequest,
} from './types.ts'

type MiningDomain = Domain<typeof miningDomain>
type MiningAnalyzerTerminalState = Exclude<MiningAnalyzerRunState, { kind: 'running' }>

/** Result of idempotently opening one analyzer run. */
export interface MiningAnalyzerRunStart {
  readonly run: MiningAnalyzerRun
  readonly created: boolean
}

/** Storage dependency required by the journal. */
export interface MiningJournalContext {
  readonly storageDomain: {
    open(spec: typeof miningDomain): Promise<MiningDomain>
  }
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
   * @returns counts of projects and analyzer runs moved to `interrupted`.
   */
  recoverInterrupted(interruptedAt: number): Promise<{ projects: number; analyzerRuns: number }> {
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
      return { projects: recoveredProjects, analyzerRuns: recoveredAnalyzerRuns }
    })
  }

  /**
   * Open one idempotent durable analyzer run.
   * @param operationId - Caller-owned idempotency key.
   * @param snapshotId - Immutable source snapshot.
   * @param analyzerId - Registered analyzer identity.
   * @param now - Timestamp owned by the service.
   * @returns existing equivalent run or a newly created running record.
   */
  beginAnalyzerRun(
    operationId: MiningOperationId,
    snapshotId: MiningSnapshotId,
    analyzerId: MiningAnalyzerId,
    now: number,
  ): Promise<MiningAnalyzerRunStart> {
    return this.enqueue(async () => {
      if (this.snapshotsTable().get(snapshotId) === undefined) {
        throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${snapshotId}' does not exist.`)
      }
      const id = analyzerRunIdFor(operationId)
      const fingerprint = analyzerRunFingerprint(snapshotId, analyzerId)
      const runs = this.analyzerRunsTable()
      const existing = runs.get(id)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningError('MINING_OPERATION_REUSED', `Mining operation '${operationId}' was already used for different input.`)
        }
        return { run: publicAnalyzerRun(existing), created: false }
      }
      const run: StoredMiningAnalyzerRun = {
        id,
        operationId,
        fingerprint,
        analyzerId,
        snapshotId,
        state: { kind: 'running', startedAt: now },
      }
      await runs.put(id, run)
      return { run: publicAnalyzerRun(run), created: true }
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
   * Create one draft project, or return the first result of an identical retry.
   * @param request - Caller operation, title and source selection.
   * @param now - Timestamp owned by the service.
   * @returns the created project snapshot.
   */
  create(request: CreateMiningProjectRequest, now: number): Promise<MiningProject> {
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
   * Apply one valid state transition at the caller's expected revision.
   * @param request - Project, revision, idempotency key and transition.
   * @param now - Timestamp owned by the service.
   * @returns the resulting project snapshot, including on an identical retry.
   */
  transition(request: TransitionMiningProjectRequest, now: number): Promise<MiningProject> {
    return this.enqueue(async () => {
      const projects = this.projectsTable()
      const stored = projects.get(request.projectId)
      if (stored === undefined) {
        throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
      }
      const fingerprint = transitionFingerprint(request.transition)
      const receipt = stored.operations[request.operationId]
      if (receipt !== undefined) return replayReceipt(request.operationId, receipt, fingerprint)
      if (stored.revision !== request.expectedRevision) {
        throw new MiningError(
          'MINING_STALE_REVISION',
          `Mining project '${request.projectId}' is at revision ${stored.revision}, not ${request.expectedRevision}.`,
        )
      }
      let snapshotId = stored.snapshotId
      if (request.transition.kind === 'source-ready') {
        const snapshot = this.snapshotsTable().get(request.transition.snapshotId)
        if (snapshot === undefined) {
          throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${request.transition.snapshotId}' does not exist.`)
        }
        if (!sameSource(stored.source, snapshot.source)) {
          throw new MiningError('MINING_SOURCE_INVALID', 'The selected snapshot was captured from a different project source.')
        }
        snapshotId = snapshot.id
      }
      const next = publicProject({
        ...stored,
        ...snapshotId === undefined ? {} : { snapshotId },
        revision: stored.revision + 1,
        state: nextState(stored, request.transition, now),
        updatedAt: now,
      })
      await projects.put(request.projectId, {
        ...next,
        operations: {
          ...stored.operations,
          [request.operationId]: { fingerprint, result: next },
        },
      })
      return next
    })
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
      validateFinding(request)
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
   * Record an independent machine-review decision.
   * @param request - Reviewer run, decision, rationale and idempotency key.
   * @param now - Timestamp owned by the service.
   * @returns the resulting finding snapshot.
   */
  reviewFinding(request: ReviewMiningFindingRequest, now: number): Promise<MiningFinding> {
    return this.mutateFinding(request.findingId, request.operationId, machineReviewFingerprint(request), (stored) => {
      if (stored.disposition.kind !== 'awaiting-machine-review') return findingNotReviewable(stored)
      if (request.reviewerRunId === stored.evidence.producerRunId) {
        throw new MiningError(
          'MINING_REVIEW_NOT_INDEPENDENT',
          `Machine run '${request.reviewerRunId}' produced the evidence and cannot independently review it.`,
        )
      }
      return {
        ...publicFinding(stored),
        disposition: request.decision === 'accept'
          ? {
            kind: 'awaiting-human-signoff',
            machineReview: { reviewerRunId: request.reviewerRunId, rationale: request.rationale, reviewedAt: now },
          }
          : { kind: 'rejected', stage: 'machine-review', rationale: request.rationale, decidedAt: now },
        updatedAt: now,
      }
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
   * Build the human-review report from findings that passed both reviews.
   * @param projectId - Project whose current report is requested.
   * @returns the project and confirmed findings; every other finding contributes only to the omitted count.
   */
  report(projectId: MiningProjectId): MiningReport {
    const project = this.get(projectId)
    if (project === undefined) {
      throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${projectId}' does not exist.`)
    }
    const all = this.findings(projectId)
    const findings = all.filter(isConfirmedFinding)
    const snapshot = project.snapshotId === undefined ? undefined : this.snapshot(project.snapshotId)
    if (project.snapshotId !== undefined && snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${project.snapshotId}' does not exist.`)
    }
    return {
      project,
      ...snapshot === undefined ? {} : { snapshot },
      findings,
      omittedFindings: all.length - findings.length,
    }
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
    const result = this.writes.then(operation)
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
    ...project.snapshotId === undefined ? {} : { snapshotId: project.snapshotId },
    revision: project.revision,
    state: cloneProjectState(project.state),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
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
    analyzerId: run.analyzerId,
    snapshotId: run.snapshotId,
    state: cloneAnalyzerRunState(run.state),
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

function analyzerRunFingerprint(snapshotId: MiningSnapshotId, analyzerId: MiningAnalyzerId): string {
  return JSON.stringify(['analyzer-run', snapshotId, analyzerId])
}

function createFingerprint(request: CreateMiningProjectRequest): string {
  const source = request.source.kind === 'git'
    ? ['git', request.source.url, request.source.revision]
    : ['local-directory', request.source.path]
  return JSON.stringify(['create', request.title, source])
}

function transitionFingerprint(transition: MiningProjectTransition): string {
  switch (transition.kind) {
    case 'source-ready': return JSON.stringify([transition.kind, transition.snapshotId])
    case 'validation-complete': return JSON.stringify([transition.kind, transition.reportId])
    case 'machine-review-complete': return JSON.stringify([transition.kind, transition.reviewId])
    case 'signoff-complete': return JSON.stringify([transition.kind, transition.reviewerId])
    case 'fail': return JSON.stringify([transition.kind, transition.phase, transition.code])
    case 'start-acquisition':
    case 'review-complete':
    case 'cancel':
    case 'resume': return JSON.stringify([transition.kind])
  }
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

function machineReviewFingerprint(request: ReviewMiningFindingRequest): string {
  return JSON.stringify(['machine-review', request.findingId, request.reviewerRunId, request.decision, request.rationale])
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

function invalid(project: StoredMiningProject, transition: MiningProjectTransition): never {
  throw new MiningError(
    'MINING_INVALID_TRANSITION',
    `Mining project '${project.id}' cannot apply '${transition.kind}' while '${project.state.kind}'.`,
  )
}

function nextState(
  project: StoredMiningProject,
  transition: MiningProjectTransition,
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
    case 'review-complete':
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
          machineReviewId: transition.reviewId,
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
