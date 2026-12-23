/** Durable security-check records and provider requests. @module */
import { z } from 'zod'
import { miningTaskMetadataSchema } from '../mining-intake.ts'
import { miningCheckMetadataSchema } from '../mining-process.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { JobId } from '@deepseek-ai/dsh-jobs/types'
import { httpSummarySchema } from '../http-model.ts'
import { moduleSelectionSchema } from '../analysis-modules.ts'
import { analysisTaskIdSchema } from '../task-definitions.ts'
import { taskContextSchema } from '../task-context.ts'

/** Identifies an assessment project. */
export type EngagementId = Branded<'SecurityEngagement'>
/** Identifies an immutable imported sample. */
export type AssetId = Branded<'SecurityAsset'>
/** Identifies an operator-configured execution environment. */
export type EnvironmentId = Branded<'SecurityEnvironment'>
/** Identifies a dependency-tracked check. */
export type CheckId = Branded<'SecurityCheck'>
/** Identifies a chronological research direction across repeated analysis turns. */
export type SecurityCheckpointId = Branded<'SecurityCheckpoint'>
/** One version of an analyst interpretation within a project. */
export type JudgmentId = Branded<'SecurityJudgment'>
/** Identifies an immutable evidence record. */
export type EvidenceId = Branded<'SecurityEvidence'>
/** Identifies one immutable validation plan. */
export type ValidationPlanId = Branded<'SecurityValidationPlan'>
/** Identifies one bounded assignment and its coordinator disposition. */
export type SecurityDelegationId = Branded<'SecurityDelegation'>

const text = z.string().trim().min(1)
const id = text.max(128)
const json: z.ZodType<JsonValue> = z.json()
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
/** Operator input origin; stored inputs reuse immutable bytes when a task restarts. */
export const materialSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('path'), path: text }).strict(),
  z.object({ kind: z.literal('stored') }).strict(),
])
/** Four assessment stages, independent for each check. */
export const phaseSchema = z.enum(['recon', 'surface', 'assessment', 'validation'])
/** Maximum observations in one checkpoint. */
export const checkpointObservationLimit = 4
/** Maximum UTF-16 code units in the stored verbatim text of one observation. */
export const checkpointQuoteLimit = 240
const observationExcerpt = z.object({
  callId: id, quote: z.string().max(checkpointQuoteLimit).regex(/\S/u), scope: text.max(160), unknown: text.max(160),
}).strict()
/** An excerpt or a literal selecting one source line from a committed result. */
export const checkpointObservationInput = observationExcerpt.partial({ callId: true }).extend({ wholeLine: z.boolean().optional() })
const checkpointObservation = observationExcerpt.extend({
  sessionId: id.transform(brandString<SessionId>), resultSeq: z.number().int().nonnegative(),
})
/** A research direction may span turns and recur after other phases. */
export const checkpointSchema = z.object({
  id: z.string().min(1).transform(brandString<SecurityCheckpointId>), engagementId: z.string().min(1),
  previousCheckpointId: z.string().min(1).transform(brandString<SecurityCheckpointId>).optional(),
  activityCursor: z.number().int().nonnegative().optional(),
  singleObjective: z.boolean().optional(),
  checkId: z.string().min(1).transform(brandString<CheckId>).optional(),
  phase: phaseSchema, title: z.string().trim().min(1).max(100),
  reason: z.string().max(300), summary: z.string().max(300), next: z.string().max(300),
  observations: z.array(checkpointObservation).max(checkpointObservationLimit).optional(),
  evidenceIds: z.array(z.string()),
  findings: z.array(z.object({ id: z.string(), title: z.string(),
    status: z.enum(['suspected', 'confirmed', 'refuted', 'inconclusive']) }).strict()),
  createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
}).strict()
/** Saved concise progress at a particular research direction. */
export type SecurityCheckpoint = z.infer<typeof checkpointSchema>
/** A comparison is the analyst's reading of a test against a stated criterion. */
export const judgmentComparison = z.object({
  criterion: text.max(300), result: text.max(300), outcome: z.enum(['supports', 'contradicts', 'inconclusive']),
}).strict()
const judgmentId = id.transform(brandString<JudgmentId>)
/** Each revision keeps its own sources and dependencies. Only its disposition can change. */
export const judgmentSchema = z.object({
  id: judgmentId, engagementId: id, title: text.max(300),
  status: z.enum(['active', 'withdrawn', 'superseded', 'stale']),
  dependsOn: z.array(judgmentId), replaces: judgmentId.optional(), replacedBy: judgmentId.optional(), reason: text.max(300).optional(),
  evidenceIds: z.array(id), observations: z.array(checkpointObservation).max(checkpointObservationLimit),
  checkpoint: z.object({ id, updatedAt: z.number().int().nonnegative() }).strict().optional(),
  comparison: judgmentComparison.optional(),
}).strict()
/** A source-linked interpretation with its current disposition. */
export type Judgment = z.infer<typeof judgmentSchema>
/** Session roles are granted by the coordinator, never inferred from ancestry. */
export const roleSchema = z.enum(['coordinator', 'reconnaissance', 'reverse-analyst', 'web-analyst', 'researcher', 'reviewer'])
/** Content-addressed immutable file metadata. */
export const artifactSchema = z
  .object({
    sha256: digest,
    size: z.number().int().nonnegative(),
    mediaType: text,
  })
  .strict()
