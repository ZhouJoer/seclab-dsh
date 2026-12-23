/** Public project and request types for restart-safe source security review. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ZodType } from 'zod'
import type { MiningErrorCode } from './error.ts'

/** Opaque identifier of one mining project. */
export type MiningProjectId = Branded<'MiningProjectId'>

/** Caller-owned idempotency key for one project mutation. */
export type MiningOperationId = Branded<'MiningOperationId'>

/** Opaque identity of one registered mining extension. */
export type MiningExtensionId = Branded<'MiningExtensionId'>

/** Opaque identity of one durable extension-stage attempt. */
export type MiningStageRunId = Branded<'MiningStageRunId'>

/** Fixed insertion points around the versioned mining lifecycle. */
export type MiningExtensionSlot =
  | 'before-analysis'
  | 'analysis'
  | 'after-analysis'
  | 'before-validation'
  | 'validation'
  | 'after-validation'
  | 'before-review'
  | 'after-review'
  | 'after-report'

/** Ordered fixed slots; extensions cannot add lifecycle states. */
export const MINING_EXTENSION_SLOTS: readonly MiningExtensionSlot[] = [
  'before-analysis',
  'analysis',
  'after-analysis',
  'before-validation',
  'validation',
  'after-validation',
  'before-review',
  'after-review',
  'after-report',
]

/** Exact extension version required by a dependent contribution. */
export interface MiningExtensionDependency {
  readonly id: MiningExtensionId
  readonly version: string
}

/** Capabilities the core may expose to an extension attempt. */
export type MiningExtensionAuthority =
  | 'snapshot:read'
  | 'process:direct'
  | 'artifact:write'
  | 'evidence:write'

/** Stable public metadata for one registered extension. */
export interface MiningExtensionDescriptor {
  readonly id: MiningExtensionId
  readonly version: string
  readonly title: string
  readonly slot: MiningExtensionSlot
  readonly dependencies: readonly MiningExtensionDependency[]
  readonly mode: 'blocking' | 'advisory'
  readonly retry: 'same-operation' | 'new-operation' | 'never'
  readonly recovery: 'retry' | 'manual'
  readonly authorities: readonly MiningExtensionAuthority[]
  readonly maxParallel: number
  readonly timeoutMs: number
  readonly configSchemaId: string
  readonly inputSchemaId: string
  readonly outputSchemaId: string
}

/** Project-owned activation input validated when its execution plan is locked. */
export interface MiningExtensionActivation {
  readonly id: MiningExtensionId
  readonly config: JsonValue
}

/** One immutable extension entry retained with a project. */
export interface MiningExtensionPlanEntry extends MiningExtensionDescriptor {
  readonly order: number
  readonly config: JsonValue
  readonly configDigest: string
}

/** Complete extension order and versions fixed at project creation. */
export interface MiningExtensionPlan {
  readonly version: 1
  readonly entries: readonly MiningExtensionPlanEntry[]
  readonly digest: string
}

/** Non-authoritative artifact reference emitted by an extension slot. */
export interface MiningExtensionArtifactOutput {
  readonly kind: 'supplemental-artifact'
  readonly name: string
  readonly mediaType: string
  readonly reference: string
  readonly contentDigest: string
}

/** Validation-only lead emitted from the analysis slot. */
export interface MiningExtensionLeadOutput {
  readonly kind: 'analysis-lead'
  readonly findingKind: MiningFindingKind
  readonly severity: 'high' | 'critical'
  readonly summary: string
  readonly locations: readonly MiningSourceLocation[]
}

/** Non-authoritative validation observation emitted from the validation slot. */
export interface MiningExtensionValidationOutput {
  readonly kind: 'validation-result'
  readonly conclusion: 'confirmed' | 'not-confirmed' | 'inconclusive'
  readonly rationale: string
  readonly artifactRefs: readonly string[]
}

/** Advisory decision emitted before the fixed machine-review stage. */
export interface MiningExtensionReviewOutput {
  readonly kind: 'review-decision'
  readonly decision: 'accept' | 'reject' | 'abstain'
  readonly rationale: string
}

/** Every output admitted by a fixed extension slot. */
export type MiningExtensionOutput =
  | MiningExtensionArtifactOutput
  | MiningExtensionLeadOutput
  | MiningExtensionValidationOutput
  | MiningExtensionReviewOutput

/** Output selected by one fixed extension slot. */
export type MiningExtensionOutputForSlot<S extends MiningExtensionSlot> =
  S extends 'analysis' ? MiningExtensionLeadOutput
    : S extends 'validation' ? MiningExtensionValidationOutput
      : S extends 'before-review' ? MiningExtensionReviewOutput
        : MiningExtensionArtifactOutput

/** Direct bounded command available only to extensions declaring `process:direct`. */
export interface MiningExtensionCommand {
  readonly command: string
  readonly arguments: readonly string[]
  readonly timeoutMs: number
  readonly input?: string
}

