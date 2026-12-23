/** Session-log binding record and pure projection for mining-v2 Sessions. */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { MiningProjectId } from '@deepseek-ai/dsh-security-mining/types'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { miningSessionBindingSchema } from './domain.ts'
import type { MiningSessionBinding, MiningSessionOperationId } from './types.ts'

/** Plugin-record identity written after durable Session ownership commits. */
export const MINING_PROJECT_BOUND_RECORD = 'plugin:security-mining-controller/project-bound'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Complete mining project ownership facts for this dedicated Session. */
    'plugin:security-mining-controller/project-bound': MiningSessionBinding
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Initial project objective correlated with the idempotent binding operation. */
    'security-mining-objective': {
      readonly kind: 'security-mining-objective'
      readonly operationId: MiningSessionOperationId
      readonly projectId: import('@deepseek-ai/dsh-security-mining/types').MiningProjectId
    }
  }
}

/** Browser projection of a Session's mining ownership. */
export interface MiningSessionProjectionValue {
  readonly projectId: MiningSessionBinding['projectId']
  readonly title: string
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Mining project owned by this dedicated Session, or null for ordinary Sessions. */
    securityMiningProject: MiningSessionProjectionValue | null
  }
}

/** Host projection state retaining the validated complete binding. */
export interface MiningSessionProjectionState {
  readonly owner: string
  readonly binding: MiningSessionBinding | null
  readonly objectiveOperationIds: readonly MiningSessionOperationId[]
  readonly view: MiningSessionProjectionValue | null
}

const viewSchema: z.ZodType<MiningSessionProjectionValue> = z.object({
  projectId: z.string().min(1).transform(brandString<MiningProjectId>),
  title: z.string().min(1),
}).strict()

const stateSchema: z.ZodType<MiningSessionProjectionState> = z.object({
  owner: z.string().min(1),
  binding: miningSessionBindingSchema.nullable(),
  objectiveOperationIds: z.array(z.string().min(1).transform(brandString<MiningSessionOperationId>)),
  view: viewSchema.nullable(),
}).strict()

const objectiveSourceSchema = z.object({
  kind: z.literal('security-mining-objective'),
  operationId: z.string().min(1).transform(brandString<MiningSessionOperationId>),
  projectId: z.string().min(1).transform(brandString<MiningProjectId>),
}).strict()

/**
 * Fold the latest valid binding record for the Session that owns the log.
 * Unrelated and invalid restored records preserve the previous state reference.
 */
export const miningSessionProjection = {
  key: 'securityMiningProject',
  stateVersion: 1,
  stateSchema,
  init: (header: SessionHeader, _inheritedEventCount: SessionLogOffset): MiningSessionProjectionState => ({
    owner: header.id,
    binding: null,
    objectiveOperationIds: [],
    view: null,
  }),
  apply: (state: MiningSessionProjectionState, event: SessionEvent): MiningSessionProjectionState => {
    const record = pluginRecordOf(event)
    if (record?.type === MINING_PROJECT_BOUND_RECORD) {
      const parsed = miningSessionBindingSchema.safeParse(record.data)
      if (!parsed.success || parsed.data.sessionId !== state.owner) return state
      if (state.binding?.projectId === parsed.data.projectId
        && state.binding.operationId === parsed.data.operationId) return state
      const view = { projectId: parsed.data.projectId, title: parsed.data.title }
      return { ...state, binding: parsed.data, view }
    }
    if (event.type !== 'user/message') return state
    const objective = objectiveSourceSchema.safeParse(event.data.source)
    if (!objective.success || state.objectiveOperationIds.includes(objective.data.operationId)) return state
    return { ...state, objectiveOperationIds: [...state.objectiveOperationIds, objective.data.operationId] }
  },
  wire: {
    viewSchema: viewSchema.nullable(),
    view: state => state.view,
  },
} satisfies ProjectionDefinition<'securityMiningProject', MiningSessionProjectionState>
