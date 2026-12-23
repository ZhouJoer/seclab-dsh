/** Durable `security_mining_v2` project records and schemas. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { MINING_ERROR_CODES } from './error.ts'
import type {
  MiningActiveProjectState, MiningAnalyzerId, MiningAnalyzerRun, MiningAnalyzerRunId, MiningAnalyzerRunState,
  MiningCheck, MiningConfirmedFinding, MiningCcppMemorySafetyInspection, MiningDynamicEvidence, MiningFinding,
  MiningFindingDisposition, MiningFindingEvidence, MiningStaticEvidence,
  MiningDynamicValidationResult, MiningDynamicValidationRun, MiningDynamicValidationRunState,
  MiningDynamicValidatorId, MiningFindingId, MiningHumanReviewerId, MiningMachineReviewId, MiningMachineRunId,
  MiningExtensionId, MiningExtensionPlan, MiningExtensionSlot, MiningOperationId, MiningProject, MiningProjectId,
  MiningProjectState, MiningReport, MiningReportId,
  MiningReviewBatch, MiningReviewBatchId, MiningReviewBatchState, MiningReviewRun, MiningReviewRunState,
  MiningReviewTaskResult, MiningReviewWorkerId, MiningSnapshot, MiningSnapshotId, MiningSourceLocation,
  MiningStageCleanup, MiningStageRun, MiningStageRunId, MiningStageRunState,
} from './types.ts'

const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local-directory'), path: z.string() }).strict(),
  z.object({ kind: z.literal('git'), url: z.string(), revision: z.string() }).strict(),
])

const acquiringStateSchema = z.object({ kind: z.literal('acquiring'), startedAt: z.number() }).strict()
const reviewingStateSchema = z.object({
  kind: z.literal('reviewing'),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>),
  startedAt: z.number(),
}).strict()
const validatingStateSchema = z.object({
  kind: z.literal('validating'),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>),
  startedAt: z.number(),
}).strict()

const activeStateSchema: z.ZodType<MiningActiveProjectState> = z.discriminatedUnion('kind', [
  acquiringStateSchema,
  reviewingStateSchema,
  validatingStateSchema,
])

const stateSchema: z.ZodType<MiningProjectState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draft') }).strict(),
  acquiringStateSchema,
  reviewingStateSchema,
  validatingStateSchema,
  z.object({
    kind: z.literal('awaiting-machine-review'),
    reportId: z.string().transform(brandString<MiningReportId>),
    enteredAt: z.number(),
  }).strict(),
  z.object({
    kind: z.literal('awaiting-signoff'),
    reportId: z.string().transform(brandString<MiningReportId>),
    machineReviewId: z.string().transform(brandString<MiningMachineReviewId>),
    enteredAt: z.number(),
  }).strict(),
  z.object({
    kind: z.literal('completed'),
    reportId: z.string().transform(brandString<MiningReportId>),
    machineReviewId: z.string().transform(brandString<MiningMachineReviewId>),
    signedBy: z.string().transform(brandString<MiningHumanReviewerId>),
    completedAt: z.number(),
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    phase: z.enum(['source', 'review', 'validation', 'report']),
    code: z.string(),
    failedAt: z.number(),
  }).strict(),
  z.object({ kind: z.literal('cancelled'), cancelledAt: z.number() }).strict(),
  z.object({ kind: z.literal('interrupted'), previous: activeStateSchema, interruptedAt: z.number() }).strict(),
])

const checkSchema: z.ZodType<MiningCheck> = z.enum([
  'c-cpp-use-after-free',
  'c-cpp-out-of-bounds',
  'python-command-injection',
])

const extensionIdSchema = z.string().transform(brandString<MiningExtensionId>)
const extensionSlotSchema: z.ZodType<MiningExtensionSlot> = z.enum([
  'before-analysis',
  'analysis',
  'after-analysis',
  'before-validation',
  'validation',
  'after-validation',
  'before-review',
  'after-review',
  'after-report',
])
const contentDigestSchema = z.string().regex(/^[0-9a-f]{64}$/)
const extensionPlanEntrySchema = z.object({
  id: extensionIdSchema,
  version: z.string(),
  title: z.string(),
  slot: extensionSlotSchema,
  dependencies: z.array(z.object({ id: extensionIdSchema, version: z.string() }).strict()).readonly(),
  mode: z.enum(['blocking', 'advisory']),
  retry: z.enum(['same-operation', 'new-operation', 'never']),
  recovery: z.enum(['retry', 'manual']),
  authorities: z.array(z.enum(['snapshot:read', 'process:direct', 'artifact:write', 'evidence:write'])).readonly(),
  maxParallel: z.number().int().positive(),
  timeoutMs: z.number().int().positive(),
  configSchemaId: z.string(),
  inputSchemaId: z.string(),
  outputSchemaId: z.string(),
  order: z.number().int().nonnegative(),
  config: z.json(),
  configDigest: contentDigestSchema,
}).strict()
const extensionPlanSchema: z.ZodType<MiningExtensionPlan> = z.object({
  version: z.literal(1),
  entries: z.array(extensionPlanEntrySchema).readonly(),
  digest: contentDigestSchema,
}).strict()

/** Concrete project schema retained for the internal stored-record extension. */
const miningProjectObjectSchema = z.object({
  id: z.string().transform(brandString<MiningProjectId>),
  title: z.string(),
  source: sourceSchema,
  mode: z.literal('full'),
  checks: z.array(checkSchema).readonly(),
  lifecycleVersion: z.union([z.literal(2), z.literal(3)]).exactOptional(),
  extensionPlan: extensionPlanSchema.exactOptional(),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>).exactOptional(),
  revision: z.number().int().nonnegative(),
  state: stateSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
}).strict()