/** Settled direct-process facts returned without shell interpretation. */
export interface MiningExtensionCommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: string
  readonly stderr: string
}

/** Read-only access to a verified immutable snapshot manifest. */
export interface MiningExtensionSnapshotReader {
  readonly id: MiningSnapshotId
  readonly files: readonly MiningSnapshotFile[]
  /**
   * Read one manifest path without following a final symbolic link.
   * @param path - Exact portable path present in the snapshot manifest.
   * @returns retained file bytes.
   */
  read(path: string): Promise<Uint8Array>
}

/** Core-owned resources supplied to one extension attempt. */
export interface MiningExtensionStageContext<S extends MiningExtensionSlot = MiningExtensionSlot> {
  readonly runId: MiningStageRunId
  readonly project: MiningProject
  readonly slot: S
  readonly config: JsonValue
  readonly signal: AbortSignal
  readonly snapshot?: MiningExtensionSnapshotReader
  readonly execute?: (command: MiningExtensionCommand) => Promise<MiningExtensionCommandResult>
}

/** Typed extension definition accepted by `defineMiningExtension`. */
export interface MiningExtensionDefinition<S extends MiningExtensionSlot, I extends JsonValue> extends MiningExtensionDescriptor {
  readonly slot: S
  readonly configSchema: ZodType<JsonValue>
  readonly inputSchema: ZodType<I>
  readonly outputSchema: ZodType<MiningExtensionOutputForSlot<S>>
  /**
   * Run one bounded attempt without direct project mutation authority.
   * @param context - Locked project, validated config, cancellation and declared capabilities.
   * @param input - Slot input after schema validation.
   * @returns one output allowed by the fixed slot.
   */
  run(context: MiningExtensionStageContext<S>, input: I): Promise<MiningExtensionOutputForSlot<S>>
  /**
   * Release extension-owned resources after one started attempt.
   * @param context - The same attempt context passed to `run`.
   * @returns resolution after cleanup is observable.
   */
  cleanup?(context: MiningExtensionStageContext<S>): Promise<void>
}

/** Runtime-erased extension implementation stored by the registry. */
export interface MiningExtensionAdapter extends MiningExtensionDescriptor {
  readonly configSchema: ZodType<JsonValue>
  readonly inputSchema: ZodType<JsonValue>
  readonly outputSchema: ZodType<MiningExtensionOutput>
  run(context: MiningExtensionStageContext, input: JsonValue): Promise<MiningExtensionOutput>
  cleanup?(context: MiningExtensionStageContext): Promise<void>
}

/** Request to execute one locked extension entry. */
export interface RunMiningExtensionStageRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly extensionId: MiningExtensionId
  readonly slot: MiningExtensionSlot
  readonly input: JsonValue
  readonly retryOf?: MiningStageRunId
  readonly signal?: AbortSignal
}

/** Cleanup result retained for every started extension attempt. */
export type MiningStageCleanup =
  | { readonly kind: 'not-required' }
  | { readonly kind: 'completed'; readonly completedAt: number }
  | { readonly kind: 'failed'; readonly failedAt: number; readonly message: string }

/** Durable state of one extension-stage attempt. */
export type MiningStageRunState =
  | { readonly kind: 'running'; readonly startedAt: number }
  | {
    readonly kind: 'completed'
    readonly startedAt: number
    readonly completedAt: number
    readonly output: MiningExtensionOutput
    readonly outputDigest: string
    readonly cleanup: MiningStageCleanup
  }
  | {
    readonly kind: 'failed'
    readonly startedAt: number
    readonly failedAt: number
    readonly code: MiningErrorCode
    readonly message: string
    readonly cleanup: MiningStageCleanup
  }
  | {
    readonly kind: 'blocked'
    readonly startedAt: number
    readonly blockedAt: number
    readonly code: 'MINING_EXTENSION_UNAVAILABLE'
    readonly message: string
    readonly cleanup: { readonly kind: 'not-required' }
  }
  | { readonly kind: 'cancelled'; readonly startedAt: number; readonly cancelledAt: number; readonly cleanup: MiningStageCleanup }
  | { readonly kind: 'interrupted'; readonly startedAt: number; readonly interruptedAt: number }

/** Durable extension attempt bound to one locked project plan entry. */
export interface MiningStageRun {
  readonly id: MiningStageRunId
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly extensionId: MiningExtensionId
  readonly extensionVersion: string
  readonly slot: MiningExtensionSlot
  readonly inputDigest: string
  readonly retryOf?: MiningStageRunId
  readonly state: MiningStageRunState
}

/** Opaque identifier of an immutable acquired source snapshot. */
export type MiningSnapshotId = Branded<'MiningSnapshotId'>

