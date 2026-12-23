/** Model-facing, Session-scoped commands for the fixed security mining v2 lifecycle. */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  MINING_EXTENSION_SLOTS,
  MiningError,
} from '@deepseek-ai/dsh-security-mining'
import type {
  MiningAnalyzerId,
  MiningAnalyzerRunId,
  MiningDynamicValidatorId,
  MiningExtensionId,
  MiningFindingId,
  MiningMachineRunId,
  MiningReviewBatchId,
  MiningReviewWorkerId,
  MiningStageRunId,
} from '@deepseek-ai/dsh-security-mining/types'
import type {
  MiningRunAction,
  MiningSessionOperationId,
} from '@deepseek-ai/dsh-security-mining-controller'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { registerSnapshotTools } from './snapshot-tools.ts'

/** Cordis plugin name. */
export const name = 'security-mining-tools'
/** Services required by every tool. */
export const inject = ['securityMining', 'securityMiningController', 'tools']

/** Model-result size policy. */
export interface Config {
  /** Maximum UTF-8 bytes returned by one mining tool call. */
  readonly maxResultBytes: number
  /** Most coverage-gap records returned by the snapshot summary. */
  readonly snapshotMaxCoverageGaps: number
  /** Default source lines returned by one read. */
  readonly readDefaultLimit: number
  /** Most source lines returned by one read. */
  readonly readLimit: number
  /** Most characters retained from one source line. */
  readonly readMaxLineLength: number
  /** Largest manifest file accepted by the text reader. */
  readonly readMaxBytes: number
  /** Most manifest paths returned by one glob. */
  readonly globMaxResults: number
  /** Most characters accepted in a path, glob, or literal search query. */
  readonly patternMaxChars: number
  /** Most matching source lines returned by one search. */
  readonly searchMaxResults: number
  /** Most manifest files visited by one search. */
  readonly searchMaxFiles: number
  /** Largest individual manifest file searched as text. */
  readonly searchMaxBytes: number
  /** Most skipped-file diagnostics returned by one search. */
  readonly searchMaxDiagnostics: number
}

/** Validated model-result size policy. */
export const Config: Schema<Config> = Schema.object({
  maxResultBytes: Schema.natural().min(1).default(262_144)
    .description('Maximum UTF-8 bytes returned by one Mining model tool call.'),
  snapshotMaxCoverageGaps: Schema.natural().min(1).default(100)
    .description('Maximum coverage-gap records returned by security_mining_snapshot.'),
  readDefaultLimit: Schema.natural().min(1).default(200)
    .description('Default source lines returned by security_mining_read.'),
  readLimit: Schema.natural().min(1).default(2_000)
    .description('Maximum source lines returned by security_mining_read.'),
  readMaxLineLength: Schema.natural().min(1).default(4_000)
    .description('Maximum characters retained from one returned source line.'),
  readMaxBytes: Schema.natural().min(1).default(8_388_608)
    .description('Maximum manifest-file bytes accepted by security_mining_read.'),
  globMaxResults: Schema.natural().min(1).default(2_000)
    .description('Maximum manifest paths returned by security_mining_glob.'),
  patternMaxChars: Schema.natural().min(1).default(512)
    .description('Maximum characters accepted in a snapshot path, glob, or literal query.'),
  searchMaxResults: Schema.natural().min(1).default(200)
    .description('Maximum matching source lines returned by security_mining_search.'),
  searchMaxFiles: Schema.natural().min(1).default(10_000)
    .description('Maximum manifest files visited by security_mining_search.'),
  searchMaxBytes: Schema.natural().min(1).default(2_097_152)
    .description('Maximum bytes searched in one manifest file.'),
  searchMaxDiagnostics: Schema.natural().min(1).default(100)
    .description('Maximum skipped-file diagnostics returned by security_mining_search.'),
})

const locationSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  column: z.number().int().positive().exactOptional(),
  symbol: z.string().min(1).exactOptional(),
}).strict()

const evidenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('dynamic-confirmation'),
    producerRunId: z.string().min(1).transform(brandString<MiningMachineRunId>),
    environment: z.string().min(1),
    reproduction: z.array(z.string()).min(1),
    observedImpact: z.string().min(1),
    artifactRefs: z.array(z.string().min(1)).min(1),
  }).strict(),
  z.object({
    kind: z.literal('complete-static-proof'),
    producerRunId: z.string().min(1).transform(brandString<MiningMachineRunId>),
    entryPoint: locationSchema,
    dangerousOperation: locationSchema,
    trace: z.array(z.object({ location: locationSchema, fact: z.string().min(1) }).strict()).min(1),
    requiredPreconditions: z.array(z.string()),
    eliminatedAlternatives: z.array(z.string()),
  }).strict(),
])

