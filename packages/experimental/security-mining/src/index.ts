/**
 * Restart-safe project control for major source security reviews.
 * @module @deepseek-ai/dsh-security-mining
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-subprocess'
import { CppcheckInspector } from './cppcheck.ts'
import { MiningError } from './error.ts'
import { MiningProjectJournal } from './journal.ts'
import { PythonCommandInjectionInspector } from './python-command-injection.ts'
import { renderMiningReport } from './report.ts'
import { MiningSnapshotter } from './snapshot.ts'
import type {
  CaptureMiningSnapshotRequest, CreateMiningProjectRequest, InspectCcppMemorySafetyRequest,
  InspectPythonCommandInjectionRequest, MiningCcppMemorySafetyInspection, MiningFinding,
  MiningProject, MiningProjectId, MiningPythonCommandInjectionInspection,
  MiningReport, MiningSnapshot, MiningSnapshotId,
  ProposeMiningFindingRequest, ReviewMiningFindingRequest, SignoffMiningFindingRequest,
  TransitionMiningProjectRequest,
} from './types.ts'

export { MiningError }
export { renderMiningReport }
export type { MiningErrorCode } from './error.ts'
export { MINING_CHECKS } from './types.ts'
export type {
  CaptureMiningSnapshotRequest, CreateMiningProjectRequest, MiningActiveProjectState, MiningCheck,
  InspectCcppMemorySafetyRequest, InspectPythonCommandInjectionRequest, MiningCcppCoverageDiagnostic,
  MiningCcppMemorySafetyInspection, MiningCcppMemorySafetyLead, MiningConfirmedFinding,
  MiningCoverageGap, MiningCoverageGapKind, MiningFailurePhase,
  MiningDynamicEvidence, MiningFinding, MiningFindingDisposition, MiningFindingEvidence, MiningFindingId,
  MiningFindingKind, MiningHumanReviewerId, MiningMachineReviewId, MiningMachineRunId, MiningOperationId,
  MiningProject, MiningProjectId, MiningProjectState, MiningProjectTransition, MiningProofStep, MiningReport,
  MiningPythonCommandInjectionCandidate, MiningPythonCommandInjectionInspection, MiningReportId,
  MiningSnapshot, MiningSnapshotFile, MiningSnapshotGitState, MiningSnapshotId, MiningSource,
  MiningSourceLocation, MiningStaticEvidence,
  ProposeMiningFindingRequest, ReviewMiningFindingRequest, SignoffMiningFindingRequest,
  TransitionMiningProjectRequest,
} from './types.ts'

/** Storage, Git allowlist and resource limits for source snapshot capture. */
export interface Config {
  /** Absolute directory that owns content-addressed source snapshots. */
  readonly snapshotRoot: string
  /** Exact HTTPS hostnames from which Git revisions may be fetched. */
  readonly allowedGitHosts: string[]
  /** Most regular files copied into one snapshot. */
  readonly maxFiles: number
  /** Most bytes copied across all files of one snapshot. */
  readonly maxTotalBytes: number
  /** Most bytes copied from one regular file. */
  readonly maxFileBytes: number
  /** Git executable in the subprocess provider's execution world. */
  readonly gitCommand: string
  /** Deadline in milliseconds for each Git command. */
  readonly gitTimeoutMs: number
  /** Python executable in the subprocess provider's execution world. */
  readonly pythonCommand: string
  /** Deadline in milliseconds for one Python command-injection inspection. */
  readonly analyzerTimeoutMs: number
  /** Cppcheck executable in the subprocess provider's execution world. */
  readonly cppcheckCommand: string
  /** Arguments consumed by a configured cppcheck launcher before cppcheck options. */
  readonly cppcheckLauncherArguments: string[]
  /** Operator-supplied arguments inserted before managed cppcheck output options. */
  readonly cppcheckArguments: string[]
  /** Deadline in milliseconds for one C/C++ memory-safety inspection. */
  readonly cppcheckTimeoutMs: number
  /** Most retained bytes from each child-process output stream. */
  readonly processOutputBytes: number
  /** Subprocess termination and pipe-drain grace period in milliseconds. */
  readonly processGraceMs: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Restart-safe source security review project controller. */
    securityMining: SecurityMining
  }
}