/** One immutable file copied into a source snapshot. */
export interface MiningSnapshotFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly executable: boolean
}

/** Reason part of the selected source was not included in a snapshot. */
export type MiningCoverageGapKind =
  | 'git-submodule'
  | 'git-lfs-pointer'
  | 'symbolic-link'
  | 'special-file'
  | 'file-too-large'
  | 'file-count-limit'
  | 'total-size-limit'
  | 'unreadable-entry'
  | 'vcs-metadata'
  | 'non-atomic-local-copy'

/** Explicitly recorded source-snapshot coverage gap. */
export interface MiningCoverageGap {
  readonly kind: MiningCoverageGapKind
  readonly path?: string
  readonly detail: string
}

/** Git facts observed for a source snapshot. */
export interface MiningSnapshotGitState {
  readonly commit: string
  readonly dirty: boolean
}

/** Immutable copied source tree and its complete coverage manifest. */
export interface MiningSnapshot {
  readonly id: MiningSnapshotId
  readonly source: MiningSource
  readonly directory: string
  readonly files: readonly MiningSnapshotFile[]
  readonly coverageGaps: readonly MiningCoverageGap[]
  readonly totalBytes: number
  readonly git?: MiningSnapshotGitState
  readonly createdAt: number
}

/** Snapshot metadata supplied to review workers without the durable storage path. */
export interface MiningReviewSnapshot {
  readonly id: MiningSnapshotId
  readonly source: MiningSource
  readonly files: readonly MiningSnapshotFile[]
  readonly coverageGaps: readonly MiningCoverageGap[]
  readonly totalBytes: number
  readonly git?: MiningSnapshotGitState
  readonly createdAt: number
}

/** Request to copy one declared source into immutable snapshot storage. */
export interface CaptureMiningSnapshotRequest {
  readonly source: MiningSource
  readonly signal?: AbortSignal
}

/** Opaque identifier of a review report awaiting or carrying signoff. */
export type MiningReportId = Branded<'MiningReportId'>

/** Opaque identifier of an independent machine review. */
export type MiningMachineReviewId = Branded<'MiningMachineReviewId'>

/** Opaque identifier of one durable machine-review batch. */
export type MiningReviewBatchId = MiningMachineReviewId

/** Authenticated human identity recorded on final signoff. */
export type MiningHumanReviewerId = Branded<'MiningHumanReviewerId'>

/** Opaque identifier of one reportable security finding. */
export type MiningFindingId = Branded<'MiningFindingId'>

/** Opaque identity of one machine analysis or review run. */
export type MiningMachineRunId = Branded<'MiningMachineRunId'>

/** Opaque identity of one registered source analyzer. */
export type MiningAnalyzerId = Branded<'MiningAnalyzerId'>

/** Opaque identity of one durable analyzer execution. */
export type MiningAnalyzerRunId = Branded<'MiningAnalyzerRunId'>

/** Opaque identity of one registered dynamic validator. */
export type MiningDynamicValidatorId = Branded<'MiningDynamicValidatorId'>

/** Opaque identity of one registered machine-review worker. */
export type MiningReviewWorkerId = Branded<'MiningReviewWorkerId'>

/** Source languages a mining analyzer can inspect. */
export type MiningAnalyzerLanguage = 'c' | 'cpp'

/** Source selected for a fixed-revision full review. */
export type MiningSource =
  | { readonly kind: 'local-directory'; readonly path: string }
  | { readonly kind: 'git'; readonly url: string; readonly revision: string }

/** Phase in which a mining project stopped with a classified failure. */
export type MiningFailurePhase = 'source' | 'review' | 'validation' | 'report'

/** States that represent work which a stopped Host may have interrupted. */
export type MiningActiveProjectState =
  | { readonly kind: 'acquiring'; readonly startedAt: number }
  | { readonly kind: 'reviewing'; readonly snapshotId: MiningSnapshotId; readonly startedAt: number }
  | { readonly kind: 'validating'; readonly snapshotId: MiningSnapshotId; readonly startedAt: number }

/** Durable lifecycle state of one mining project. */
export type MiningProjectState =
  | { readonly kind: 'draft' }
  | MiningActiveProjectState
  | { readonly kind: 'awaiting-machine-review'; readonly reportId: MiningReportId; readonly enteredAt: number }
  | {
    readonly kind: 'awaiting-signoff'
    readonly reportId: MiningReportId
    readonly machineReviewId: MiningMachineReviewId
    readonly enteredAt: number
  }
  | {
    readonly kind: 'completed'
    readonly reportId: MiningReportId
    readonly machineReviewId: MiningMachineReviewId
    readonly signedBy: MiningHumanReviewerId
    readonly completedAt: number
  }
  | { readonly kind: 'failed'; readonly phase: MiningFailurePhase; readonly code: string; readonly failedAt: number }
  | { readonly kind: 'cancelled'; readonly cancelledAt: number }
  | { readonly kind: 'interrupted'; readonly previous: MiningActiveProjectState; readonly interruptedAt: number }