/** Schema for the public portion of a stored project. */
export const miningProjectSchema: z.ZodType<MiningProject> = miningProjectObjectSchema

/** Result retained for an idempotent project mutation. */
export interface MiningOperationReceipt {
  readonly fingerprint: string
  readonly result: MiningProject
}

/** Internal persisted project plus its caller operation receipts. */
export interface StoredMiningProject extends MiningProject {
  readonly operations: Readonly<Record<MiningOperationId, MiningOperationReceipt>>
}

const storedProjectSchema: z.ZodType<StoredMiningProject> = miningProjectObjectSchema.extend({
  operations: z.record(z.string().transform(brandString<MiningOperationId>), z.object({
    fingerprint: z.string(),
    result: miningProjectSchema,
  }).strict()).readonly(),
}).strict()

const sourceLocationSchema: z.ZodType<MiningSourceLocation> = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive().exactOptional(),
  symbol: z.string().exactOptional(),
}).strict()

const extensionOutputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('supplemental-artifact'),
    name: z.string(),
    mediaType: z.string(),
    reference: z.string(),
    contentDigest: contentDigestSchema,
  }).strict(),
  z.object({
    kind: z.literal('analysis-lead'),
    findingKind: z.enum(['use-after-free', 'out-of-bounds', 'command-injection', 'remote-denial-of-service']),
    severity: z.enum(['high', 'critical']),
    summary: z.string(),
    locations: z.array(sourceLocationSchema).readonly(),
  }).strict(),
  z.object({
    kind: z.literal('validation-result'),
    conclusion: z.enum(['confirmed', 'not-confirmed', 'inconclusive']),
    rationale: z.string(),
    artifactRefs: z.array(z.string()).readonly(),
  }).strict(),
  z.object({
    kind: z.literal('review-decision'),
    decision: z.enum(['accept', 'reject', 'abstain']),
    rationale: z.string(),
  }).strict(),
])

const stageCleanupSchema: z.ZodType<MiningStageCleanup> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not-required') }).strict(),
  z.object({ kind: z.literal('completed'), completedAt: z.number() }).strict(),
  z.object({ kind: z.literal('failed'), failedAt: z.number(), message: z.string() }).strict(),
])

const stageRunStateSchema: z.ZodType<MiningStageRunState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('running'), startedAt: z.number() }).strict(),
  z.object({
    kind: z.literal('completed'),
    startedAt: z.number(),
    completedAt: z.number(),
    output: extensionOutputSchema,
    outputDigest: contentDigestSchema,
    cleanup: stageCleanupSchema,
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    startedAt: z.number(),
    failedAt: z.number(),
    code: z.enum(MINING_ERROR_CODES),
    message: z.string(),
    cleanup: stageCleanupSchema,
  }).strict(),
  z.object({
    kind: z.literal('blocked'),
    startedAt: z.number(),
    blockedAt: z.number(),
    code: z.literal('MINING_EXTENSION_UNAVAILABLE'),
    message: z.string(),
    cleanup: z.object({ kind: z.literal('not-required') }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('cancelled'),
    startedAt: z.number(),
    cancelledAt: z.number(),
    cleanup: stageCleanupSchema,
  }).strict(),
  z.object({ kind: z.literal('interrupted'), startedAt: z.number(), interruptedAt: z.number() }).strict(),
])