/** Cordis service for durable mining project state and guarded mutations. */
export class SecurityMining extends Service {
  static inject = ['storageDomain', 'subprocess']
  static Config: Schema<Config> = Schema.object({
    snapshotRoot: Schema.string().required().description('Absolute directory for immutable mining source snapshots.'),
    allowedGitHosts: Schema.array(Schema.string()).default([])
      .description('HTTPS Git hostnames allowed for remote source capture.'),
    maxFiles: Schema.natural().min(1).default(100_000).description('Maximum regular files copied into one snapshot.'),
    maxTotalBytes: Schema.natural().min(1).default(2_147_483_648).description('Maximum total bytes copied into one snapshot.'),
    maxFileBytes: Schema.natural().min(1).default(67_108_864).description('Maximum bytes copied from one source file.'),
    gitCommand: Schema.string().default('git').description('Git executable in the subprocess execution world.'),
    gitTimeoutMs: Schema.natural().min(1).default(120_000).description('Deadline for each Git command in milliseconds.'),
    pythonCommand: Schema.string().default('python').description('Python executable used to run the packaged AST inspector.'),
    analyzerTimeoutMs: Schema.natural().min(1).default(120_000)
      .description('Deadline for one Python command-injection inspection in milliseconds.'),
    cppcheckCommand: Schema.string().default('cppcheck').description('Cppcheck executable in the subprocess execution world.'),
    cppcheckLauncherArguments: Schema.array(Schema.string()).default([])
      .description('Arguments consumed by a configured cppcheck launcher before cppcheck options.'),
    cppcheckArguments: Schema.array(Schema.string()).default([])
      .description('Arguments inserted before managed cppcheck XML output options.'),
    cppcheckTimeoutMs: Schema.natural().min(1).default(300_000)
      .description('Deadline for one C/C++ memory-safety inspection in milliseconds.'),
    processOutputBytes: Schema.natural().min(1).default(1_048_576).description('Maximum captured bytes per child-process output stream.'),
    processGraceMs: Schema.natural().min(1).default(2_000).description('Subprocess termination grace period in milliseconds.'),
  })

  private readonly journal: MiningProjectJournal
  private readonly snapshotter: MiningSnapshotter
  private readonly pythonCommandInjection: PythonCommandInjectionInspector
  private readonly cppcheck: CppcheckInspector

  /**
   * @param ctx - Host context carrying storage and subprocess facilities.
   * @param config - Snapshot storage, Git allowlist and resource limits.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'securityMining')
    this.journal = new MiningProjectJournal(ctx)
    this.snapshotter = new MiningSnapshotter(ctx, config)
    this.pythonCommandInjection = new PythonCommandInjectionInspector(ctx, config)
    this.cppcheck = new CppcheckInspector(ctx, config)
  }

  protected async *[Service.init](): AsyncGenerator<() => Promise<void>, void> {
    await this.journal.open()
    await this.journal.recoverInterrupted(Date.now())
    yield () => this.journal.close()
  }

  /**
   * Create one fixed-scope full-review project.
   * @param request - Idempotency key, title and source location.
   * @returns the durable draft project.
   */
  createProject(request: CreateMiningProjectRequest): Promise<MiningProject> {
    return this.journal.create(request, Date.now())
  }

  /**
   * Apply one allowed lifecycle transition at an expected revision.
   * @param request - Revision guard, operation key and transition.
   * @returns the durable project snapshot produced by the operation.
   */
  transitionProject(request: TransitionMiningProjectRequest): Promise<MiningProject> {
    return this.journal.transition(request, Date.now())
  }

