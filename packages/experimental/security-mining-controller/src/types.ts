/** Browser-safe request, result, and Session-binding types for mining v2. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import type {
  MiningAnalyzerId,
  MiningAnalyzerDescriptor,
  MiningAnalyzerRun,
  MiningAnalyzerRunId,
  MiningDynamicValidationRun,
  MiningDynamicValidationSubject,
  MiningDynamicValidatorDescriptor,
  MiningDynamicValidatorId,
  MiningExtensionActivation,
  MiningExtensionDescriptor,
  MiningExtensionId,
  MiningExtensionPlan,
  MiningExtensionSlot,
  MiningFinding,
  MiningFindingEvidence,
  MiningFindingId,
  MiningFindingKind,
  MiningMachineRunId,
  MiningProject,
  MiningProjectId,
  MiningReport,
  MiningReviewBatch,
  MiningReviewBatchId,
  MiningReviewWorkerDescriptor,
  MiningReviewWorkerId,
  MiningSnapshot,
  MiningSource,
  MiningSourceLocation,
  MiningStageRun,
  MiningStageRunId,
} from '@deepseek-ai/dsh-security-mining/types'

/** Caller-owned idempotency key for one mining control operation. */
export type MiningSessionOperationId = Branded<'MiningSessionOperationId'>

/** Opaque identity of a historical Workbench mining task used only for successor traceability. */
export type LegacyMiningProjectId = Branded<'LegacyMiningProjectId'>

/** Narrow source identity retained when an operator creates a v2 successor. */
export interface LegacyMiningOrigin {
  readonly kind: 'legacy-workbench-mining'
  readonly projectId: LegacyMiningProjectId
}

/** Durable ownership link between one dedicated Session and one mining-v2 project. */
export interface MiningSessionBinding {
  readonly operationId: MiningSessionOperationId
  readonly sessionId: SessionId
  readonly projectId: MiningProjectId
  readonly title: string
  readonly objective: string
  readonly source: MiningSource
  readonly origin?: LegacyMiningOrigin
  readonly extensionPlan: MiningExtensionPlan
  readonly boundAt: number
}

/** Input for idempotently creating one project with its dedicated Session. */
export interface CreateMiningSessionRequest {
  readonly operationId: MiningSessionOperationId
  readonly title: string
  readonly objective: string
  readonly source: MiningSource
  readonly origin?: LegacyMiningOrigin
  readonly extensions?: readonly MiningExtensionActivation[]
  /** Workspace that owns the dedicated Session; mutually exclusive with {@link cwd}. */
  readonly workspaceId?: WorkspaceId
  /** Directory owned by an unaccounted dedicated Session; the Host process directory when both locations are omitted. */
  readonly cwd?: string
}

/** Receipt returned after project and Session binding reconciliation completes. */
export interface CreateMiningSessionValue {
  readonly binding: MiningSessionBinding
  readonly project: MiningProject
}

/** Explicit operator request to attach an early v2 project that predates dedicated Sessions. */
export interface AdoptMiningSessionRequest {
  readonly operationId: MiningSessionOperationId
  readonly projectId: MiningProjectId
  readonly objective: string
  /** Directory owned by the new dedicated Session; the Host process directory when omitted. */
  readonly cwd?: string
}

/** Receipt returned after an early v2 project receives its dedicated Session. */
export interface AdoptMiningSessionValue {
  readonly binding: MiningSessionBinding
  readonly project: MiningProject
}

/** Source and extension selection checked before creation. */
export interface MiningPreflightRequest {
  readonly source: MiningSource
  readonly extensions?: readonly MiningExtensionActivation[]
}

/** Catalog and normalized selection available to a create form. */
export interface MiningPreflightValue {
  readonly source: MiningSource
  readonly extensions: readonly MiningExtensionDescriptor[]
  readonly analyzers: readonly MiningAnalyzerDescriptor[]
  readonly dynamicValidators: readonly MiningDynamicValidatorDescriptor[]
  readonly reviewWorkers: readonly MiningReviewWorkerDescriptor[]
}

/** Session-selected project request. */
export interface MiningSessionRequest {
  readonly sessionId: SessionId
}

/** Project-selected request for cold Remote reads. */
export interface MiningProjectRequest {
  readonly projectId: MiningProjectId
}

/** Complete bounded control-plane view of one project. */
export interface MiningProjectView {
  readonly binding: MiningSessionBinding
  readonly project: MiningProject
  readonly findings: readonly MiningFinding[]
  readonly analyzerRuns: readonly MiningAnalyzerRun[]
  readonly dynamicValidationRuns: readonly MiningDynamicValidationRun[]
  readonly stageRuns: readonly MiningStageRun[]
  readonly reviewBatches: readonly MiningReviewBatch[]
  readonly report: MiningReport | null
}

/** Empty list request reserved for future filters. */
export interface MiningListRequest {}

/** Durable projects visible to the current Remote caller. */
export interface MiningListValue {
  readonly items: readonly MiningProjectView[]
}