const stageRunObjectSchema = z.object({
  id: z.string().transform(brandString<MiningStageRunId>),
  operationId: z.string().transform(brandString<MiningOperationId>),
  projectId: z.string().transform(brandString<MiningProjectId>),
  extensionId: extensionIdSchema,
  extensionVersion: z.string(),
  slot: extensionSlotSchema,
  inputDigest: contentDigestSchema,
  retryOf: z.string().transform(brandString<MiningStageRunId>).exactOptional(),
  state: stageRunStateSchema,
}).strict()

/** Internal persisted extension attempt plus its idempotency fingerprint. */
export interface StoredMiningStageRun extends MiningStageRun {
  readonly fingerprint: string
}

const storedStageRunSchema: z.ZodType<StoredMiningStageRun> = stageRunObjectSchema.extend({
  fingerprint: z.string(),
}).strict()

const proofStepSchema = z.object({
  location: sourceLocationSchema,
  fact: z.string(),
}).strict()

const dynamicEvidenceSchema: z.ZodType<MiningDynamicEvidence> = z.object({
  kind: z.literal('dynamic-confirmation'),
  producerRunId: z.string().transform(brandString<MiningMachineRunId>),
  environment: z.string(),
  reproduction: z.array(z.string()).readonly(),
  observedImpact: z.string(),
  artifactRefs: z.array(z.string()).readonly(),
}).strict()
const staticEvidenceSchema: z.ZodType<MiningStaticEvidence> = z.object({
  kind: z.literal('complete-static-proof'),
  producerRunId: z.string().transform(brandString<MiningMachineRunId>),
  entryPoint: sourceLocationSchema,
  dangerousOperation: sourceLocationSchema,
  trace: z.array(proofStepSchema).readonly(),
  requiredPreconditions: z.array(z.string()).readonly(),
  eliminatedAlternatives: z.array(z.string()).readonly(),
}).strict()
const evidenceSchema: z.ZodType<MiningFindingEvidence> = z.union([
  dynamicEvidenceSchema,
  staticEvidenceSchema,
])

const machineReviewSchema = z.object({
  reviewerRunId: z.string().transform(brandString<MiningMachineRunId>),
  rationale: z.string(),
  reviewedAt: z.number(),
}).strict()

const dispositionSchema: z.ZodType<MiningFindingDisposition> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('awaiting-machine-review') }).strict(),
  z.object({ kind: z.literal('awaiting-human-signoff'), machineReview: machineReviewSchema }).strict(),
  z.object({
    kind: z.literal('confirmed'),
    machineReview: machineReviewSchema,
    humanSignoff: z.object({
      reviewerId: z.string().transform(brandString<MiningHumanReviewerId>),
      rationale: z.string(),
      signedAt: z.number(),
    }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('rejected'),
    stage: z.enum(['machine-review', 'human-signoff']),
    rationale: z.string(),
    decidedAt: z.number(),
  }).strict(),
])

const findingObjectSchema = z.object({
  id: z.string().transform(brandString<MiningFindingId>),
  projectId: z.string().transform(brandString<MiningProjectId>),
  kind: z.enum(['use-after-free', 'out-of-bounds', 'command-injection', 'remote-denial-of-service']),
  severity: z.enum(['high', 'critical']),
  title: z.string(),
  summary: z.string(),
  locations: z.array(sourceLocationSchema).readonly(),
  evidence: evidenceSchema,
  disposition: dispositionSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
}).strict()

/** Schema for the public portion of a stored finding. */
export const miningFindingSchema: z.ZodType<MiningFinding> = findingObjectSchema

const confirmedFindingSchema: z.ZodType<MiningConfirmedFinding> = miningFindingSchema.transform((finding, context) => {
  if (finding.disposition.kind === 'confirmed') return { ...finding, disposition: finding.disposition }
  context.addIssue({ code: 'custom', message: 'Report findings must carry confirmed disposition records.' })
  return z.NEVER
})