/** Review families fixed for the first mining-v2 release. */
export type MiningCheck =
  | 'c-cpp-use-after-free'
  | 'c-cpp-out-of-bounds'
  | 'python-command-injection'

/** The major-impact review families applied to every first-release project. */
export const MINING_CHECKS: readonly MiningCheck[] = [
  'c-cpp-use-after-free',
  'c-cpp-out-of-bounds',
  'python-command-injection',
]

/** Major-impact finding kinds admitted to the mining-v2 report path. */
export type MiningFindingKind =
  | 'use-after-free'
  | 'out-of-bounds'
  | 'command-injection'
  | 'remote-denial-of-service'

/** One source location used by a static proof or finding summary. */
export interface MiningSourceLocation {
  readonly path: string
  readonly line: number
  readonly column?: number
  readonly symbol?: string
}

/** One ordered data-, control-, or lifetime-flow step in a static proof. */
export interface MiningProofStep {
  readonly location: MiningSourceLocation
  readonly fact: string
}

/** Reproducible execution evidence that observed the claimed security impact. */
export interface MiningDynamicEvidence {
  readonly kind: 'dynamic-confirmation'
  readonly producerRunId: MiningMachineRunId
  readonly environment: string
  readonly reproduction: readonly string[]
  readonly observedImpact: string
  readonly artifactRefs: readonly string[]
}

/** Complete source-level argument from reachable entry to security impact. */
export interface MiningStaticEvidence {
  readonly kind: 'complete-static-proof'
  readonly producerRunId: MiningMachineRunId
  readonly entryPoint: MiningSourceLocation
  readonly dangerousOperation: MiningSourceLocation
  readonly trace: readonly MiningProofStep[]
  readonly requiredPreconditions: readonly string[]
  readonly eliminatedAlternatives: readonly string[]
}

/** Evidence sufficient for a candidate to enter independent review. */
export type MiningFindingEvidence = MiningDynamicEvidence | MiningStaticEvidence

/** Security hypothesis supplied to one registered dynamic validator. */
export interface MiningDynamicValidationSubject {
  readonly findingKind: MiningFindingKind
  readonly hypothesis: string
  readonly locations: readonly MiningSourceLocation[]
}

/** One direct command executed in a verified disposable source copy. */
export interface MiningDynamicValidationCommand {
  /** Executable name or absolute path resolved in the subprocess execution world. */
  readonly command: string
  /** Arguments passed directly after the executable without shell interpretation. */
  readonly arguments: readonly string[]
  /** Deadline for this command in milliseconds. */
  readonly timeoutMs: number
  /** Complete standard input; omission connects the command to a null input stream. */
  readonly input?: string
}

/** Complete bounded process facts returned to a dynamic validator. */
export interface MiningDynamicValidationCommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: string
  readonly stderr: string
}

/** Core-owned resources available to one dynamic validator invocation. */
export interface MiningDynamicValidatorContext {
  readonly runId: MiningMachineRunId
  readonly snapshotId: MiningSnapshotId
  readonly files: readonly MiningSnapshotFile[]
  readonly directory: string
  readonly subject: MiningDynamicValidationSubject
  readonly signal: AbortSignal
  /**
   * Execute one direct bounded command in the verified disposable source copy.
   * @param command - Executable, arguments, deadline and optional complete standard input.
   * @returns independent exit, signal, timeout and retained stream facts.
   */
  execute(command: MiningDynamicValidationCommand): Promise<MiningDynamicValidationCommandResult>
}

/** Dynamic validator result before the runtime stamps the evidence producer identity. */
export type MiningDynamicValidatorOutput =
  | {
    readonly kind: 'confirmed'
    readonly environment: string
    readonly reproduction: readonly [string, ...string[]]
    readonly observedImpact: string
    readonly artifactRefs: readonly [string, ...string[]]
  }
  | {
    readonly kind: 'not-confirmed'
    readonly environment: string
    readonly reproduction: readonly string[]
    readonly reason: string
    readonly artifactRefs: readonly string[]
  }

/** Reversible implementation registered for one dynamic validation identity. */
export interface MiningDynamicValidatorAdapter {
  readonly id: MiningDynamicValidatorId
  readonly title: string
  readonly findingKinds: readonly MiningFindingKind[]
  /**
   * Test one hypothesis in the core-owned verified disposable copy.
   * The implementation must stop its work when `context.signal` aborts and settle before returning.
   * @param context - Snapshot copy, hypothesis, cancellation and bounded process runtime.
   * @returns confirmed evidence fields or an explicit non-confirmation.
   */
  validate(context: MiningDynamicValidatorContext): Promise<MiningDynamicValidatorOutput>
}

