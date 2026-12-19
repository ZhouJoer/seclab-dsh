/** Durable `security_mining_v2` project records and schemas. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type {
  MiningActiveProjectState, MiningAnalyzerId, MiningAnalyzerRun, MiningAnalyzerRunId, MiningAnalyzerRunState,
  MiningCheck, MiningCcppMemorySafetyInspection, MiningFinding, MiningFindingDisposition, MiningFindingEvidence,
  MiningFindingId, MiningHumanReviewerId, MiningMachineReviewId, MiningMachineRunId, MiningOperationId,
  MiningProject, MiningProjectId, MiningProjectState, MiningReportId, MiningSnapshot, MiningSnapshotId,
  MiningSourceLocation,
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

/** Concrete project schema retained for the internal stored-record extension. */
const miningProjectObjectSchema = z.object({
  id: z.string().transform(brandString<MiningProjectId>),
  title: z.string(),
  source: sourceSchema,
  mode: z.literal('full'),
  checks: z.array(checkSchema).readonly(),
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

const proofStepSchema = z.object({
  location: sourceLocationSchema,
  fact: z.string(),
}).strict()

const evidenceSchema: z.ZodType<MiningFindingEvidence> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('dynamic-confirmation'),
    producerRunId: z.string().transform(brandString<MiningMachineRunId>),
    environment: z.string(),
    reproduction: z.array(z.string()).readonly(),
    observedImpact: z.string(),
    artifactRefs: z.array(z.string()).readonly(),
  }).strict(),
  z.object({
    kind: z.literal('complete-static-proof'),
    producerRunId: z.string().transform(brandString<MiningMachineRunId>),
    entryPoint: sourceLocationSchema,
    dangerousOperation: sourceLocationSchema,
    trace: z.array(proofStepSchema).readonly(),
    requiredPreconditions: z.array(z.string()).readonly(),
    eliminatedAlternatives: z.array(z.string()).readonly(),
  }).strict(),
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
  analyzerId: z.string().transform(brandString<MiningAnalyzerId>),
  snapshotId: z.string().transform(brandString<MiningSnapshotId>),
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

/** Version-one mining-v2 journal. This domain is independent of the legacy security workbench. */
export const miningDomain = defineDomain({
  name: 'security_mining_v2',
  version: 1,
  tables: {
    projects: domainTable<MiningProjectId, StoredMiningProject>(storedProjectSchema),
    findings: domainTable<MiningFindingId, StoredMiningFinding>(storedFindingSchema),
    snapshots: domainTable<MiningSnapshotId, MiningSnapshot>(snapshotSchema),
    analyzer_runs: domainTable<MiningAnalyzerRunId, StoredMiningAnalyzerRun>(storedAnalyzerRunSchema),
  },
})
