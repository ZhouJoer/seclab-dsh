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
import { MiningDynamicValidationRunner } from './dynamic-validation.ts'
import { MiningError, type MiningErrorCode } from './error.ts'
import { defineMiningExtension, digestJson, MiningExtensionRegistry } from './extension-registry.ts'
import { GCC_FANALYZER_ID, GccFanalyzer } from './gcc-fanalyzer.ts'
import { MiningProjectJournal } from './journal.ts'
import { MiningExtensionPipeline } from './pipeline.ts'
import { PythonCommandInjectionInspector } from './python-command-injection.ts'
import { renderMiningReport } from './report.ts'
import { MiningReviewWorkerRegistry, runMiningReviewPool } from './review-worker.ts'
import { createMiningSnapshotReader } from './stage-run.ts'
import { MiningSnapshotter } from './snapshot.ts'
import type {
  CancelMiningProjectRequest, CaptureMiningSnapshotRequest, CompleteMiningAcquisitionRequest,
  CompleteMiningAnalysisRequest, CompleteMiningMachineReviewRequest, CompleteMiningSignoffRequest,
  CompleteMiningValidationRequest, CreateMiningProjectRequest, FailMiningProjectRequest,
  InspectCcppMemorySafetyRequest, InspectPythonCommandInjectionRequest, MiningCcppMemorySafetyInspection, MiningFinding,
  MiningAnalyzerAdapter, MiningAnalyzerDescriptor, MiningAnalyzerRun, MiningAnalyzerRunId,
  MiningDynamicValidationRun, MiningDynamicValidatorAdapter, MiningDynamicValidatorDescriptor,
  MiningMachineRunId, MiningOperationId, MiningProject, MiningProjectId, MiningPythonCommandInjectionInspection,
  MiningReport, MiningReviewBatch, MiningReviewBatchId, MiningReviewRun, MiningReviewSnapshot, MiningSnapshot,
  MiningSnapshotId, ResumeMiningProjectRequest, ReviewMiningFindingsRequest, RunMiningAnalyzerRequest,
  MiningReviewTaskResult, MiningReviewWorkerAdapter, MiningReviewWorkerDescriptor,
  RunMiningDynamicValidationRequest, ProposeMiningFindingRequest, SignoffMiningFindingRequest,
  StartMiningAcquisitionRequest, MiningExtensionAdapter, MiningExtensionDescriptor, MiningStageRun,
  MiningStageRunId, MiningExtensionSnapshotReader, RunMiningExtensionStageRequest,
} from './types.ts'