/** Opening list snapshot or complete replacement after any visible project mutation. */
export type MiningListFollowFrame =
  | { readonly type: 'snapshot'; readonly value: MiningListValue }
  | { readonly type: 'update'; readonly value: MiningListValue }

/** Early v2 projects that remain cold-readable until an operator adopts them. */
export interface MiningUnboundListValue {
  readonly items: readonly MiningProject[]
}

/** One live follow generation frame. */
export type MiningFollowFrame =
  | { readonly type: 'snapshot'; readonly value: MiningProjectView }
  | { readonly type: 'update'; readonly value: MiningProjectView }

/** Capture and bind the project source snapshot. */
export interface MiningAcquireAction {
  readonly kind: 'acquire'
}

/** Run one registered static analyzer against the bound snapshot. */
export interface MiningAnalyzerAction {
  readonly kind: 'run-analyzer'
  readonly analyzerId: MiningAnalyzerId
  readonly retryOf?: MiningAnalyzerRunId
}

/** Run one exact extension from the project's locked plan. */
export interface MiningExtensionAction {
  readonly kind: 'run-extension'
  readonly extensionId: MiningExtensionId
  readonly slot: MiningExtensionSlot
  readonly input: JsonValue
  readonly retryOf?: MiningStageRunId
}

/** Run one registered dynamic validator against a finding hypothesis. */
export interface MiningDynamicValidationAction {
  readonly kind: 'run-dynamic-validation'
  readonly validatorId: MiningDynamicValidatorId
  readonly subject: MiningDynamicValidationSubject
  readonly retryOf?: MiningMachineRunId
}

/** Submit one evidence-complete candidate to the fixed review path. */
export interface MiningProposeFindingAction {
  readonly kind: 'propose-finding'
  readonly findingKind: MiningFindingKind
  readonly severity: 'high' | 'critical'
  readonly title: string
  readonly summary: string
  readonly locations: readonly MiningSourceLocation[]
  readonly evidence: MiningFindingEvidence
}

/** Advance from source analysis to finding validation. */
export interface MiningCompleteAnalysisAction {
  readonly kind: 'complete-analysis'
  readonly expectedRevision: number
}

/** Lock validation results and create the durable report generation. */
export interface MiningCompleteValidationAction {
  readonly kind: 'complete-validation'
  readonly expectedRevision: number
}

/** Run one registered independent reviewer over selected pending findings. */
export interface MiningReviewAction {
  readonly kind: 'review-findings'
  readonly workerId: MiningReviewWorkerId
  readonly findingIds?: readonly MiningFindingId[]
}

/** Advance after a settled machine-review batch. */
export interface MiningCompleteMachineReviewAction {
  readonly kind: 'complete-machine-review'
  readonly expectedRevision: number
  readonly reviewBatchId: MiningReviewBatchId
}

/** Every model-safe mutation; final human signoff is intentionally absent. */
export type MiningRunAction =
  | MiningAcquireAction
  | MiningAnalyzerAction
  | MiningExtensionAction
  | MiningDynamicValidationAction
  | MiningProposeFindingAction
  | MiningCompleteAnalysisAction
  | MiningCompleteValidationAction
  | MiningReviewAction
  | MiningCompleteMachineReviewAction

/** Session-scoped mutation request. */
export interface MiningRunRequest {
  readonly sessionId: SessionId
  readonly operationId: MiningSessionOperationId
  readonly action: MiningRunAction
}

/** Durable result of one admitted model-safe mutation. */
export type MiningRunValue =
  | { readonly kind: 'project'; readonly project: MiningProject }
  | { readonly kind: 'snapshot'; readonly project: MiningProject; readonly snapshot: MiningSnapshot }
  | { readonly kind: 'analyzer-run'; readonly run: MiningAnalyzerRun }
  | { readonly kind: 'extension-run'; readonly run: MiningStageRun }
  | { readonly kind: 'dynamic-validation-run'; readonly run: MiningDynamicValidationRun }
  | { readonly kind: 'finding'; readonly finding: MiningFinding }
  | { readonly kind: 'review-batch'; readonly batch: MiningReviewBatch }

/** Revision-guarded cancellation of one project selected through its Session. */
export interface CancelMiningSessionRequest extends MiningSessionRequest {
  readonly operationId: MiningSessionOperationId
  readonly expectedRevision: number
}

/** Revision-guarded recovery of one interrupted project. */
export interface ResumeMiningSessionRequest extends MiningSessionRequest {
  readonly operationId: MiningSessionOperationId
  readonly expectedRevision: number
}

/** One authenticated human decision on a machine-accepted finding. */
export interface MiningHumanDecision {
  readonly findingId: MiningFindingId
  readonly decision: 'accept' | 'reject'
  readonly rationale: string
}

/** Human-only finalization request admitted through Remote authentication. */
export interface SignoffMiningSessionRequest extends MiningSessionRequest {
  readonly operationId: MiningSessionOperationId
  readonly expectedRevision: number
  readonly decisions: readonly MiningHumanDecision[]
}

/** Finalization receipt with the updated project and findings. */
export interface SignoffMiningSessionValue {
  readonly project: MiningProject
  readonly findings: readonly MiningFinding[]
}