/** References to observations already committed by native tools. */
export const citationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('source'), path: text, startLine: z.number().int().positive(),
    endLine: z.number().int().positive(), sessionId: id.optional(), callId: id.optional() }).strict(),
  z.object({ kind: z.literal('tool'), callId: id, sessionId: id.optional() }).strict(),
])
/** Requested source window or committed native tool interaction. */
export type Citation = z.infer<typeof citationSchema>
/** Fixed source location and exact observed text retained for a report. */
export const sourceCitationSchema = z.object({ path: text, startLine: z.number().int().positive(),
  endLine: z.number().int().positive(), text: z.string(), resultSeq: z.number().int().nonnegative(),
}).strict()
/** Coordinator-authored outcomes with explicit evidence and validation limitations. */
export const taskOutcomeSchema = z.object({
  /** One-sentence answer to the task objective, rendered first in the report. */
  verdict: text.max(600).optional(),
  /** Coverage statement that lets a vulnerability-oriented task close without a recorded finding. */
  noFindingReason: text.max(2000).optional(),
  summary: text.max(4000).optional(),
  methods: z.array(text.max(2000)).max(30).optional(),
  analysis: z.array(text.max(4000)).max(50).optional(),
  recommendations: z.array(z.object({ findingId: id, text: text.max(3000) }).strict()).max(100).optional(),
  results: z.array(z.object({ requirement: id.optional(), title: text.max(160), result: text.max(3000),
    evidenceIds: z.array(id.transform(brandString<EvidenceId>)).min(1).max(20),
  }).strict()).min(1).max(30),
  limitations: z.string().max(3000),
}).strict()
/** Saved outcomes survive report failure; a report ID exists only after publication. */
export const taskCompletionSchema = taskOutcomeSchema.extend({
  operationId: text.optional(),
  status: z.enum(['saved', 'running', 'completed', 'failed', 'interrupted']),
  checkpointId: id.transform(brandString<SecurityCheckpointId>).optional(),
  detail: z.string(), reportId: id.optional(), updatedAt: z.number().int().nonnegative(),
}).strict()
/** An operator's project scope and limits. */
export const engagementSchema = z
  .object({
    id: id.transform(brandString<EngagementId>),
    title: text,
    objective: z.string().trim(),
    mainSessionId: id.transform(brandString<SessionId>).optional(),
    automaticTitle: z.boolean().optional(),
    workspaceMaterials: z.object({ root: text, assetId: id.optional() }).strict().optional(),
    environmentIds: z.array(id),
    stopped: z.boolean(),
    archived: z.boolean().optional(),
    maxAttempts: z.number().int().positive(),
    taskContext: taskContextSchema.optional(),
    requirements: z.object({ version: z.literal(1), items: z.array(z.object({
      key: id, required: z.boolean(), checkId: id.transform(brandString<CheckId>),
    }).strict()).min(1).max(30) }).strict().optional(),
    completion: taskCompletionSchema.optional(),
    moduleSelection: moduleSelectionSchema.optional(),
    /** Canonical source layout and explicit validation limits selected at mining-task admission. */
    mining: miningTaskMetadataSchema.optional(),
    /** Operator-enabled direct-execution contract anchored to this project's registered scope. */
    unsealed: z.boolean().optional(),
  })
  .strict()