/** Public catalog entry for a registered dynamic validator. */
export interface MiningDynamicValidatorDescriptor {
  readonly id: MiningDynamicValidatorId
  readonly title: string
  readonly findingKinds: readonly MiningFindingKind[]
}

/** Input for one idempotent durable dynamic-validation run. */
export interface RunMiningDynamicValidationRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly validatorId: MiningDynamicValidatorId
  readonly subject: MiningDynamicValidationSubject
  /** Earlier terminal run whose hypothesis is being attempted again. */
  readonly retryOf?: MiningMachineRunId
  readonly signal?: AbortSignal
}

/** Dynamic validation outcome returned after the verified source copy has been removed. */
export type MiningDynamicValidationResult =
  | {
    readonly kind: 'confirmed'
    readonly runId: MiningMachineRunId
    readonly validatorId: MiningDynamicValidatorId
    readonly snapshotId: MiningSnapshotId
    readonly evidence: MiningDynamicEvidence
  }
  | {
    readonly kind: 'not-confirmed'
    readonly runId: MiningMachineRunId
    readonly validatorId: MiningDynamicValidatorId
    readonly snapshotId: MiningSnapshotId
    readonly environment: string
    readonly reproduction: readonly string[]
    readonly reason: string
    readonly artifactRefs: readonly string[]
  }

/** Durable state of one dynamic-validation attempt. */
export type MiningDynamicValidationRunState =
  | { readonly kind: 'running'; readonly startedAt: number }
  | {
    readonly kind: 'completed'
    readonly startedAt: number
    readonly completedAt: number
    readonly result: MiningDynamicValidationResult
  }
  | {
    readonly kind: 'failed'
    readonly startedAt: number
    readonly failedAt: number
    readonly code: MiningErrorCode
    readonly message: string
    readonly outcome: 'not-committed' | 'partial' | 'unknown'
  }
  | { readonly kind: 'cancelled'; readonly startedAt: number; readonly cancelledAt: number }
  | { readonly kind: 'interrupted'; readonly startedAt: number; readonly interruptedAt: number }

/** Durable dynamic-validation attempt bound to one project and immutable snapshot. */
export interface MiningDynamicValidationRun {
  readonly id: MiningMachineRunId
  readonly projectId: MiningProjectId
  readonly snapshotId: MiningSnapshotId
  readonly validatorId: MiningDynamicValidatorId
  readonly subject: MiningDynamicValidationSubject
  readonly retryOf?: MiningMachineRunId
  readonly state: MiningDynamicValidationRunState
}

/** Machine and human decisions retained with a finding. */
export type MiningFindingDisposition =
  | { readonly kind: 'awaiting-machine-review' }
  | {
    readonly kind: 'awaiting-human-signoff'
    readonly machineReview: { readonly reviewerRunId: MiningMachineRunId; readonly rationale: string; readonly reviewedAt: number }
  }
  | {
    readonly kind: 'confirmed'
    readonly machineReview: { readonly reviewerRunId: MiningMachineRunId; readonly rationale: string; readonly reviewedAt: number }
    readonly humanSignoff: { readonly reviewerId: MiningHumanReviewerId; readonly rationale: string; readonly signedAt: number }
  }
  | {
    readonly kind: 'rejected'
    readonly stage: 'machine-review' | 'human-signoff'
    readonly rationale: string
    readonly decidedAt: number
  }

/** Major security finding with evidence and independent review state. */
export interface MiningFinding {
  readonly id: MiningFindingId
  readonly projectId: MiningProjectId
  readonly kind: MiningFindingKind
  readonly severity: 'high' | 'critical'
  readonly title: string
  readonly summary: string
  readonly locations: readonly MiningSourceLocation[]
  readonly evidence: MiningFindingEvidence
  readonly disposition: MiningFindingDisposition
  readonly createdAt: number
  readonly updatedAt: number
}

/** Input that submits one evidence-complete major finding for review. */
export interface ProposeMiningFindingRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly kind: MiningFindingKind
  readonly severity: 'high' | 'critical'
  readonly title: string
  readonly summary: string
  readonly locations: readonly MiningSourceLocation[]
  readonly evidence: MiningFindingEvidence
}

/** Machine-review decision returned by one registered review worker. */
export interface MiningReviewWorkerDecision {
  readonly decision: 'accept' | 'reject'
  readonly rationale: string
}

/** Immutable project, snapshot and finding supplied to one machine-review worker. */
export interface MiningReviewWorkerContext {
  readonly reviewerRunId: MiningMachineRunId
  readonly project: MiningProject
  readonly snapshot: MiningReviewSnapshot
  /** Manifest-checked access to exact files in the immutable snapshot. */
  readonly snapshotReader: MiningExtensionSnapshotReader
  readonly finding: MiningFinding
  readonly signal: AbortSignal
}

