/**
 * Restart-safe project control for major source security reviews.
 * @module @deepseek-ai/dsh-security-mining
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-subprocess'
import { MiningAnalyzerRunner } from './analyzer.ts'
import { CLANG_STATIC_ANALYZER_ID, ClangStaticAnalyzer } from './clang-static-analyzer.ts'
import { CPPCHECK_ANALYZER_ID, CppcheckAnalyzer } from './cppcheck.ts'
import { MiningError } from './error.ts'
import { GCC_FANALYZER_ID, GccFanalyzer } from './gcc-fanalyzer.ts'
import { MiningProjectJournal } from './journal.ts'
import { PythonCommandInjectionInspector } from './python-command-injection.ts'
import { renderMiningReport } from './report.ts'
import { MiningSnapshotter } from './snapshot.ts'
import type {
  CaptureMiningSnapshotRequest, CreateMiningProjectRequest, InspectCcppMemorySafetyRequest,
  InspectPythonCommandInjectionRequest, MiningCcppMemorySafetyInspection, MiningFinding,
  MiningAnalyzerAdapter, MiningAnalyzerDescriptor, MiningAnalyzerRun, MiningAnalyzerRunId,
  MiningOperationId, MiningProject, MiningProjectId, MiningPythonCommandInjectionInspection,
  MiningReport, MiningSnapshot, MiningSnapshotId, RunMiningAnalyzerRequest,
  ProposeMiningFindingRequest, ReviewMiningFindingRequest, SignoffMiningFindingRequest,
  TransitionMiningProjectRequest,
} from './types.ts'

export { MiningError }
export { renderMiningReport }
export { CLANG_STATIC_ANALYZER_ID, CPPCHECK_ANALYZER_ID, GCC_FANALYZER_ID }
export type { MiningErrorCode } from './error.ts'
export { MINING_CHECKS } from './types.ts'
export type {
  CaptureMiningSnapshotRequest, CreateMiningProjectRequest, MiningActiveProjectState, MiningAnalyzerAdapter,
  MiningAnalyzerCommand, MiningAnalyzerCommandResult, MiningAnalyzerContext, MiningAnalyzerCoverageDiagnostic,
  MiningAnalyzerDescriptor, MiningAnalyzerId, MiningAnalyzerLanguage, MiningAnalyzerLead, MiningAnalyzerOutput,
  MiningAnalyzerRun, MiningAnalyzerRunId, MiningAnalyzerRunState, MiningCheck,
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
  RunMiningAnalyzerRequest, TransitionMiningProjectRequest,
} from './types.ts'

/** Source-capture locations, tool commands and analyzer resource limits. */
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
  /** Absolute source root reported by a cppcheck launcher when it differs from the Host analysis copy. */
  readonly cppcheckReportedSourceRoot: string
  /** GCC executable in the subprocess provider's execution world. */
  readonly gccCommand: string
  /** Arguments consumed by a configured GCC launcher before compiler options. */
  readonly gccLauncherArguments: string[]
  /** Operator-supplied compiler arguments inserted before managed analysis options. */
  readonly gccArguments: string[]
  /** Deadline in milliseconds for one C translation unit. */
  readonly gccTimeoutMs: number
  /** Most C translation units inspected by one GCC analyzer run. */
  readonly gccMaxTranslationUnits: number
  /** Clang executable in the subprocess provider's execution world. */
  readonly clangCommand: string
  /** Arguments consumed by a configured Clang launcher before compiler options. */
  readonly clangLauncherArguments: string[]
  /** Operator-supplied compiler arguments inserted before managed analysis options. */
  readonly clangArguments: string[]
  /** Deadline in milliseconds for one C or C++ translation unit. */
  readonly clangTimeoutMs: number
  /** Most C and C++ translation units inspected by one Clang analyzer run. */
  readonly clangMaxTranslationUnits: number
  /** Absolute source root reported by a launcher when it differs from the Host analysis copy. */
  readonly clangReportedSourceRoot: string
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
    cppcheckReportedSourceRoot: Schema.string().default('')
      .description('Absolute source root reported by a cppcheck launcher such as Docker; empty uses Host paths only.'),
    gccCommand: Schema.string().default('gcc').description('GCC executable in the subprocess execution world.'),
    gccLauncherArguments: Schema.array(Schema.string()).default([])
      .description('Arguments consumed by a configured GCC launcher before compiler options.'),
    gccArguments: Schema.array(Schema.string()).default([])
      .description('Compiler arguments inserted before managed GCC analyzer and SARIF options.'),
    gccTimeoutMs: Schema.natural().min(1).default(300_000)
      .description('Deadline for one GCC C translation unit in milliseconds.'),
    gccMaxTranslationUnits: Schema.natural().min(1).default(1_000)
      .description('Maximum C translation units inspected by one GCC analyzer run.'),
    clangCommand: Schema.string().default('clang').description('Clang executable in the subprocess execution world.'),
    clangLauncherArguments: Schema.array(Schema.string()).default([])
      .description('Arguments consumed by a configured Clang launcher before compiler options.'),
    clangArguments: Schema.array(Schema.string()).default([])
      .description('Compiler arguments inserted before managed Clang analyzer and SARIF options.'),
    clangTimeoutMs: Schema.natural().min(1).default(300_000)
      .description('Deadline for one Clang C or C++ translation unit in milliseconds.'),
    clangMaxTranslationUnits: Schema.natural().min(1).default(1_000)
      .description('Maximum C and C++ translation units inspected by one Clang analyzer run.'),
    clangReportedSourceRoot: Schema.string().default('')
      .description('Absolute source root reported by a launcher such as Docker; empty uses Host paths only.'),
    processOutputBytes: Schema.natural().min(1).default(1_048_576).description('Maximum captured bytes per child-process output stream.'),
    processGraceMs: Schema.natural().min(1).default(2_000).description('Subprocess termination grace period in milliseconds.'),
  })

  private readonly journal: MiningProjectJournal
  private readonly snapshotter: MiningSnapshotter
  private readonly pythonCommandInjection: PythonCommandInjectionInspector
  private readonly analyzerRunner: MiningAnalyzerRunner
  private readonly analysisLifetime = new AbortController()
  private readonly activeInspections = new Set<Promise<unknown>>()
  private readonly activeAnalyzerRuns = new Map<MiningOperationId, {
    readonly fingerprint: string
    readonly promise: Promise<MiningAnalyzerRun>
  }>()

  /**
   * @param ctx - Host context carrying storage and subprocess facilities.
   * @param config - Snapshot storage, Git allowlist and resource limits.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'securityMining')
    this.journal = new MiningProjectJournal(ctx)
    this.snapshotter = new MiningSnapshotter(ctx, config)
    this.pythonCommandInjection = new PythonCommandInjectionInspector(ctx, config)
    this.analyzerRunner = new MiningAnalyzerRunner(ctx, config)
    const clang = new ClangStaticAnalyzer(config)
    const cppcheck = new CppcheckAnalyzer(config)
    const gcc = new GccFanalyzer(config)
    ctx.effect(() => this.analyzerRunner.registry.register(clang), 'security-mining: Clang analyzer')
    ctx.effect(() => this.analyzerRunner.registry.register(cppcheck), 'security-mining: cppcheck analyzer')
    ctx.effect(() => this.analyzerRunner.registry.register(gcc), 'security-mining: GCC analyzer')
  }

  protected async *[Service.init](): AsyncGenerator<() => Promise<void>, void> {
    await this.journal.open()
    await this.journal.recoverInterrupted(Date.now())
    yield async () => {
      this.analysisLifetime.abort(new Error('The security mining service is stopping.'))
      await Promise.allSettled([
        ...[...this.activeAnalyzerRuns.values()].map(active => active.promise),
        ...this.activeInspections,
      ])
      await this.journal.close()
    }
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
   * Register one source analyzer for the caller's activation.
   * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
   * @param adapter - Unique analyzer implementation using the shared verified-copy runtime.
   * @returns disposer removing exactly this adapter.
   */
  registerAnalyzer(adapter: MiningAnalyzerAdapter): () => void {
    return this.analyzerRunner.registry.register(adapter)
  }

  /**
   * List the currently registered source analyzers.
   * @returns stable detached descriptors sorted by analyzer identity.
   */
  analyzers(): MiningAnalyzerDescriptor[] {
    return this.analyzerRunner.registry.descriptors()
  }

  /**
   * Run one analyzer with an idempotent durable terminal record.
   * Analyzer, timeout, parse and cleanup failures return a `failed` record; cancellation returns `cancelled`.
   * @param request - Operation key, immutable snapshot, analyzer identity and optional caller cancellation.
   * @returns completed, failed, cancelled, interrupted or currently running record.
   */
  runAnalyzer(request: RunMiningAnalyzerRequest): Promise<MiningAnalyzerRun> {
    const fingerprint = JSON.stringify([request.snapshotId, request.analyzerId])
    const active = this.activeAnalyzerRuns.get(request.operationId)
    if (active !== undefined) {
      if (active.fingerprint !== fingerprint) {
        throw new MiningError(
          'MINING_OPERATION_REUSED',
          `Mining operation '${request.operationId}' is already running with different input.`,
        )
      }
      return active.promise
    }
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    const promise = this.runAnalyzerOnce({ ...request, signal })
    const entry = { fingerprint, promise }
    this.activeAnalyzerRuns.set(request.operationId, entry)
    const removeActive = (): void => {
      if (this.activeAnalyzerRuns.get(request.operationId) === entry) {
        this.activeAnalyzerRuns.delete(request.operationId)
      }
    }
    void promise.then(removeActive, removeActive)
    return promise
  }

  /**
   * Read one durable analyzer execution.
   * @param id - Analyzer run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  analyzerRun(id: MiningAnalyzerRunId): MiningAnalyzerRun | undefined {
    return this.journal.analyzerRun(id)
  }

  /**
   * List durable analyzer executions.
   * @param snapshotId - Optional immutable source identity.
   * @returns records ordered by start time and identity.
   */
  analyzerRuns(snapshotId?: MiningSnapshotId): MiningAnalyzerRun[] {
    return this.journal.analyzerRuns(snapshotId)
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
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    return await this.trackInspection(this.pythonCommandInjection.inspect(snapshot, request.producerRunId, signal))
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
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    return await this.trackInspection(this.analyzerRunner.inspect(CPPCHECK_ANALYZER_ID, snapshot, signal))
  }

  private async runAnalyzerOnce(request: RunMiningAnalyzerRequest): Promise<MiningAnalyzerRun> {
    const snapshot = this.journal.snapshot(request.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot ${request.snapshotId} does not exist.`)
    }
    const started = await this.journal.beginAnalyzerRun(
      request.operationId,
      request.snapshotId,
      request.analyzerId,
      Date.now(),
    )
    if (!started.created || started.run.state.kind !== 'running') return started.run
    const startedAt = started.run.state.startedAt
    try {
      const inspection = await this.analyzerRunner.inspect(request.analyzerId, snapshot, request.signal)
      return await this.journal.finishAnalyzerRun(started.run.id, {
        kind: 'completed',
        startedAt,
        completedAt: Date.now(),
        inspection,
      })
    } catch (cause) {
      if (request.signal?.aborted) {
        return await this.journal.finishAnalyzerRun(started.run.id, {
          kind: 'cancelled',
          startedAt,
          cancelledAt: Date.now(),
        })
      }
      const code = cause instanceof MiningError ? cause.code : 'MINING_ANALYZER_FAILED'
      const message = cause instanceof Error ? cause.message : 'The mining analyzer failed unexpectedly.'
      return await this.journal.finishAnalyzerRun(started.run.id, {
        kind: 'failed',
        startedAt,
        failedAt: Date.now(),
        code,
        message,
      })
    }
  }

  private trackInspection<T>(inspection: Promise<T>): Promise<T> {
    this.activeInspections.add(inspection)
    const remove = (): void => { this.activeInspections.delete(inspection) }
    void inspection.then(remove, remove)
    return inspection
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