/** A measured sample or an explicitly unverified legacy declaration. */
export const fileAssetSchema = z
  .object({
    id: id.transform(brandString<AssetId>),
    engagementId: id,
    label: text,
    artifact: artifactSchema,
    format: z.enum(['pe', 'elf', 'apk', 'dex', 'jar', 'other']),
    identity: z.enum(['measured', 'operator-declared']),
    parentId: id.optional(),
    inputSource: materialSourceSchema.optional(),
  })
  .strict()
/** A laboratory endpoint is an operator declaration, not an immutable file identity. */
export const webAssetSchema = z.object({
  kind: z.literal('web'),
  id: id.transform(brandString<AssetId>), engagementId: id, label: text,
  environmentId: id, origin: z.url(), pathPrefix: text, instanceId: id,
}).strict()
/** Operator-registered HTTP origin, independent of managed laboratory generations. */
export const externalWebAssetSchema = z.object({
  kind: z.literal('external-web'), id: id.transform(brandString<AssetId>), engagementId: id, label: text,
  environmentId: id, origin: z.url(), pathPrefix: text, allowedAddresses: z.array(text).min(1),
}).strict()
/** An immutable directory manifest with measured member artifacts. */
export const sourceAssetSchema = z.object({
  kind: z.literal('source'),
  id: id.transform(brandString<AssetId>), engagementId: id, label: text,
  artifact: artifactSchema, identity: z.literal('measured'),
  inputSource: materialSourceSchema.optional(),
}).strict()
/** Live workspace target; native tools own all file access. */
export const workspaceAssetSchema = z.object({ kind: z.literal('workspace'), id: id.transform(brandString<AssetId>),
  engagementId: id, label: text, root: text }).strict()
/** Existing file records retain their original persisted representation. */
export const assetSchema = z.union([fileAssetSchema, webAssetSchema, sourceAssetSchema, externalWebAssetSchema, workspaceAssetSchema])
/** One check with its acceptance criterion, inputs and durable execution status. */
export const checkSchema = z
  .object({
    id: id.transform(brandString<CheckId>),
    engagementId: id,
    assetId: id,
    title: text,
    phase: phaseSchema,
    criterion: text,
    dependencies: z.array(id),
    evidenceIds: z.array(id),
    status: z.enum(['planned', 'running', 'completed', 'blocked', 'interrupted', 'skipped']),
    attempts: z.number().int().nonnegative(),
    rationale: z.string(),
    ownerSessionId: id.optional(),
    coverage: text.max(600).optional(),
    progress: z.object({ summary: text.max(300), next: text.max(300),
      reassessment: text.max(300).optional(), blocked: z.boolean() }).strict().optional(),
    /** Structured mining progress projected to process Markdown by the Host. */
    mining: miningCheckMetadataSchema.optional(),
  })
  .strict()
