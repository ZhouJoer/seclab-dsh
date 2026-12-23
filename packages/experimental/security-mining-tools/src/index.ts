/** Model-facing, Session-scoped commands for the fixed security mining v2 lifecycle. */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  MINING_EXTENSION_SLOTS,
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
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'

/** Cordis plugin name. */
export const name = 'security-mining-tools'
/** Services required by every tool. */
export const inject = ['securityMiningController', 'tools']

/** Model-result size policy. */
export interface Config {
  /** Maximum UTF-8 bytes returned by one mining tool call. */
  readonly maxResultBytes: number
}

/** Validated model-result size policy. */
export const Config: Schema<Config> = Schema.object({
  maxResultBytes: Schema.natural().min(1).default(262_144),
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
 * Register mining scope and command tools. The current Agent Session supplies project identity;
 * no model argument can select another project or perform human signoff.
 * @param ctx - Tool registry and mining Session controller.
 * @param config - Result byte limit.
 */
export function apply(ctx: Context, config: Config): void {
  const json = (value: unknown): JsonValue => {
    const text = JSON.stringify(value)
    if (Buffer.byteLength(text) > config.maxResultBytes) {
      throw new Error('Mining tool result exceeds maxResultBytes; request a narrower operation.')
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
      const action = actionSchema.parse(args.action)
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
}