/** Reversible implementation registered for one machine-review worker identity. */
export interface MiningReviewWorkerAdapter {
  readonly id: MiningReviewWorkerId
  readonly title: string
  /**
   * Review one evidence-complete finding independently of its producer.
   * The implementation must stop its work when `context.signal` aborts and settle before returning.
   * @param context - Fixed project, snapshot, finding, reviewer identity and cancellation.
   * @returns the worker's accept or reject decision and rationale.
   */
  review(context: MiningReviewWorkerContext): Promise<MiningReviewWorkerDecision>
}

/** Public catalog entry for one registered machine-review worker. */
export interface MiningReviewWorkerDescriptor {
  readonly id: MiningReviewWorkerId
  readonly title: string
}

/** Request to review pending findings with bounded service-wide concurrency. */
export interface ReviewMiningFindingsRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly workerId: MiningReviewWorkerId
  /** Exact ordered targets; omission selects every finding awaiting machine review when execution starts. */
  readonly findingIds?: readonly MiningFindingId[]
  readonly signal?: AbortSignal
}

/** Whether cancellation happened before or after one review worker started. */
export type MiningReviewCancellation =
  | { readonly kind: 'not-started' }
  | { readonly kind: 'started'; readonly reviewerRunId: MiningMachineRunId }

/** Settled result of one finding in a bounded concurrent review batch. */
export type MiningReviewTaskResult =
  | {
    readonly kind: 'reviewed'
    readonly findingId: MiningFindingId
    readonly reviewerRunId: MiningMachineRunId
    readonly finding: MiningFinding
  }
  | {
    readonly kind: 'failed'
    readonly findingId: MiningFindingId
    readonly reviewerRunId: MiningMachineRunId
    readonly code: MiningErrorCode
    readonly message: string
  }
  | {
    readonly kind: 'cancelled'
    readonly findingId: MiningFindingId
    readonly execution: MiningReviewCancellation
  }

/** Durable state of one machine-review worker attempt. */
export type MiningReviewRunState =
  | { readonly kind: 'running'; readonly startedAt: number }
  | {
    readonly kind: 'completed'
    readonly startedAt: number
    readonly completedAt: number
    readonly decision: 'accept' | 'reject'
    readonly rationale: string
    readonly appliedAt?: number
  }
  | {
    readonly kind: 'failed'
    readonly startedAt: number
    readonly failedAt: number
    readonly code: MiningErrorCode
    readonly message: string
  }
  | { readonly kind: 'cancelled'; readonly startedAt: number; readonly cancelledAt: number }
  | { readonly kind: 'interrupted'; readonly startedAt: number; readonly interruptedAt: number }

/** Durable review-worker attempt for one finding in one batch. */
export interface MiningReviewRun {
  readonly id: MiningMachineRunId
  readonly batchId: MiningReviewBatchId
  readonly projectId: MiningProjectId
  readonly findingId: MiningFindingId
  readonly workerId: MiningReviewWorkerId
  readonly state: MiningReviewRunState
}

/** Durable state of one bounded machine-review batch. */
export type MiningReviewBatchState =
  | { readonly kind: 'running'; readonly startedAt: number }
  | {
    readonly kind: 'completed'
    readonly startedAt: number
    readonly completedAt: number
    readonly results: readonly MiningReviewTaskResult[]
  }
  | {
    readonly kind: 'cancelled'
    readonly startedAt: number
    readonly cancelledAt: number
    readonly results: readonly MiningReviewTaskResult[]
  }
  | { readonly kind: 'interrupted'; readonly startedAt: number; readonly interruptedAt: number }

/** Durable machine-review batch and its fixed input order. */
export interface MiningReviewBatch {
  readonly id: MiningReviewBatchId
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly workerId: MiningReviewWorkerId
  readonly findingIds: readonly MiningFindingId[]
  readonly state: MiningReviewBatchState
}

/** Authenticated human decision for one machine-accepted finding. */
export interface SignoffMiningFindingRequest {
  readonly operationId: MiningOperationId
  readonly findingId: MiningFindingId
  readonly reviewerId: MiningHumanReviewerId
  readonly decision: 'accept' | 'reject'
  readonly rationale: string
}

/** Human-review report containing only findings that passed both reviews. */
export interface MiningReport {
  readonly id: MiningReportId
  readonly project: MiningProject
  readonly snapshot?: MiningSnapshot
  readonly findings: readonly MiningConfirmedFinding[]
  readonly includedFindingIds: readonly MiningFindingId[]
  readonly omittedFindingIds: readonly MiningFindingId[]
  readonly omittedFindings: number
  readonly contentDigest: string
  readonly generatedAt: number
  readonly basis: MiningReportBasis
}