/** Provider observations stay separate from analyst assessments. */
export const evidenceSchema = z
  .object({
    id: id.transform(brandString<EvidenceId>),
    engagementId: id,
    assetId: id,
    checkId: id.optional(),
    planId: id.optional(),
    title: text,
    summary: z.string(),
    artifact: artifactSchema,
    provider: text,
    operation: text,
    toolVersion: text,
    request: z.record(z.string(), json),
    requestHash: digest.optional(),
    source: z.object({ sessionId: id, callId: id, channel: z.enum(['tool', 'operator']).optional() }).strict(),
    incomplete: z.boolean(),
    failure: z.string().optional(),
    cleanup: z.string().optional(),
    method: z.enum(['static', 'simulation', 'device']).optional(),
    observationKind: z.enum(['inventory', 'implementation']).optional(),
    http: httpSummarySchema.optional(),
    citation: sourceCitationSchema.optional(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict()
/** An analyst conclusion references observations and records unresolved conditions. */
export const findingSchema = z
  .object({
    id,
    engagementId: id,
    assetId: id,
    title: text,
    explanation: text,
    /** One-sentence statement of what an attacker gains or what breaks; the report table shows it first. */
    impact: text.max(600).optional(),
    status: z.enum(['suspected', 'confirmed', 'refuted', 'inconclusive']),
    evidenceIds: z.array(id).min(1),
    conditions: text,
    review: z.string(),
    httpReferences: z.array(z.object({ evidenceId: id, stepId: id,
      role: z.enum(['baseline', 'verification', 'supporting']) }).strict()).optional(),
  })
  .strict()
/** Independent assessment bound to exact finding content and its observations. */
export const reviewSchema = z.object({
  id, engagementId: id, assetId: id, findingId: id, findingHash: digest,
  basis: z.enum(['static', 'runtime']).optional(),
  reviewerSessionId: id,
  verdict: z.enum(['confirmed', 'refuted', 'inconclusive']),
  supportingEvidenceIds: z.array(id), opposingEvidenceIds: z.array(id),
  explanation: text, uncertainty: z.string(), createdAt: z.number().int().nonnegative(),
}).strict()
/** Immutable report exports for one observed project revision. */
export const reportSchema = z.object({
  id, engagementId: id, revision: z.number().int().nonnegative(),
  sourceHash: digest.optional(),
  checkpointId: id.transform(brandString<SecurityCheckpointId>).optional(),
  evidenceIds: z.array(id.transform(brandString<EvidenceId>)).optional(),
  markdown: artifactSchema, json: artifactSchema, findingsMarkdown: artifactSchema.optional(),
  recommendationsMarkdown: artifactSchema.optional(), createdAt: z.number().int().nonnegative(),
}).strict()
/** A resolved, immutable request submitted to one analysis provider. */
export const operationSchema = z
  .object({
    provider: text,
    operation: text,
    environmentId: id,
    assetId: id,
    parameters: z.record(z.string(), json),
    script: artifactSchema.optional(),
    impact: z.enum(['observe', 'analysis-write', 'target-write']),
    approvalUse: z.literal('single-execution').optional(),
  })
  .strict()
/** Who settled a pending plan and why; absent while the plan still waits or was never submitted. */
export const planDecisionSchema = z.object({
  /** `operator` records a person's answer; `session` records authority the operator granted up front. */
  by: z.enum(['operator', 'session']),
  outcome: z.enum(['approved', 'declined']),
  reason: z.string().optional(),
  at: z.number().int().nonnegative(),
}).strict()
/**
 * A validation plan moves draft → pending → approved | revoked.
 * `pending` is the one waiting point: the plan is complete and only the operator can settle it.
 * Approval binds the complete plan, including script content and target parameters.
 */
export const validationPlanSchema = z
  .object({
    id: id.transform(brandString<ValidationPlanId>),
    engagementId: id,
    checkId: id,
    hypothesis: text,
    expectedObservation: text,
    impact: text,
    cleanup: text,
    operation: operationSchema,
    durationMs: z.number().int().positive(),
    hash: digest,
    environmentHash: digest,
    status: z.enum(['draft', 'pending', 'approved', 'revoked']),
    /** Set when the plan was submitted to the operator. */
    submittedAt: z.number().int().nonnegative().optional(),
    /** Expiry of an approval; absent unless approved. */
    approvedUntil: z.number().int().nonnegative().optional(),
    decision: planDecisionSchema.optional(),
  })
  .strict()
/** Validated child conclusions; original interaction remains in the child Session. */
export const childReportSchema = z.object({
  summary: z.string(), evidenceIds: z.array(id), uncertainty: z.string(), nextSteps: z.array(z.string()),
}).strict()
/** Saved assignment and settlement; jobs retain ownership of live cancellation. */
export const delegationSchema = z.object({
  handoff: z.object({ evidenceIds: z.array(id), total: z.number().int().nonnegative(),
    reason: z.enum(['timeout', 'cancelled', 'failed', 'interrupted']) }).strict().optional(),
  parentTurn: z.number().int().positive().optional(),
  id: id.transform(brandString<SecurityDelegationId>), engagementId: id, assetId: id, checkpointId: z.string(),
  parentSessionId: id.transform(brandString<SessionId>), callId: id,
  role: roleSchema.exclude(['coordinator']), task: analysisTaskIdSchema,
  question: text, criterion: text, reason: text.optional(), retryOf: id.transform(brandString<SecurityDelegationId>).optional(),
  checkId: id.transform(brandString<CheckId>).optional(),
  inputEvidenceIds: z.array(id.transform(brandString<EvidenceId>)).optional(),
  /** Finding under review captured at admission; the hash pins the exact version the reviewer must judge. */
  finding: z.object({ id: id, hash: digest, title: text }).strict().optional(),
  createdAt: z.number().int().nonnegative(), startedAt: z.number().int().nonnegative().optional(),
  settledAt: z.number().int().nonnegative().optional(), jobId: id.transform(brandString<JobId>).optional(),
  child: z.object({ parentSessionId: id.transform(brandString<SessionId>), childSessionId: id.transform(brandString<SessionId>),
    mode: z.literal('one-shot') }).strict().optional(),
  status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled', 'interrupted']),
  detail: z.string().optional(), timedOut: z.boolean().optional(), report: childReportSchema.optional(),
  disposition: z.object({ decision: z.enum(['accepted', 'needs-more', 'rejected']), reason: text,
    sessionId: id.transform(brandString<SessionId>), createdAt: z.number().int().nonnegative() }).strict().optional(),
}).strict()
/** Durable work dispatched for one asset question, separate from finding verdicts. */
export type SecurityDelegation = z.infer<typeof delegationSchema>
/** A durable session selection; inactive bindings retain history without granting authority. */
export const bindingSchema = z
  .object({
    sessionId: id,
    engagementId: id,
    role: roleSchema,
    assetIds: z.array(id),
    active: z.boolean().optional(),
    report: childReportSchema.optional(),
    checkpointId: z.string().optional(),
  })
  .strict()
/** Concise conclusions stored independently of analysis transcripts and evidence. */
export const knowledgeEntrySchema = z.object({
  category: z.enum(['retrospective', 'experience']),
  title: text.max(100),
  summary: text.max(400),
  conditions: text.max(300),
  actions: z.array(text.max(200)).min(1).max(5),
  pitfalls: z.array(text.max(200)).max(5),
  tags: z.array(text.max(40)).max(8),
}).strict()
/** Reviewed reusable material; its content does not grant execution authority. */
export const knowledgeSchema = z
  .object({
    id,
    engagementId: id,
    title: text,
    content: text,
    conditions: text,
    tags: z.array(text),
    evidenceIds: z.array(id),
    published: z.boolean(),
    entry: knowledgeEntrySchema.optional(),
    supersededBy: id.optional(),
    excluded: z.boolean().optional(),
  })
  .strict()
/** Project-owned laboratory resources and pinned build results. */
export const laboratorySchema = z.object({
  id, engagementId: id, environmentId: id, recipe: text,
  state: z.enum(['preparing', 'ready', 'running', 'stopped', 'interrupted', 'failed']),
  imageId: z.string(), targetImageId: z.string(), instanceId: id, baseImage: text, targetImage: text,
  network: text, worker: text, target: text,
  browserUrl: z.string(), address: z.string(), detail: z.string(),
  tools: z.record(z.string(), z.string()), templates: z.record(z.string(), z.string()),
  createdAt: z.number().int().nonnegative(),
}).strict()
/** Tagged project records; permanent deletion removes their owned history. */
export const recordSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('delegation'), value: delegationSchema }).strict(),
  z.object({ kind: z.literal('checkpoint'), value: checkpointSchema }).strict(),
  z
    .object({
      kind: z.literal('legacy'),
      value: z
        .object({
          id,
          engagementId: id,
          title: text,
          artifact: artifactSchema,
          identity: z.literal('operator-declared'),
          importedAt: z.number().int().nonnegative(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('execution'),
      value: z
        .object({
          id,
          engagementId: id,
          assetId: id,
          planId: id,
          status: z.enum(['running', 'completed', 'failed', 'interrupted']),
          detail: z.string(),
        })
        .strict(),
    })
    .strict(),
  z.object({ kind: z.literal('engagement'), value: engagementSchema }).strict(),
  z.object({ kind: z.literal('judgment'), value: judgmentSchema }).strict(),
  z.object({ kind: z.literal('asset'), value: assetSchema }).strict(),
  z.object({ kind: z.literal('check'), value: checkSchema }).strict(),
  z.object({ kind: z.literal('evidence'), value: evidenceSchema }).strict(),
  z.object({ kind: z.literal('finding'), value: findingSchema }).strict(),
  z.object({ kind: z.literal('review'), value: reviewSchema }).strict(),
  z.object({ kind: z.literal('report'), value: reportSchema }).strict(),
  z.object({ kind: z.literal('laboratory'), value: laboratorySchema }).strict(),
  z.object({ kind: z.literal('plan'), value: validationPlanSchema }).strict(),
  z.object({ kind: z.literal('binding'), value: bindingSchema }).strict(),
  z.object({ kind: z.literal('knowledge'), value: knowledgeSchema }).strict(),
  z.object({ kind: z.literal('knowledge-maintenance'), value: z.object({
    id,
    engagementId: id,
    inputHash: text,
    lastRunAt: z.number().int().nonnegative(),
    status: z.enum(['completed', 'failed']),
  }).strict() }).strict(),
])
/** Persisted domain record. */
export type SecurityRecord = z.infer<typeof recordSchema>
/** Project declaration. */
export type Engagement = z.infer<typeof engagementSchema>
/** Imported sample. */
export type Asset = z.infer<typeof assetSchema>
/** Imported file sample, excluding network endpoints. */
export type FileAsset = z.infer<typeof fileAssetSchema>
/** Declared laboratory endpoint. */
export type WebAsset = z.infer<typeof webAssetSchema>
/** A directory snapshot with project-scoped member references. */
export type SourceAsset = z.infer<typeof sourceAssetSchema>
/** Dependency-tracked check. */
export type CheckStep = z.infer<typeof checkSchema>
/** Immutable provider evidence. */
export type Evidence = z.infer<typeof evidenceSchema>
/** Immutable executable request. */
export type AnalysisOperation = z.infer<typeof operationSchema>
/** Content-addressed file reference. */
export type Artifact = z.infer<typeof artifactSchema>
/** Version-bound validation plan. */
export type ValidationPlan = z.infer<typeof validationPlanSchema>
/** Session selection and authority, controlled by the host. */
export type SessionBinding = z.infer<typeof bindingSchema>
/** Earliest and most recent saved notes, including uncertainty as described at that revision. */
export interface CheckpointObservationHistory {
  observations: {
    revision: number
    checkpointId: SecurityCheckpoint['id']
    observation: NonNullable<SecurityCheckpoint['observations']>[number]
  }[]
  omitted: boolean
}
/** Snapshot returned after committed mutations. */
export interface WorkbenchView {
  revision: number
  records: SecurityRecord[]
  /** Bounded observation history for a single authorized project. */
  observationHistory?: CheckpointObservationHistory
  /** Explicit user-selected items for a live coordinator's completion review. */
  objectiveSource?: { callId?: string | undefined; items: { key: string; text: string }[] }
  /** Earlier outputs read as context, independent of this task's verified observations. */
  priorWork?: { callId: string; path: string }[]
}

/** One owned laboratory generation. */
export type Laboratory = z.infer<typeof laboratorySchema>
