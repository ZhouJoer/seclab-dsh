/** Mining Session projection replay, checkpoint, delayed registration, and disposal behavior. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MiningProjectId } from '@deepseek-ai/dsh-security-mining'
import { SessionId, type Session, type SessionId as SessionIdType } from '@deepseek-ai/dsh-session'
import SessionStore, { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import {
  checkpointRowsOf,
  createLiveSession,
  MemorySessionDataService,
  restoreCheckpoint,
  type DecodedSessionLog,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import {
  MINING_PROJECT_BOUND_RECORD,
  miningSessionProjection,
} from '../src/projection.ts'
import type {
  MiningSessionBinding,
  MiningSessionOperationId,
} from '../src/types.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

const operationId = (value: string): MiningSessionOperationId => brandString<MiningSessionOperationId>(value)
const projectId = (value: string): MiningProjectId => brandString<MiningProjectId>(value)

function binding(sessionId: SessionIdType, suffix: string): MiningSessionBinding {
  return {
    operationId: operationId(`operation-${suffix}`),
    sessionId,
    projectId: projectId(`project-${suffix}`),
    title: `Project ${suffix}`,
    objective: `Review ${suffix}.`,
    source: { kind: 'local-directory', path: `C:\\source\\${suffix}` },
    extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
    boundAt: 10,
  }
}

async function harness(register: boolean): Promise<{ ctx: Context; session: Session }> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  if (register) await ctx.sessionProjections.register(miningSessionProjection)
  return { ctx, session: await createLiveSession(ctx, { id: SessionId('mining-projection') }) }
}

function logOf(session: Session): DecodedSessionLog {
  return {
    header: session.header,
    events: session.snapshotEvents(),
    inheritedEventCount: session.inheritedEventCount,
    eventState: 'shared-frozen',
  }
}

describe('mining Session projection', () => {
  it('folds a valid binding and preserves the state reference for unrelated or invalid records', async () => {
    const { ctx, session } = await harness(false)
    const handle = await ctx.sessionProjections.register(miningSessionProjection)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'one'))
    const state = handle.stateOf(session)
    expect(state.view).toEqual({ projectId: projectId('project-one'), title: 'Project one' })
    session.append('turn/start', { turn: 1 })
    expect(handle.stateOf(session)).toBe(state)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, { ...binding(session.id, 'bad'), title: '' })
    expect(handle.stateOf(session)).toBe(state)
  })

  it('folds records committed before registration', async () => {
    const { ctx, session } = await harness(false)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'late'))
    const handle = await ctx.sessionProjections.register(miningSessionProjection)
    expect(handle.stateOf(session).binding?.projectId).toBe(projectId('project-late'))
  })

  it('produces the same result from full replay and checkpoint plus suffix', async () => {
    const { ctx, session } = await harness(true)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'first'))
    const checkpoint = checkpointRowsOf(ctx, session)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'second'))
    const full = restoreCheckpoint(ctx, {}, logOf(session))
    const suffix = restoreCheckpoint(ctx, checkpoint, logOf(session))
    expect(suffix.snapshot.values.securityMiningProject).toEqual(full.snapshot.values.securityMiningProject)
    expect(suffix.checkpoint.securityMiningProject).toEqual(full.checkpoint.securityMiningProject)
  })

  it('removes the public key on disposal while a retained private reader keeps folding', async () => {
    const { ctx, session } = await harness(false)
    const handle = await ctx.sessionProjections.register(miningSessionProjection)
    const reader = handle.readerFor(session)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'before'))
    expect(reader().binding?.projectId).toBe(projectId('project-before'))
    await handle.dispose()
    expect('securityMiningProject' in ctx.sessionProjections.getProjections(session).values).toBe(false)
    appendPluginRecord(session, MINING_PROJECT_BOUND_RECORD, binding(session.id, 'after'))
    expect(reader().binding?.projectId).toBe(projectId('project-after'))
  })
})
