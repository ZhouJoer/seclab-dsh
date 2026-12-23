/** Durable creation receipts and Session bindings owned by the mining controller. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import {
  MINING_EXTENSION_SLOTS,
  type MiningExtensionId,
  type MiningProjectId,
} from '@deepseek-ai/dsh-security-mining/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type {
  CreateMiningSessionRequest,
  AdoptMiningSessionRequest,
  LegacyMiningOrigin,
  MiningSessionBinding,
  MiningSessionOperationId,
} from './types.ts'

const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local-directory'), path: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('git'), url: z.string().min(1), revision: z.string().min(1) }).strict(),
])

const extensionActivationSchema = z.object({
  id: z.string().min(1).transform(brandString<MiningExtensionId>),
  config: z.json(),
}).strict()

const extensionPlanEntrySchema = z.object({
  id: z.string().min(1).transform(brandString<MiningExtensionId>),
  version: z.string().min(1),
  title: z.string(),
  slot: z.enum(MINING_EXTENSION_SLOTS),
  dependencies: z.array(z.object({
    id: z.string().min(1).transform(brandString<MiningExtensionId>),
    version: z.string().min(1),
  }).strict()).readonly(),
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
  configDigest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()

const extensionPlanSchema = z.object({
  version: z.literal(1),
  entries: z.array(extensionPlanEntrySchema).readonly(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()

const legacyMiningOriginSchema: z.ZodType<LegacyMiningOrigin> = z.object({
  kind: z.literal('legacy-workbench-mining'),
  projectId: z.string().min(1).transform(value => brandString<LegacyMiningOrigin['projectId']>(value)),
}).strict()

const creationRequestSchema: z.ZodType<CreateMiningSessionRequest> = z.object({
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  title: z.string().min(1),
  objective: z.string().min(1),
  source: sourceSchema,
  origin: legacyMiningOriginSchema.exactOptional(),
  extensions: z.array(extensionActivationSchema).readonly().exactOptional(),
  workspaceId: z.string().min(1).transform(brandString<WorkspaceId>).exactOptional(),
  cwd: z.string().min(1).exactOptional(),
}).strict()

/** Durable state of one idempotent creation request. */
export interface StoredMiningSessionOperation {
  readonly operationId: MiningSessionOperationId
  readonly fingerprint: string
  readonly request: CreateMiningSessionRequest
  readonly sessionId: ReturnType<typeof SessionId>
  readonly projectId?: MiningProjectId
  readonly state: 'reserved' | 'bound'
  readonly createdAt: number
  readonly updatedAt: number
}

const operationSchema: z.ZodType<StoredMiningSessionOperation> = z.object({
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  request: creationRequestSchema,
  sessionId: z.string().min(1).transform(SessionId),
  projectId: z.string().min(1).transform(brandString<MiningProjectId>).exactOptional(),
  state: z.enum(['reserved', 'bound']),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict()

/** Durable state of one explicit early-project adoption request. */
export interface StoredMiningSessionAdoption {
  readonly operationId: MiningSessionOperationId
  readonly fingerprint: string
  readonly request: AdoptMiningSessionRequest
  readonly sessionId: ReturnType<typeof SessionId>
  readonly state: 'reserved' | 'bound'
  readonly createdAt: number
  readonly updatedAt: number
}

const adoptionRequestSchema: z.ZodType<AdoptMiningSessionRequest> = z.object({
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  projectId: z.string().min(1).transform(brandString<MiningProjectId>),
  objective: z.string().min(1),
  cwd: z.string().min(1).exactOptional(),
}).strict()

const adoptionSchema: z.ZodType<StoredMiningSessionAdoption> = z.object({
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  request: adoptionRequestSchema,
  sessionId: z.string().min(1).transform(SessionId),
  state: z.enum(['reserved', 'bound']),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict()

/** Schema used by storage and Session-log projection readers. */
export const miningSessionBindingSchema: z.ZodType<MiningSessionBinding> = z.object({
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  sessionId: z.string().min(1).transform(SessionId),
  projectId: z.string().min(1).transform(brandString<MiningProjectId>),
  title: z.string().min(1),
  objective: z.string().min(1),
  source: sourceSchema,
  origin: legacyMiningOriginSchema.exactOptional(),
  extensionPlan: extensionPlanSchema,
  boundAt: z.number().int().nonnegative(),
}).strict()

/** Version-three journal of product-level mining Session ownership. */
export const miningSessionDomain = defineDomain({
  name: 'security_mining_sessions',
  version: 3,
  compatibleVersions: [1, 2],
  tables: {
    operations: domainTable<MiningSessionOperationId, StoredMiningSessionOperation>(operationSchema),
    adoptions: domainTable<MiningSessionOperationId, StoredMiningSessionAdoption>(adoptionSchema),
    bindings: domainTable<ReturnType<typeof SessionId>, MiningSessionBinding>(miningSessionBindingSchema),
  },
})