export { MiningError }
export { renderMiningReport }
export { CLANG_STATIC_ANALYZER_ID, CPPCHECK_ANALYZER_ID, GCC_FANALYZER_ID }
export { defineMiningExtension }
export { MINING_ERROR_CODES, MINING_FAILURE_SEMANTICS } from './error.ts'
export type {
  MiningErrorCode, MiningFailureOutcome, MiningFailureOwner, MiningFailureSemantics, MiningRetryDisposition,
} from './error.ts'
export { MINING_CHECKS, MINING_EXTENSION_SLOTS } from './types.ts'
export type {
  CancelMiningProjectRequest, CaptureMiningSnapshotRequest, CompleteMiningAcquisitionRequest,
  CompleteMiningAnalysisRequest, CompleteMiningMachineReviewRequest, CompleteMiningSignoffRequest,
  CompleteMiningValidationRequest, CreateMiningProjectRequest, FailMiningProjectRequest,
  MiningActiveProjectState, MiningAnalyzerAdapter,
  MiningAnalyzerCommand, MiningAnalyzerCommandResult, MiningAnalyzerContext, MiningAnalyzerCoverageDiagnostic,
  MiningAnalyzerDescriptor, MiningAnalyzerId, MiningAnalyzerLanguage, MiningAnalyzerLead, MiningAnalyzerOutput,
  MiningAnalyzerRun, MiningAnalyzerRunId, MiningAnalyzerRunState, MiningCheck,
  MiningDynamicValidationCommand, MiningDynamicValidationCommandResult, MiningDynamicValidationResult,
  MiningDynamicValidationRun, MiningDynamicValidationRunState,
  MiningDynamicValidationSubject, MiningDynamicValidatorAdapter, MiningDynamicValidatorContext,
  MiningDynamicValidatorDescriptor, MiningDynamicValidatorId, MiningDynamicValidatorOutput,
  InspectCcppMemorySafetyRequest, InspectPythonCommandInjectionRequest, MiningCcppCoverageDiagnostic,
  MiningCcppMemorySafetyInspection, MiningCcppMemorySafetyLead, MiningConfirmedFinding,
  MiningCoverageGap, MiningCoverageGapKind, MiningFailurePhase,
  MiningDynamicEvidence, MiningFinding, MiningFindingDisposition, MiningFindingEvidence, MiningFindingId,
  MiningFindingKind, MiningHumanReviewerId, MiningMachineReviewId, MiningMachineRunId, MiningOperationId,
  MiningProject, MiningProjectId, MiningProjectIntentRequest, MiningProjectState, MiningProofStep, MiningReport,
  MiningReportBasis,
  MiningPythonCommandInjectionCandidate, MiningPythonCommandInjectionInspection, MiningReportId,
  MiningReviewBatch, MiningReviewBatchId, MiningReviewBatchState,
  MiningReviewCancellation, MiningReviewRun, MiningReviewRunState, MiningReviewSnapshot, MiningReviewTaskResult,
  MiningReviewWorkerAdapter, MiningReviewWorkerContext, MiningReviewWorkerDecision, MiningReviewWorkerDescriptor,
  MiningReviewWorkerId,
  MiningExtensionActivation, MiningExtensionAdapter, MiningExtensionArtifactOutput, MiningExtensionAuthority,
  MiningExtensionCommand, MiningExtensionCommandResult, MiningExtensionDefinition, MiningExtensionDependency,
  MiningExtensionDescriptor, MiningExtensionId, MiningExtensionLeadOutput, MiningExtensionOutput,
  MiningExtensionOutputForSlot, MiningExtensionPlan, MiningExtensionPlanEntry, MiningExtensionReviewOutput,
  MiningExtensionSlot, MiningExtensionSnapshotReader, MiningExtensionStageContext, MiningExtensionValidationOutput,
  MiningStageCleanup, MiningStageRun, MiningStageRunId, MiningStageRunState, RunMiningExtensionStageRequest,
  MiningSnapshot, MiningSnapshotFile, MiningSnapshotGitState, MiningSnapshotId, MiningSource,
  MiningSourceLocation, MiningStaticEvidence,
  ProposeMiningFindingRequest, ResumeMiningProjectRequest, ReviewMiningFindingsRequest,
  RunMiningAnalyzerRequest, RunMiningDynamicValidationRequest, SignoffMiningFindingRequest,
  StartMiningAcquisitionRequest,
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
  /** Most UTF-8 bytes supplied to one dynamic-validation command on standard input. */
  readonly validationInputBytes: number
  /** Most machine-review workers active at once across one queued batch. */
  readonly reviewConcurrency: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Restart-safe source security review project controller. */
    securityMining: SecurityMining
  }

  interface Events {
    /** A serialized mining journal operation committed and live readers should reload their bounded views.
     * @mode parallel
     */
    'security-mining/mutated'(): void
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
    validationInputBytes: Schema.natural().min(1).default(262_144)
      .description('Maximum UTF-8 standard-input bytes for one dynamic-validation command.'),
    reviewConcurrency: Schema.natural().min(1).default(4)
      .description('Maximum machine-review workers active at once in a queued review batch.'),
  })

  private readonly journal: MiningProjectJournal
  private readonly snapshotter: MiningSnapshotter
  private readonly pythonCommandInjection: PythonCommandInjectionInspector
  private readonly analyzerRunner: MiningAnalyzerRunner
  private readonly dynamicValidation: MiningDynamicValidationRunner
  private readonly extensions = new MiningExtensionRegistry()
  private readonly extensionPipeline: MiningExtensionPipeline
  private readonly reviewWorkers = new MiningReviewWorkerRegistry()
  private readonly reviewConcurrency: number
  private readonly analysisLifetime = new AbortController()
  private readonly activeWork = new Set<Promise<unknown>>()
  private readonly activeAnalyzerRuns = new Map<MiningOperationId, {
    readonly fingerprint: string
    readonly promise: Promise<MiningAnalyzerRun>
  }>()
  private readonly activeDynamicValidationRuns = new Map<MiningOperationId, {
    readonly fingerprint: string
    readonly promise: Promise<MiningDynamicValidationRun>
  }>()
  private readonly activeStageRuns = new Map<MiningOperationId, {
    readonly fingerprint: string
    readonly promise: Promise<MiningStageRun>
  }>()
  private reviewTail: Promise<void> = Promise.resolve()

  /**
   * @param ctx - Host context carrying storage and subprocess facilities.
   * @param config - Snapshot storage, Git allowlist and resource limits.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'securityMining')
    this.journal = new MiningProjectJournal({
      storageDomain: ctx.storageDomain,
      miningMutationCommitted: () => {
        try { ctx.emit('security-mining/mutated') }
        catch (error) { ctx.logger.warn(`security-mining: live-view notification failed after commit: ${String(error)}`) }
      },
    })
    this.snapshotter = new MiningSnapshotter(ctx, config)
    this.pythonCommandInjection = new PythonCommandInjectionInspector(ctx, config)
    this.analyzerRunner = new MiningAnalyzerRunner(ctx, config)
    this.dynamicValidation = new MiningDynamicValidationRunner(ctx, config)
    this.extensionPipeline = new MiningExtensionPipeline(ctx, config)
    this.reviewConcurrency = config.reviewConcurrency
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
      this.analysisLifetime.abort(new MiningError('MINING_SERVICE_STOPPING', 'The security mining service is stopping.'))
      while (this.activeWork.size > 0) await Promise.allSettled([...this.activeWork])
      await this.journal.close()
    }
  }

  /**
   * Create one fixed-scope full-review project.
   * @param request - Idempotency key, title and source location.
   * @returns the durable draft project.
   */
  createProject(request: CreateMiningProjectRequest): Promise<MiningProject> {
    const extensionPlan = this.extensions.resolve(request.extensions ?? [])
    return this.journal.create({ ...request, extensionPlan }, Date.now())
  }

  /**
   * Start immutable source acquisition for one draft project.
   * @param request - Revision guard and operation key.
   * @returns the durable acquiring project.
   */
  startAcquisition(request: StartMiningAcquisitionRequest): Promise<MiningProject> {
    return this.journal.startAcquisition(request, Date.now())
  }

  /**
   * Bind one captured immutable snapshot and enter source analysis.
   * @param request - Revision guard, operation key and snapshot identity.
   * @returns the durable reviewing project.
   */
  completeAcquisition(request: CompleteMiningAcquisitionRequest): Promise<MiningProject> {
    return this.journal.completeAcquisition(request, Date.now())
  }

  /**
   * Finish source analysis and enter finding validation.
   * @param request - Revision guard and operation key.
   * @returns the durable validating project.
   */
  completeAnalysis(request: CompleteMiningAnalysisRequest): Promise<MiningProject> {
    return this.journal.completeAnalysis(request, Date.now())
  }

  /**
   * Lock validation inputs and create a service-owned durable report.
   * @param request - Revision guard and operation key.
   * @returns the project awaiting machine review.
   */
  completeValidation(request: CompleteMiningValidationRequest): Promise<MiningProject> {
    return this.journal.completeValidation(request, Date.now())
  }

  /**
   * Advance after a durable machine-review batch and every candidate review have settled.
   * @param request - Revision guard, operation key and review batch identity.
   * @returns the project awaiting human signoff.
   */
  completeMachineReview(request: CompleteMiningMachineReviewRequest): Promise<MiningProject> {
    return this.journal.completeMachineReview(request, Date.now())
  }

  /**
   * Finalize the durable report under an authenticated human identity.
   * @param request - Revision guard, operation key and reviewer identity.
   * @returns the completed project.
   */
  completeSignoff(request: CompleteMiningSignoffRequest): Promise<MiningProject> {
    return this.journal.completeSignoff(request, Date.now())
  }

  /**
   * Stop one nonterminal project with a classified failure.
   * @param request - Revision guard, operation key and failure class.
   * @returns the failed project.
   */
  failProject(request: FailMiningProjectRequest): Promise<MiningProject> {
    return this.journal.failProject(request, Date.now())
  }

  /**
   * Cancel one nonterminal project.
   * @param request - Revision guard and operation key.
   * @returns the cancelled project.
   */
  cancelProject(request: CancelMiningProjectRequest): Promise<MiningProject> {
    return this.journal.cancelProject(request, Date.now())
  }

  /**
   * Resume the exact active state retained by restart recovery.
   * @param request - Revision guard and operation key.
   * @returns the resumed project.
   */
  resumeProject(request: ResumeMiningProjectRequest): Promise<MiningProject> {
    return this.journal.resumeProject(request, Date.now())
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
   * Register one fixed-slot extension for the caller's Cordis effect lifetime.
   * @param adapter - Typed extension implementation and schemas.
   * @returns disposer removing exactly this implementation.
   */
  registerExtension(adapter: MiningExtensionAdapter): () => void {
    return this.extensions.register(adapter)
  }

  /**
   * List currently available fixed-slot extensions.
   * @returns detached descriptors in execution order.
   */
  extensionCatalog(): MiningExtensionDescriptor[] {
    return this.extensions.descriptors()
  }

  /**
   * Execute one exact extension version locked into a project plan.
   * @param request - Project, slot, extension, JSON input, retry link and cancellation.
   * @returns durable completed, failed, blocked or cancelled attempt.
   */
  runExtensionStage(request: RunMiningExtensionStageRequest): Promise<MiningStageRun> {
    const inputDigest = digestJson(request.input)
    const fingerprint = JSON.stringify([
      request.projectId,
      request.extensionId,
      request.slot,
      inputDigest,
      request.retryOf ?? null,
    ])
    const active = this.activeStageRuns.get(request.operationId)
    if (active !== undefined) {
      if (active.fingerprint !== fingerprint) {
        throw new MiningError(
          'MINING_OPERATION_REUSED',
          `Mining operation '${request.operationId}' is already running with different extension input.`,
        )
      }
      return active.promise
    }
    const promise = this.trackWork(this.runExtensionStageOnce(request, inputDigest))
    this.activeStageRuns.set(request.operationId, { fingerprint, promise })
    void promise.then(
      () => { this.activeStageRuns.delete(request.operationId) },
      () => { this.activeStageRuns.delete(request.operationId) },
    )
    return promise
  }

  /**
   * Read one durable extension attempt.
   * @param id - Stage-run identity.
   * @returns detached attempt, or `undefined` when absent.
   */
  stageRun(id: MiningStageRunId): MiningStageRun | undefined {
    return this.journal.stageRun(id)
  }

  /**
   * List durable extension attempts.
   * @param projectId - Optional owning project.
   * @returns attempts ordered by start time and identity.
   */
  stageRuns(projectId?: MiningProjectId): MiningStageRun[] {
    return this.journal.stageRuns(projectId)
  }

  /**
   * Register one independent machine-review worker for the caller's activation.
   * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
   * @param adapter - Unique review implementation.
   * @returns disposer removing exactly this worker.
   */
  registerReviewWorker(adapter: MiningReviewWorkerAdapter): () => void {
    return this.reviewWorkers.register(adapter)
  }

  /**
   * List the currently registered machine-review workers.
   * @returns stable detached descriptors sorted by worker identity.
   */
  reviewWorkerCatalog(): MiningReviewWorkerDescriptor[] {
    return this.reviewWorkers.descriptors()
  }

  /**
   * Review pending findings with the configured service-wide concurrency limit.
   * Batches execute in request order; worker failures settle one task and storage failures interrupt the batch.
   * @param request - Project, worker, optional exact finding order and cancellation.
   * @returns the durable batch with input-order reviewed, failed or cancelled results.
   */
  reviewFindings(request: ReviewMiningFindingsRequest): Promise<MiningReviewBatch> {
    const result = this.reviewTail.then(async () => await this.reviewFindingsOnce(request))
    this.reviewTail = result.then(() => {}, () => {})
    return this.trackWork(result)
  }

  /**
   * Read one durable machine-review batch.
   * @param id - Service-generated batch identity.
   * @returns detached batch record, or `undefined` when absent.
   */
  reviewBatch(id: MiningReviewBatchId): MiningReviewBatch | undefined {
    return this.journal.reviewBatch(id)
  }

  /**
   * List durable machine-review batches.
   * @param projectId - Optional owning project.
   * @returns batches ordered by start time and identity.
   */
  reviewBatches(projectId?: MiningProjectId): MiningReviewBatch[] {
    return this.journal.reviewBatches(projectId)
  }

  /**
   * Read one durable machine-review worker run.
   * @param id - Service-generated worker run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  reviewRun(id: MiningMachineRunId): MiningReviewRun | undefined {
    return this.journal.reviewRun(id)
  }

  /**
   * List durable worker runs in one review batch.
   * @param batchId - Optional owning batch.
   * @returns runs ordered by start time and identity.
   */
  reviewRuns(batchId?: MiningReviewBatchId): MiningReviewRun[] {
    return this.journal.reviewRuns(batchId)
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
   * Read the current durable report generation.
   * @param projectId - Owning project.
   * @returns persisted project stage, exact finding membership and generation basis.
   */
  report(projectId: MiningProjectId): MiningReport {
    return this.journal.report(projectId)
  }

  /**
   * Read one durable report by service-generated identity.
   * @param id - Report identity.
   * @returns detached report projection, or `undefined` when absent.
   */
  reportById(id: MiningReport['id']): MiningReport | undefined {
    return this.journal.reportById(id)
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
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    return await this.trackWork((async () => {
      const snapshot = await this.snapshotter.capture(request.source, signal)
      return this.journal.saveSnapshot(snapshot)
    })())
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
   * Open manifest-checked read access to one captured source snapshot.
   * @param id - Content-addressed snapshot id.
   * @returns a reader for exact manifest paths, or `undefined` when the snapshot is absent.
   * @throws MiningError when retained snapshot content cannot be opened safely.
   */
  async snapshotReader(id: MiningSnapshotId): Promise<MiningExtensionSnapshotReader | undefined> {
    const snapshot = this.journal.snapshot(id)
    if (snapshot === undefined) return undefined
    try {
      return await createMiningSnapshotReader(snapshot)
    } catch (cause) {
      if (cause instanceof MiningError) throw cause
      throw new MiningError(
        'MINING_SNAPSHOT_INTEGRITY_FAILED',
        `Mining snapshot '${id}' content cannot be opened safely.`,
        { cause },
      )
    }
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
   * Register one dynamic validator for the caller's activation.
   * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
   * @param adapter - Unique validator using the shared verified-copy process runtime.
   * @returns disposer removing exactly this validator.
   */
  registerDynamicValidator(adapter: MiningDynamicValidatorAdapter): () => void {
    return this.dynamicValidation.registry.register(adapter)
  }

  /**
   * List the currently registered dynamic validators.
   * @returns stable detached descriptors sorted by validator identity.
   */
  dynamicValidators(): MiningDynamicValidatorDescriptor[] {
    return this.dynamicValidation.registry.descriptors()
  }

  /**
   * Run one dynamic validator as an idempotent durable project attempt.
   * Confirmation becomes report-grade evidence only after adapter work and cleanup settle.
   * @param request - Operation, project, validator, hypothesis, optional retry link and cancellation.
   * @returns completed, failed, cancelled, interrupted or currently running durable record.
   */
  runDynamicValidation(request: RunMiningDynamicValidationRequest): Promise<MiningDynamicValidationRun> {
    const fingerprint = JSON.stringify([
      request.projectId,
      request.validatorId,
      request.subject,
      request.retryOf ?? null,
    ])
    const active = this.activeDynamicValidationRuns.get(request.operationId)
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
    const promise = this.trackWork(this.runDynamicValidationOnce({ ...request, signal }))
    const entry = { fingerprint, promise }
    this.activeDynamicValidationRuns.set(request.operationId, entry)
    const removeActive = (): void => {
      if (this.activeDynamicValidationRuns.get(request.operationId) === entry) {
        this.activeDynamicValidationRuns.delete(request.operationId)
      }
    }
    void promise.then(removeActive, removeActive)
    return promise
  }

  /**
   * Read one durable dynamic-validation attempt.
   * @param id - Service-generated run identity.
   * @returns detached run record, or `undefined` when absent.
   */
  dynamicValidationRun(id: MiningMachineRunId): MiningDynamicValidationRun | undefined {
    return this.journal.dynamicValidationRun(id)
  }

  /**
   * List durable dynamic-validation attempts.
   * @param projectId - Optional owning project.
   * @returns runs ordered by start time and identity.
   */
  dynamicValidationRuns(projectId?: MiningProjectId): MiningDynamicValidationRun[] {
    return this.journal.dynamicValidationRuns(projectId)
  }

  /**
   * Run one analyzer with an idempotent durable terminal record.
   * Analyzer, timeout, parse and cleanup failures return a `failed` record; cancellation returns `cancelled`.
   * @param request - Operation, project, snapshot, analyzer, optional retry link and cancellation.
   * @returns completed, failed, cancelled, interrupted or currently running record.
   */
  runAnalyzer(request: RunMiningAnalyzerRequest): Promise<MiningAnalyzerRun> {
    const fingerprint = JSON.stringify([
      request.projectId,
      request.snapshotId,
      request.analyzerId,
      request.retryOf ?? null,
    ])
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
    const promise = this.trackWork(this.runAnalyzerOnce({ ...request, signal }))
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
    return await this.trackWork(this.pythonCommandInjection.inspect(snapshot, request.producerRunId, signal))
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
    return await this.trackWork(this.analyzerRunner.inspect(CPPCHECK_ANALYZER_ID, snapshot, signal))
  }

  private async runDynamicValidationOnce(
    request: RunMiningDynamicValidationRequest,
  ): Promise<MiningDynamicValidationRun> {
    const project = this.journal.get(request.projectId)
    if (project === undefined) {
      throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
    }
    if (project.snapshotId === undefined) {
      throw new MiningError('MINING_SOURCE_INVALID', `Mining project '${request.projectId}' has no bound snapshot.`)
    }
    const snapshot = this.journal.snapshot(project.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${project.snapshotId}' does not exist.`)
    }
    const started = await this.journal.beginDynamicValidationRun(request, snapshot.id, Date.now())
    if (!started.execute || started.run.state.kind !== 'running') return started.run
    const startedAt = started.run.state.startedAt
    try {
      const result = await this.dynamicValidation.validate(request, snapshot, started.run.id, request.signal)
      return await this.journal.finishDynamicValidationRun(started.run.id, {
        kind: 'completed',
        startedAt,
        completedAt: Date.now(),
        result,
      })
    } catch (cause) {
      if (request.signal?.aborted) {
        return await this.journal.finishDynamicValidationRun(started.run.id, {
          kind: 'cancelled',
          startedAt,
          cancelledAt: Date.now(),
        })
      }
      const code = cause instanceof MiningError ? cause.code : 'MINING_VALIDATION_FAILED'
      const message = cause instanceof Error ? cause.message : 'The mining dynamic validator failed unexpectedly.'
      const outcome = cause instanceof MiningError && cause.semantics.outcome !== 'committed'
        ? cause.semantics.outcome
        : 'unknown'
      return await this.journal.finishDynamicValidationRun(started.run.id, {
        kind: 'failed',
        startedAt,
        failedAt: Date.now(),
        code,
        message,
        outcome,
      })
    }
  }

  private async runAnalyzerOnce(request: RunMiningAnalyzerRequest): Promise<MiningAnalyzerRun> {
    const snapshot = this.journal.snapshot(request.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot ${request.snapshotId} does not exist.`)
    }
    const started = await this.journal.beginAnalyzerRun(request, Date.now())
    if (!started.execute || started.run.state.kind !== 'running') return started.run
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

  private async runExtensionStageOnce(
    request: RunMiningExtensionStageRequest,
    inputDigest: string,
  ): Promise<MiningStageRun> {
    const project = this.journal.get(request.projectId)
    if (project === undefined) {
      throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
    }
    const entry = project.extensionPlan?.entries.find(candidate =>
      candidate.id === request.extensionId && candidate.slot === request.slot)
    if (entry === undefined) {
      throw new MiningError(
        'MINING_EXTENSION_PLAN_INVALID',
        `Mining extension '${request.extensionId}' is not locked in slot '${request.slot}' for this project.`,
      )
    }
    assertExtensionSlotState(project, entry.slot)
    const adapter = this.extensions.get(entry.id, entry.version)
    let input = request.input
    let validatedInputDigest = inputDigest
    if (adapter !== undefined) {
      const parsed = adapter.inputSchema.safeParse(request.input)
      if (!parsed.success) {
        throw new MiningError(
          'MINING_EXTENSION_INPUT_INVALID',
          `Mining extension '${entry.id}' input does not match '${entry.inputSchemaId}'.`,
          { cause: parsed.error },
        )
      }
      input = parsed.data
      validatedInputDigest = digestJson(input)
    }
    const started = await this.journal.beginStageRun({
      operationId: request.operationId,
      projectId: request.projectId,
      entry,
      inputDigest: validatedInputDigest,
      ...request.retryOf === undefined ? {} : { retryOf: request.retryOf },
    }, Date.now())
    if (!started.execute || started.run.state.kind !== 'running') return started.run
    const startedAt = started.run.state.startedAt
    if (adapter === undefined) {
      return await this.journal.finishStageRun(started.run.id, {
        kind: 'blocked',
        startedAt,
        blockedAt: Date.now(),
        code: 'MINING_EXTENSION_UNAVAILABLE',
        message: `Mining extension '${entry.id}' version '${entry.version}' is unavailable.`,
        cleanup: { kind: 'not-required' },
      })
    }
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    const snapshot = project.snapshotId === undefined ? undefined : this.journal.snapshot(project.snapshotId)
    try {
      const result = await this.extensionPipeline.execute(
        started.run.id,
        adapter,
        entry,
        project,
        snapshot,
        input,
        signal,
      )
      if (signal.aborted) {
        return await this.journal.finishStageRun(started.run.id, {
          kind: 'cancelled',
          startedAt,
          cancelledAt: Date.now(),
          cleanup: result.cleanup,
        })
      }
      if (result.kind === 'failed') {
        return await this.journal.finishStageRun(started.run.id, {
          kind: 'failed',
          startedAt,
          failedAt: Date.now(),
          code: result.code,
          message: result.message,
          cleanup: result.cleanup,
        })
      }
      return await this.journal.finishStageRun(started.run.id, {
        kind: 'completed',
        startedAt,
        completedAt: Date.now(),
        output: result.output,
        outputDigest: digestJson(result.output),
        cleanup: result.cleanup,
      })
    } catch (cause) {
      if (signal.aborted) {
        return await this.journal.finishStageRun(started.run.id, {
          kind: 'cancelled',
          startedAt,
          cancelledAt: Date.now(),
          cleanup: { kind: 'not-required' },
        })
      }
      const code = cause instanceof MiningError ? cause.code : 'MINING_EXTENSION_STAGE_FAILED'
      const message = cause instanceof Error ? cause.message : 'The mining extension stage failed unexpectedly.'
      return await this.journal.finishStageRun(started.run.id, {
        kind: 'failed',
        startedAt,
        failedAt: Date.now(),
        code,
        message,
        cleanup: { kind: 'not-required' },
      })
    }
  }

  private async reviewFindingsOnce(request: ReviewMiningFindingsRequest): Promise<MiningReviewBatch> {
    const project = this.journal.get(request.projectId)
    if (project === undefined) {
      throw new MiningError('MINING_PROJECT_NOT_FOUND', `Mining project '${request.projectId}' does not exist.`)
    }
    if (project.snapshotId === undefined) {
      throw new MiningError('MINING_REVIEW_TARGET_INVALID', `Mining project '${request.projectId}' has no bound snapshot.`)
    }
    const snapshot = this.journal.snapshot(project.snapshotId)
    if (snapshot === undefined) {
      throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${project.snapshotId}' does not exist.`)
    }
    const adapter = this.reviewWorkers.get(request.workerId)
    const prior = this.journal.reviewBatchForOperation(request.operationId)
    if (prior !== undefined && (prior.projectId !== request.projectId || prior.workerId !== request.workerId
      || (request.findingIds !== undefined && !sameIds(request.findingIds, prior.findingIds)))) {
      throw new MiningError(
        'MINING_OPERATION_REUSED',
        `Mining operation '${request.operationId}' was already used for a different review batch.`,
      )
    }
    const findings = this.selectReviewFindings(
      request,
      this.journal.findings(project.id),
      prior?.findingIds,
    )
    const signal = request.signal === undefined
      ? this.analysisLifetime.signal
      : AbortSignal.any([request.signal, this.analysisLifetime.signal])
    const started = await this.journal.beginReviewBatch({
      operationId: request.operationId,
      projectId: project.id,
      workerId: adapter.id,
      findingIds: findings.map(finding => finding.id),
    }, Date.now())
    if (!started.execute || started.batch.state.kind !== 'running') return started.batch
    const startedAt = started.batch.state.startedAt
    try {
      const results = await runMiningReviewPool(
        findings,
        this.reviewConcurrency,
        signal,
        async finding => await this.reviewOne(started.batch.id, adapter, project, snapshot, finding, signal),
      )
      return await this.journal.finishReviewBatch(started.batch.id, signal.aborted
        ? { kind: 'cancelled', startedAt, cancelledAt: Date.now(), results }
        : { kind: 'completed', startedAt, completedAt: Date.now(), results })
    } catch (cause) {
      await this.journal.finishReviewBatch(started.batch.id, {
        kind: 'interrupted',
        startedAt,
        interruptedAt: Date.now(),
      })
      throw cause
    }
  }

  private selectReviewFindings(
    request: ReviewMiningFindingsRequest,
    findings: readonly MiningFinding[],
    retryFindingIds?: readonly MiningFinding['id'][],
  ): MiningFinding[] {
    if (request.findingIds === undefined && retryFindingIds === undefined) {
      return findings.filter(finding => finding.disposition.kind === 'awaiting-machine-review')
    }
    const byId = new Map(findings.map(finding => [finding.id, finding]))
    const selected: MiningFinding[] = []
    const seen = new Set<string>()
    for (const id of retryFindingIds ?? request.findingIds ?? []) {
      if (seen.has(id)) {
        throw new MiningError('MINING_REVIEW_TARGET_INVALID', `Mining finding '${id}' appears more than once in the review batch.`)
      }
      seen.add(id)
      const finding = byId.get(id)
      if (finding === undefined) {
        throw new MiningError(
          'MINING_REVIEW_TARGET_INVALID',
          `Mining finding '${id}' does not belong to project '${request.projectId}'.`,
        )
      }
      if (retryFindingIds === undefined && finding.disposition.kind !== 'awaiting-machine-review') {
        throw new MiningError(
          'MINING_FINDING_NOT_REVIEWABLE',
          `Mining finding '${id}' cannot be reviewed while '${finding.disposition.kind}'.`,
        )
      }
      selected.push(finding)
    }
    return selected
  }

  private async reviewOne(
    batchId: MiningReviewBatchId,
    adapter: MiningReviewWorkerAdapter,
    project: MiningProject,
    snapshot: MiningSnapshot,
    finding: MiningFinding,
    signal: AbortSignal,
  ): Promise<MiningReviewTaskResult> {
    const run = await this.journal.beginReviewRun(batchId, finding.id, Date.now())
    const reviewerRunId = run.id
    const startedAt = run.state.startedAt
    if (run.state.kind === 'completed') {
      const reviewed = await this.journal.applyReviewRun(reviewerRunId, Date.now())
      return { kind: 'reviewed', findingId: finding.id, reviewerRunId, finding: reviewed }
    }
    if (run.state.kind === 'failed') {
      return {
        kind: 'failed',
        findingId: finding.id,
        reviewerRunId,
        code: run.state.code,
        message: run.state.message,
      }
    }
    if (run.state.kind === 'cancelled') {
      return { kind: 'cancelled', findingId: finding.id, execution: { kind: 'started', reviewerRunId } }
    }
    if (run.state.kind === 'interrupted') {
      throw new MiningError('MINING_REVIEW_BATCH_INCOMPLETE', `Mining review run '${reviewerRunId}' did not resume.`)
    }
    let decision: Awaited<ReturnType<MiningReviewWorkerAdapter['review']>>
    try {
      const snapshotReader = await createMiningSnapshotReader(snapshot)
      decision = await adapter.review({
        reviewerRunId,
        project,
        snapshot: detachedReviewSnapshot(snapshot),
        snapshotReader,
        finding,
        signal,
      })
      signal.throwIfAborted()
    } catch (cause) {
      if (signal.aborted) {
        await this.journal.finishReviewRun(reviewerRunId, {
          kind: 'cancelled',
          startedAt,
          cancelledAt: Date.now(),
        })
        return { kind: 'cancelled', findingId: finding.id, execution: { kind: 'started', reviewerRunId } }
      }
      const failure = reviewFailure(cause)
      await this.journal.finishReviewRun(reviewerRunId, {
        kind: 'failed',
        startedAt,
        failedAt: Date.now(),
        ...failure,
      })
      return { kind: 'failed', findingId: finding.id, reviewerRunId, ...failure }
    }
    await this.journal.recordReviewDecision(reviewerRunId, decision, Date.now())
    const reviewed = await this.journal.applyReviewRun(reviewerRunId, Date.now())
    return { kind: 'reviewed', findingId: finding.id, reviewerRunId, finding: reviewed }
  }

  private trackWork<T>(work: Promise<T>): Promise<T> {
    this.activeWork.add(work)
    const remove = (): void => { this.activeWork.delete(work) }
    void work.then(remove, remove)
    return work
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

function reviewFailure(cause: unknown): { readonly code: MiningErrorCode; readonly message: string } {
  if (cause instanceof MiningError) return { code: cause.code, message: cause.message }
  if (cause instanceof Error) return { code: 'MINING_REVIEW_WORKER_FAILED', message: cause.message }
  return { code: 'MINING_REVIEW_WORKER_FAILED', message: 'The mining review worker failed unexpectedly.' }
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function detachedReviewSnapshot(snapshot: MiningSnapshot): MiningReviewSnapshot {
  return {
    id: snapshot.id,
    source: { ...snapshot.source },
    files: snapshot.files.map(file => ({ ...file })),
    coverageGaps: snapshot.coverageGaps.map(gap => ({ ...gap })),
    totalBytes: snapshot.totalBytes,
    ...snapshot.git === undefined ? {} : { git: { ...snapshot.git } },
    createdAt: snapshot.createdAt,
  }
}

function assertExtensionSlotState(project: MiningProject, slot: MiningExtensionDescriptor['slot']): void {
  const expected = slot === 'before-analysis' || slot === 'analysis' || slot === 'after-analysis'
    ? 'reviewing'
    : slot === 'before-validation' || slot === 'validation' || slot === 'after-validation'
      ? 'validating'
      : slot === 'before-review'
        ? 'awaiting-machine-review'
        : slot === 'after-review'
          ? 'awaiting-signoff'
          : 'completed'
  if (project.state.kind !== expected) {
    throw new MiningError(
      'MINING_INVALID_TRANSITION',
      `Mining extension slot '${slot}' requires project state '${expected}', not '${project.state.kind}'.`,
    )
  }
}