/** Exact finding result retained for an idempotent mutation. */
export interface MiningFindingOperationReceipt {
  readonly fingerprint: string
  readonly result: MiningFinding
}

/** Internal persisted finding plus its caller operation receipts. */
export interface StoredMiningFinding extends MiningFinding {
  readonly operations: Readonly<Record<MiningOperationId, MiningFindingOperationReceipt>>
}

const storedFindingSchema: z.ZodType<StoredMiningFinding> = findingObjectSchema.extend({
  operations: z.record(z.string().transform(brandString<MiningOperationId>), z.object({
    fingerprint: z.string(),
    result: miningFindingSchema,
  }).strict()).readonly(),
}).strict()

const coverageGapSchema = z.object({
  kind: z.enum([
    'git-submodule', 'git-lfs-pointer', 'symbolic-link', 'special-file', 'file-too-large',
    'file-count-limit', 'total-size-limit', 'unreadable-entry', 'vcs-metadata', 'non-atomic-local-copy',
  ]),
  path: z.string().exactOptional(),
  detail: z.string(),
}).strict()

const snapshotSchema: z.ZodType<MiningSnapshot> = z.object({
  id: z.string().transform(brandString<MiningSnapshotId>),
  source: sourceSchema,
  directory: z.string(),
  files: z.array(z.object({
    path: z.string(),
    bytes: z.number().int().nonnegative(),
    sha256: z.string(),
    executable: z.boolean(),
  }).strict()).readonly(),
  coverageGaps: z.array(coverageGapSchema).readonly(),
  totalBytes: z.number().int().nonnegative(),
  git: z.object({ commit: z.string(), dirty: z.boolean() }).strict().exactOptional(),
  createdAt: z.number(),
}).strict()

const analyzerInspectionSchema: z.ZodType<MiningCcppMemorySafetyInspection> = z.object({
  analyzer: z.string().transform(brandString<MiningAnalyzerId>),
  analyzerVersion: z.string(),
  configurationDigest: z.string().regex(/^[0-9a-f]{64}$/),
  leads: z.array(z.object({
    kind: z.enum(['use-after-free', 'out-of-bounds']),
    severity: z.literal('high'),
    checker: z.string().transform(brandString<MiningAnalyzerId>),
    checkerId: z.string(),
    message: z.string(),
    locations: z.array(sourceLocationSchema).readonly(),
    validationRequired: z.literal('dynamic-confirmation-or-complete-static-proof'),
  }).strict()).readonly(),
  coverageDiagnostics: z.array(z.object({
    checker: z.string().transform(brandString<MiningAnalyzerId>),
    checkerId: z.string(),
    message: z.string(),
    location: sourceLocationSchema.exactOptional(),
  }).strict()).readonly(),
  snapshotCoverageGaps: z.array(coverageGapSchema).readonly(),
}).strict()

const analyzerRunStateSchema: z.ZodType<MiningAnalyzerRunState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('running'), startedAt: z.number() }).strict(),
  z.object({
    kind: z.literal('completed'),
    startedAt: z.number(),
    completedAt: z.number(),
    inspection: analyzerInspectionSchema,
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    startedAt: z.number(),
    failedAt: z.number(),
    code: z.string(),
    message: z.string(),
  }).strict(),
  z.object({ kind: z.literal('cancelled'), startedAt: z.number(), cancelledAt: z.number() }).strict(),
  z.object({ kind: z.literal('interrupted'), startedAt: z.number(), interruptedAt: z.number() }).strict(),
])

const analyzerRunObjectSchema = z.object({
  id: z.string().transform(brandString<MiningAnalyzerRunId>),
  projectId: z.string().transform(brandString<MiningProjectId>).exactOptional(),
  analyzerId: z.string().transform(brandString<MiningAnalyzerId>),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>),
  retryOf: z.string().transform(brandString<MiningAnalyzerRunId>).exactOptional(),
  state: analyzerRunStateSchema,
}).strict()

/** Internal persisted analyzer run plus its idempotency input. */
export interface StoredMiningAnalyzerRun extends MiningAnalyzerRun {
  readonly operationId: MiningOperationId
  readonly fingerprint: string
}

const storedAnalyzerRunSchema: z.ZodType<StoredMiningAnalyzerRun> = analyzerRunObjectSchema.extend({
  operationId: z.string().transform(brandString<MiningOperationId>),
  fingerprint: z.string(),
}).strict()