const actionSchema: z.ZodType<MiningRunAction> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('acquire') }).strict(),
  z.object({
    kind: z.literal('run-analyzer'),
    analyzerId: z.string().min(1).transform(brandString<MiningAnalyzerId>),
    retryOf: z.string().min(1).transform(brandString<MiningAnalyzerRunId>).exactOptional(),
  }).strict(),
  z.object({
    kind: z.literal('run-extension'),
    extensionId: z.string().min(1).transform(brandString<MiningExtensionId>),
    slot: z.enum(MINING_EXTENSION_SLOTS),
    input: z.json(),
    retryOf: z.string().min(1).transform(brandString<MiningStageRunId>).exactOptional(),
  }).strict(),
  z.object({
    kind: z.literal('run-dynamic-validation'),
    validatorId: z.string().min(1).transform(brandString<MiningDynamicValidatorId>),
    subject: z.object({
      findingKind: z.enum(['use-after-free', 'out-of-bounds', 'command-injection', 'remote-denial-of-service']),
      hypothesis: z.string().min(1),
      locations: z.array(locationSchema),
    }).strict(),
    retryOf: z.string().min(1).transform(brandString<MiningMachineRunId>).exactOptional(),
  }).strict(),
  z.object({
    kind: z.literal('propose-finding'),
    findingKind: z.enum(['use-after-free', 'out-of-bounds', 'command-injection', 'remote-denial-of-service']),
    severity: z.enum(['high', 'critical']),
    title: z.string().min(1),
    summary: z.string().min(1),
    locations: z.array(locationSchema).min(1),
    evidence: evidenceSchema,
  }).strict(),
  z.object({ kind: z.literal('complete-analysis'), expectedRevision: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('complete-validation'), expectedRevision: z.number().int().positive() }).strict(),
  z.object({
    kind: z.literal('review-findings'),
    workerId: z.string().min(1).transform(brandString<MiningReviewWorkerId>),
    findingIds: z.array(z.string().min(1).transform(brandString<MiningFindingId>)).exactOptional(),
  }).strict(),
  z.object({
    kind: z.literal('complete-machine-review'),
    expectedRevision: z.number().int().positive(),
    reviewBatchId: z.string().min(1).transform(brandString<MiningReviewBatchId>),
  }).strict(),
])

const output = {
  schema: { type: 'json' } as const,
  render: (_args: unknown, value: JsonValue) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}

/**
 * Register mining lifecycle and immutable-snapshot tools. The current Agent Session supplies project identity;
 * no model argument can select another project, read the Workspace, or perform human signoff.
 * @param ctx - Tool registry and mining Session controller.
 * @param config - Result, source-read and search limits.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.readDefaultLimit > config.readLimit) {
    throw new MiningError('MINING_CONFIG_INVALID', 'readDefaultLimit must not exceed readLimit.')
  }
  const json = (value: unknown): JsonValue => {
    const text = JSON.stringify(value)
    if (Buffer.byteLength(text) > config.maxResultBytes) {
      throw new ToolArgsError(['mining tool result exceeds maxResultBytes; request a narrower operation'])
    }
    return JSON.parse(text) as JsonValue
  }

  ctx.tools.register(defineTool({
    name: 'security_mining_scope',
    description: 'Read the current mining-v2 project, lifecycle revision, locked extensions, findings, durable analyzer/validation/extension/review attempts, and current report. This tool always reads the project bound to this Session.',
    parameters: {},
    output,
    execute: (_args: Record<string, never>, exec) => {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('security_mining_scope requires a calling Agent Session')
      }
      return Promise.resolve(json(ctx.securityMiningController.viewForSession(exec.agent.id)))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'security_mining_run',
    description: 'Apply one typed step of the fixed mining-v2 lifecycle to this Session project. Actions: acquire; run-analyzer; run-extension for a locked slot; run-dynamic-validation; propose-finding with complete evidence; complete-analysis; complete-validation; review-findings; complete-machine-review. Read security_mining_scope first for current revision, catalogs, locked extensions, run IDs, and review batch IDs. Human signoff is intentionally unavailable to the model.',
    parameters: {
      action: {
        type: 'object',
        required: true,
        additionalProperties: true,
        properties: {
          kind: {
            type: 'string',
            required: true,
            enum: [
              'acquire',
              'run-analyzer',
              'run-extension',
              'run-dynamic-validation',
              'propose-finding',
              'complete-analysis',
              'complete-validation',
              'review-findings',
              'complete-machine-review',
            ],
          },
        },
      },
    },
    output,
    execute: async (args, exec) => {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('security_mining_run requires a calling Agent Session')
      }
      const parsed = actionSchema.safeParse(args.action)
      if (!parsed.success) {
        throw new ToolArgsError(parsed.error.issues.map(issue => `${issue.path.join('.') || 'action'}: ${issue.message}`))
      }
      const action = parsed.data
      const operationId = brandString<MiningSessionOperationId>(
        JSON.stringify(['security-mining-tool', exec.agent.id, exec.callId]),
      )
      return json(await ctx.securityMiningController.run({
        sessionId: exec.agent.id,
        operationId,
        action,
      }, exec.signal))
    },
  }))

  registerSnapshotTools(ctx, config, json)
}