/** Durable inputs that produced one report projection. */
export interface MiningReportBasis {
  readonly projectRevision: number
  readonly findingVersions: readonly {
    readonly findingId: MiningFindingId
    readonly updatedAt: number
  }[]
  readonly machineReviewId?: MiningReviewBatchId
  readonly signedBy?: MiningHumanReviewerId
}

/** Finding accepted by both the independent machine reviewer and authenticated human reviewer. */
export type MiningConfirmedFinding = Omit<MiningFinding, 'disposition'> & {
  readonly disposition: Extract<MiningFindingDisposition, { kind: 'confirmed' }>
}

/** Evidence-complete Python command-injection candidate produced without executing project code. */
export interface MiningPythonCommandInjectionCandidate {
  readonly kind: 'command-injection'
  readonly severity: 'critical'
  readonly title: string
  readonly summary: string
  readonly locations: readonly MiningSourceLocation[]
  readonly evidence: MiningStaticEvidence
}

/** Python inspection output plus files the AST parser could not examine. */
export interface MiningPythonCommandInjectionInspection {
  readonly candidates: readonly MiningPythonCommandInjectionCandidate[]
  readonly skippedFiles: readonly { readonly path: string; readonly reason: string }[]
  readonly snapshotCoverageGaps: readonly MiningCoverageGap[]
}

/** Request to inspect one captured snapshot for statically complete Python command injection. */
export interface InspectPythonCommandInjectionRequest {
  readonly snapshotId: MiningSnapshotId
  readonly producerRunId: MiningMachineRunId
  readonly signal?: AbortSignal
}

/** One command executed by the shared analyzer runtime without a shell. */
export interface MiningAnalyzerCommand {
  /** Executable name or absolute path resolved in the subprocess execution world. */
  readonly command: string
  /** Arguments passed directly after the executable. */
  readonly arguments: readonly string[]
  /** Deadline for this command in milliseconds. */
  readonly timeoutMs: number
}

/** Complete bounded process result returned to an analyzer adapter. */
export interface MiningAnalyzerCommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Memory-safety lead before the runtime stamps the responsible analyzer. */
export interface MiningAnalyzerLead {
  readonly kind: 'use-after-free' | 'out-of-bounds'
  readonly severity: 'high'
  readonly checkerId: string
  readonly message: string
  readonly locations: readonly MiningSourceLocation[]
  readonly validationRequired: 'dynamic-confirmation-or-complete-static-proof'
}

/** Coverage diagnostic before the runtime stamps the responsible analyzer. */
export interface MiningAnalyzerCoverageDiagnostic {
  readonly checkerId: string
  readonly message: string
  readonly location?: MiningSourceLocation
}

/** Adapter result collected from one verified snapshot copy. */
export interface MiningAnalyzerOutput {
  readonly analyzerVersion: string
  readonly leads: readonly MiningAnalyzerLead[]
  readonly coverageDiagnostics: readonly MiningAnalyzerCoverageDiagnostic[]
}

/** Core-owned resources available to one analyzer adapter invocation. */
export interface MiningAnalyzerContext {
  readonly snapshotId: MiningSnapshotId
  readonly files: readonly MiningSnapshotFile[]
  readonly directory: string
  readonly signal: AbortSignal
  /**
   * Execute one bounded command in the verified source copy.
   * @param command - Executable, direct arguments and deadline.
   * @returns complete retained output and a normal integer exit code.
   */
  execute(command: MiningAnalyzerCommand): Promise<MiningAnalyzerCommandResult>
}

/** Reversible implementation registered for one analyzer identity. */
export interface MiningAnalyzerAdapter {
  readonly id: MiningAnalyzerId
  readonly title: string
  readonly languages: readonly MiningAnalyzerLanguage[]
  /**
   * Inspect one verified disposable copy and return validation-only observations.
   * @param context - Core-owned source copy, cancellation and process runtime.
   * @returns tool version, major leads and explicit coverage diagnostics.
   */
  inspect(context: MiningAnalyzerContext): Promise<MiningAnalyzerOutput>
}

/** Public catalog entry for a registered analyzer. */
export interface MiningAnalyzerDescriptor {
  readonly id: MiningAnalyzerId
  readonly title: string
  readonly languages: readonly MiningAnalyzerLanguage[]
}

/** C/C++ memory-safety warning retained as a validation lead, never as report evidence. */
export interface MiningCcppMemorySafetyLead {
  readonly kind: 'use-after-free' | 'out-of-bounds'
  readonly severity: 'high'
  readonly checker: MiningAnalyzerId
  readonly checkerId: string
  readonly message: string
  readonly locations: readonly MiningSourceLocation[]
  readonly validationRequired: 'dynamic-confirmation-or-complete-static-proof'
}

/** Cppcheck diagnostic that prevents a claim of complete C/C++ source coverage. */
export interface MiningCcppCoverageDiagnostic {
  readonly checker: MiningAnalyzerId
  readonly checkerId: string
  readonly message: string
  readonly location?: MiningSourceLocation
}