const dynamicValidationSubjectSchema = z.object({
  findingKind: z.enum(['use-after-free', 'out-of-bounds', 'command-injection', 'remote-denial-of-service']),
  hypothesis: z.string(),
  locations: z.array(sourceLocationSchema).readonly(),
}).strict()

const dynamicValidationResultSchema: z.ZodType<MiningDynamicValidationResult> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('confirmed'),
    runId: z.string().transform(brandString<MiningMachineRunId>),
    validatorId: z.string().transform(brandString<MiningDynamicValidatorId>),
    snapshotId: z.string().transform(brandString<MiningSnapshotId>),
    evidence: dynamicEvidenceSchema,
  }).strict(),
  z.object({
    kind: z.literal('not-confirmed'),
    runId: z.string().transform(brandString<MiningMachineRunId>),
    validatorId: z.string().transform(brandString<MiningDynamicValidatorId>),
    snapshotId: z.string().transform(brandString<MiningSnapshotId>),
    environment: z.string(),
    reproduction: z.array(z.string()).readonly(),
    reason: z.string(),
    artifactRefs: z.array(z.string()).readonly(),
  }).strict(),
])

const dynamicValidationRunStateSchema: z.ZodType<MiningDynamicValidationRunState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('running'), startedAt: z.number() }).strict(),
  z.object({
    kind: z.literal('completed'),
    startedAt: z.number(),
    completedAt: z.number(),
    result: dynamicValidationResultSchema,
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    startedAt: z.number(),
    failedAt: z.number(),
    code: z.enum(MINING_ERROR_CODES),
    message: z.string(),
    outcome: z.enum(['not-committed', 'partial', 'unknown']),
  }).strict(),
  z.object({ kind: z.literal('cancelled'), startedAt: z.number(), cancelledAt: z.number() }).strict(),
  z.object({ kind: z.literal('interrupted'), startedAt: z.number(), interruptedAt: z.number() }).strict(),
])

const dynamicValidationRunObjectSchema = z.object({
  id: z.string().transform(brandString<MiningMachineRunId>),
  projectId: z.string().transform(brandString<MiningProjectId>),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>),
  validatorId: z.string().transform(brandString<MiningDynamicValidatorId>),
  subject: dynamicValidationSubjectSchema,
  retryOf: z.string().transform(brandString<MiningMachineRunId>).exactOptional(),
  state: dynamicValidationRunStateSchema,
}).strict()

/** Internal persisted dynamic-validation run plus its idempotency input. */
export interface StoredMiningDynamicValidationRun extends MiningDynamicValidationRun {
  readonly operationId: MiningOperationId
  readonly fingerprint: string
}

const storedDynamicValidationRunSchema: z.ZodType<StoredMiningDynamicValidationRun> = dynamicValidationRunObjectSchema.extend({
  operationId: z.string().transform(brandString<MiningOperationId>),
  fingerprint: z.string(),
}).strict()

const reviewTaskResultSchema: z.ZodType<MiningReviewTaskResult> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('reviewed'),
    findingId: z.string().transform(brandString<MiningFindingId>),
    reviewerRunId: z.string().transform(brandString<MiningMachineRunId>),
    finding: miningFindingSchema,
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    findingId: z.string().transform(brandString<MiningFindingId>),
    reviewerRunId: z.string().transform(brandString<MiningMachineRunId>),
    code: z.enum(MINING_ERROR_CODES),
    message: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('cancelled'),
    findingId: z.string().transform(brandString<MiningFindingId>),
    execution: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('not-started') }).strict(),
      z.object({
        kind: z.literal('started'),
        reviewerRunId: z.string().transform(brandString<MiningMachineRunId>),
      }).strict(),
    ]),
  }).strict(),
])

const reviewRunStateSchema: z.ZodType<MiningReviewRunState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('running'), startedAt: z.number() }).strict(),
  z.object({
    kind: z.literal('completed'),
    startedAt: z.number(),
    completedAt: z.number(),
    decision: z.enum(['accept', 'reject']),
    rationale: z.string(),
    appliedAt: z.number().exactOptional(),
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    startedAt: z.number(),
    failedAt: z.number(),
    code: z.enum(MINING_ERROR_CODES),
    message: z.string(),
  }).strict(),
  z.object({ kind: z.literal('cancelled'), startedAt: z.number(), cancelledAt: z.number() }).strict(),
  z.object({ kind: z.literal('interrupted'), startedAt: z.number(), interruptedAt: z.number() }).strict(),
])