  /**
   * Submit one major finding with sufficient evidence for independent review.
   * @param request - Finding content and dynamic confirmation or complete static proof.
   * @returns the durable finding awaiting machine review.
   */
  proposeFinding(request: ProposeMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.proposeFinding(request, Date.now())
  }

  /**
   * Record an independent machine-review decision.
   * @param request - Reviewer run, decision and rationale.
   * @returns the durable finding after machine review.
   */
  reviewFinding(request: ReviewMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.reviewFinding(request, Date.now())
  }

  /**
   * Record an authenticated human decision after machine acceptance.
   * @param request - Human reviewer identity, decision and rationale.
   * @returns the durable confirmed or rejected finding.
   */
  signoffFinding(request: SignoffMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.signoffFinding(request, Date.now())
  }

  /**
   * List every candidate and reviewed finding of one project.
   * @param projectId - Owning project.
   * @returns detached finding snapshots.
   */
  findings(projectId: MiningProjectId): MiningFinding[] {
    return this.journal.findings(projectId)
  }

  /**
   * Build the human-review report from findings accepted by both reviewers.
   * @param projectId - Owning project.
   * @returns current project, confirmed findings and the count omitted by the evidence/review rules.
   */
  report(projectId: MiningProjectId): MiningReport {
    return this.journal.report(projectId)
  }

  /**
   * Render the current confirmed-only project report for a human security reviewer.
   * @param projectId - Owning project.
   * @returns stable Markdown containing snapshot coverage, evidence, and both review decisions.
   */
  renderReport(projectId: MiningProjectId): string {
    return renderMiningReport(this.journal.report(projectId))
  }

  /**
   * Copy one selected local directory or allowed HTTPS Git revision into immutable storage.
   * @param request - Source declaration and optional cancellation signal.
   * @returns persisted content-addressed snapshot manifest.
   */
  async captureSnapshot(request: CaptureMiningSnapshotRequest): Promise<MiningSnapshot> {
    const snapshot = await this.snapshotter.capture(request.source, request.signal)
    return this.journal.saveSnapshot(snapshot)
  }

  /**
   * Read one captured source snapshot.
   * @param id - Content-addressed snapshot id.
   * @returns the persisted manifest, or `undefined` when absent.
   */
  snapshot(id: MiningSnapshotId): MiningSnapshot | undefined {
    return this.journal.snapshot(id)
  }

  /**
   * Inspect one immutable snapshot for evidence-complete Python shell command injection.
   * @param request - Snapshot, evidence producer and optional cancellation.
   * @returns conservative static-proof candidates and parser coverage gaps.
   */
  async inspectPythonCommandInjection(
    request: InspectPythonCommandInjectionRequest,
  ): Promise<MiningPythonCommandInjectionInspection> {
    const snapshot = this.journal.snapshot(request.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot ${request.snapshotId} does not exist.`)
    }
    return await this.pythonCommandInjection.inspect(snapshot, request.producerRunId, request.signal)
  }

  /**
   * Inspect one immutable snapshot for cppcheck UAF and out-of-bounds validation leads.
   * @param request - Snapshot and optional cancellation.
   * @returns major leads that still require report-grade evidence, plus coverage diagnostics.
   */
  async inspectCcppMemorySafety(request: InspectCcppMemorySafetyRequest): Promise<MiningCcppMemorySafetyInspection> {
    const snapshot = this.journal.snapshot(request.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot ${request.snapshotId} does not exist.`)
    }
    return await this.cppcheck.inspect(snapshot, request.signal)
  }

  /**
   * Read one current project.
   * @param id - Project identifier.
   * @returns the current project, or `undefined` when absent.
   */
  project(id: MiningProjectId): MiningProject | undefined {
    return this.journal.get(id)
  }

  /**
   * List all current projects by creation order.
   * @returns detached project snapshots.
   */
  projects(): MiningProject[] {
    return this.journal.list()
  }
}

export default SecurityMining