/** C/C++ inspection output separated into major leads and analyzer coverage diagnostics. */
export interface MiningCcppMemorySafetyInspection {
  readonly analyzer: MiningAnalyzerId
  readonly analyzerVersion: string
  readonly configurationDigest: string
  readonly leads: readonly MiningCcppMemorySafetyLead[]
  readonly coverageDiagnostics: readonly MiningCcppCoverageDiagnostic[]
  readonly snapshotCoverageGaps: readonly MiningCoverageGap[]
}

/** Request to inspect a captured snapshot for C/C++ memory-safety leads. */
export interface InspectCcppMemorySafetyRequest {
  readonly snapshotId: MiningSnapshotId
  readonly signal?: AbortSignal
}

/** Input for one idempotent durable analyzer execution. */
export interface RunMiningAnalyzerRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly snapshotId: MiningSnapshotId
  readonly analyzerId: MiningAnalyzerId
  /** Earlier terminal run whose analyzer input is being attempted again. */
  readonly retryOf?: MiningAnalyzerRunId
  readonly signal?: AbortSignal
}

/** Durable terminal or active state of one analyzer execution. */
export type MiningAnalyzerRunState =
  | { readonly kind: 'running'; readonly startedAt: number }
  | {
    readonly kind: 'completed'
    readonly startedAt: number
    readonly completedAt: number
    readonly inspection: MiningCcppMemorySafetyInspection
  }
  | {
    readonly kind: 'failed'
    readonly startedAt: number
    readonly failedAt: number
    readonly code: string
    readonly message: string
  }
  | { readonly kind: 'cancelled'; readonly startedAt: number; readonly cancelledAt: number }
  | { readonly kind: 'interrupted'; readonly startedAt: number; readonly interruptedAt: number }

/** Durable analyzer execution bound to one immutable source snapshot. */
export interface MiningAnalyzerRun {
  readonly id: MiningAnalyzerRunId
  /** Absent only on released version-one rows. */
  readonly projectId?: MiningProjectId
  readonly analyzerId: MiningAnalyzerId
  readonly snapshotId: MiningSnapshotId
  readonly retryOf?: MiningAnalyzerRunId
  readonly state: MiningAnalyzerRunState
}

/** Current durable view of one source security review project. */
export interface MiningProject {
  readonly id: MiningProjectId
  readonly title: string
  readonly source: MiningSource
  readonly mode: 'full'
  readonly checks: readonly MiningCheck[]
  /** Absent only on released version-one rows. */
  readonly lifecycleVersion?: 2 | 3
  /** Locked extension order; absent only on released version-one and version-two rows. */
  readonly extensionPlan?: MiningExtensionPlan
  readonly snapshotId?: MiningSnapshotId
  readonly revision: number
  readonly state: MiningProjectState
  readonly createdAt: number
  readonly updatedAt: number
}

/** Input for creating one draft project. */
export interface CreateMiningProjectRequest {
  readonly operationId: MiningOperationId
  readonly title: string
  readonly source: MiningSource
  /** Explicit activations resolved and locked before the project row is created. */
  readonly extensions?: readonly MiningExtensionActivation[]
}

/** Common revision and retry identity for one project lifecycle intent. */
export interface MiningProjectIntentRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly expectedRevision: number
}

/** Intent to capture and bind the project's declared source. */
export type StartMiningAcquisitionRequest = MiningProjectIntentRequest

/** Intent to bind one already captured immutable snapshot. */
export interface CompleteMiningAcquisitionRequest extends MiningProjectIntentRequest {
  readonly snapshotId: MiningSnapshotId
}

/** Intent to finish source analysis and begin finding validation. */
export type CompleteMiningAnalysisRequest = MiningProjectIntentRequest

/** Intent to lock validation inputs and create the project's durable report. */
export type CompleteMiningValidationRequest = MiningProjectIntentRequest

/** Intent to advance after one durable machine-review batch settles successfully. */
export interface CompleteMiningMachineReviewRequest extends MiningProjectIntentRequest {
  readonly reviewBatchId: MiningReviewBatchId
}

/** Intent to finalize a report under one authenticated human identity. */
export interface CompleteMiningSignoffRequest extends MiningProjectIntentRequest {
  readonly reviewerId: MiningHumanReviewerId
}

/** Intent to stop one nonterminal project with a classified failure. */
export interface FailMiningProjectRequest extends MiningProjectIntentRequest {
  readonly phase: MiningFailurePhase
  readonly code: MiningErrorCode
}

/** Intent to cancel one nonterminal project. */
export type CancelMiningProjectRequest = MiningProjectIntentRequest

/** Intent to resume the exact active state retained by restart recovery. */
export type ResumeMiningProjectRequest = MiningProjectIntentRequest