const reviewRunSchema: z.ZodType<MiningReviewRun> = z.object({
  id: z.string().transform(brandString<MiningMachineRunId>),
  batchId: z.string().transform(brandString<MiningReviewBatchId>),
  projectId: z.string().transform(brandString<MiningProjectId>),
  findingId: z.string().transform(brandString<MiningFindingId>),
  workerId: z.string().transform(brandString<MiningReviewWorkerId>),
  state: reviewRunStateSchema,
}).strict()

const reviewBatchStateSchema: z.ZodType<MiningReviewBatchState> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('running'), startedAt: z.number() }).strict(),
  z.object({
    kind: z.literal('completed'),
    startedAt: z.number(),
    completedAt: z.number(),
    results: z.array(reviewTaskResultSchema).readonly(),
  }).strict(),
  z.object({
    kind: z.literal('cancelled'),
    startedAt: z.number(),
    cancelledAt: z.number(),
    results: z.array(reviewTaskResultSchema).readonly(),
  }).strict(),
  z.object({ kind: z.literal('interrupted'), startedAt: z.number(), interruptedAt: z.number() }).strict(),
])

const reviewBatchObjectSchema = z.object({
  id: z.string().transform(brandString<MiningReviewBatchId>),
  operationId: z.string().transform(brandString<MiningOperationId>),
  projectId: z.string().transform(brandString<MiningProjectId>),
  workerId: z.string().transform(brandString<MiningReviewWorkerId>),
  findingIds: z.array(z.string().transform(brandString<MiningFindingId>)).readonly(),
  state: reviewBatchStateSchema,
}).strict()

/** Internal persisted review batch plus its idempotency fingerprint. */
export interface StoredMiningReviewBatch extends MiningReviewBatch {
  readonly fingerprint: string
}

const storedReviewBatchSchema: z.ZodType<StoredMiningReviewBatch> = reviewBatchObjectSchema.extend({
  fingerprint: z.string(),
}).strict()

const reportSchema: z.ZodType<MiningReport> = z.object({
  id: z.string().transform(brandString<MiningReportId>),
  project: miningProjectSchema,
  snapshot: snapshotSchema.exactOptional(),
  findings: z.array(confirmedFindingSchema).readonly(),
  includedFindingIds: z.array(z.string().transform(brandString<MiningFindingId>)).readonly(),
  omittedFindingIds: z.array(z.string().transform(brandString<MiningFindingId>)).readonly(),
  omittedFindings: z.number().int().nonnegative(),
  contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  generatedAt: z.number(),
  basis: z.object({
    projectRevision: z.number().int().positive(),
    findingVersions: z.array(z.object({
      findingId: z.string().transform(brandString<MiningFindingId>),
      updatedAt: z.number(),
    }).strict()).readonly(),
    machineReviewId: z.string().transform(brandString<MiningReviewBatchId>).exactOptional(),
    signedBy: z.string().transform(brandString<MiningHumanReviewerId>).exactOptional(),
  }).strict(),
}).strict()

/** Version-three mining-v2 journal. Version-one and version-two rows remain readable without startup rewriting. */
export const miningDomain = defineDomain({
  name: 'security_mining_v2',
  version: 3,
  compatibleVersions: [1, 2],
  tables: {
    projects: domainTable<MiningProjectId, StoredMiningProject>(storedProjectSchema),
    findings: domainTable<MiningFindingId, StoredMiningFinding>(storedFindingSchema),
    snapshots: domainTable<MiningSnapshotId, MiningSnapshot>(snapshotSchema),
    analyzer_runs: domainTable<MiningAnalyzerRunId, StoredMiningAnalyzerRun>(storedAnalyzerRunSchema),
    dynamic_validation_runs: domainTable<MiningMachineRunId, StoredMiningDynamicValidationRun>(storedDynamicValidationRunSchema),
    review_runs: domainTable<MiningMachineRunId, MiningReviewRun>(reviewRunSchema),
    review_batches: domainTable<MiningReviewBatchId, StoredMiningReviewBatch>(storedReviewBatchSchema),
    reports: domainTable<MiningReportId, MiningReport>(reportSchema),
    stage_runs: domainTable<MiningStageRunId, StoredMiningStageRun>(storedStageRunSchema),
  },
})
