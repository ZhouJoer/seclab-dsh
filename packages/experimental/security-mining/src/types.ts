/** Public project and request types for restart-safe source security review. */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Opaque identifier of one mining project. */
export type MiningProjectId = Branded<'MiningProjectId'>

/** Caller-owned idempotency key for one project mutation. */
export type MiningOperationId = Branded<'MiningOperationId'>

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

/** Request to copy one declared source into immutable snapshot storage. */
export interface CaptureMiningSnapshotRequest {
  readonly source: MiningSource
  readonly signal?: AbortSignal
}

/** Opaque identifier of a review report awaiting or carrying signoff. */
export type MiningReportId = Branded<'MiningReportId'>

/** Opaque identifier of an independent machine review. */
export type MiningMachineReviewId = Branded<'MiningMachineReviewId'>

/** Authenticated human identity recorded on final signoff. */
export type MiningHumanReviewerId = Branded<'MiningHumanReviewerId'>

/** Opaque identifier of one reportable security finding. */
export type MiningFindingId = Branded<'MiningFindingId'>

/** Opaque identity of one machine analysis or review run. */
export type MiningMachineRunId = Branded<'MiningMachineRunId'>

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

/** Independent machine-review decision for one evidence-complete finding. */
export interface ReviewMiningFindingRequest {
  readonly operationId: MiningOperationId
  readonly findingId: MiningFindingId
  readonly reviewerRunId: MiningMachineRunId
  readonly decision: 'accept' | 'reject'
  readonly rationale: string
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
  readonly project: MiningProject
  readonly snapshot?: MiningSnapshot
  readonly findings: readonly MiningConfirmedFinding[]
  readonly omittedFindings: number
}

/** Finding accepted by both the independent machine reviewer and authenticated human reviewer. */
export type MiningConfirmedFinding = MiningFinding & {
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

/** C/C++ memory-safety warning retained as a validation lead, never as report evidence. */
export interface MiningCcppMemorySafetyLead {
  readonly kind: 'use-after-free' | 'out-of-bounds'
  readonly severity: 'high'
  readonly checker: 'cppcheck'
  readonly checkerId: string
  readonly message: string
  readonly locations: readonly MiningSourceLocation[]
  readonly validationRequired: 'dynamic-confirmation-or-complete-static-proof'
}

/** Cppcheck diagnostic that prevents a claim of complete C/C++ source coverage. */
export interface MiningCcppCoverageDiagnostic {
  readonly checkerId: string
  readonly message: string
  readonly location?: MiningSourceLocation
}

/** C/C++ inspection output separated into major leads and analyzer coverage diagnostics. */
export interface MiningCcppMemorySafetyInspection {
  readonly leads: readonly MiningCcppMemorySafetyLead[]
  readonly coverageDiagnostics: readonly MiningCcppCoverageDiagnostic[]
  readonly snapshotCoverageGaps: readonly MiningCoverageGap[]
}

/** Request to inspect a captured snapshot for C/C++ memory-safety leads. */
export interface InspectCcppMemorySafetyRequest {
  readonly snapshotId: MiningSnapshotId
  readonly signal?: AbortSignal
}

/** Current durable view of one source security review project. */
export interface MiningProject {
  readonly id: MiningProjectId
  readonly title: string
  readonly source: MiningSource
  readonly mode: 'full'
  readonly checks: readonly MiningCheck[]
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
}

/** State-machine actions accepted by the project controller. */
export type MiningProjectTransition =
  | { readonly kind: 'start-acquisition' }
  | { readonly kind: 'source-ready'; readonly snapshotId: MiningSnapshotId }
  | { readonly kind: 'review-complete' }
  | { readonly kind: 'validation-complete'; readonly reportId: MiningReportId }
  | { readonly kind: 'machine-review-complete'; readonly reviewId: MiningMachineReviewId }
  | { readonly kind: 'signoff-complete'; readonly reviewerId: MiningHumanReviewerId }
  | { readonly kind: 'fail'; readonly phase: MiningFailurePhase; readonly code: string }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'resume' }

/** Revision-guarded state transition of one project. */
export interface TransitionMiningProjectRequest {
  readonly operationId: MiningOperationId
  readonly projectId: MiningProjectId
  readonly expectedRevision: number
  readonly transition: MiningProjectTransition
}
