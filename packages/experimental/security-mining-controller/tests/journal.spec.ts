/** Durable creation reservation and binding convergence. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { MiningProjectId } from '@deepseek-ai/dsh-security-mining'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { MiningSessionJournal } from '../src/journal.ts'
import type { MiningSessionOperationId } from '../src/types.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

const operationId = (value: string): MiningSessionOperationId => brandString<MiningSessionOperationId>(value)
const projectId = (value: string): MiningProjectId => brandString<MiningProjectId>(value)
const workspaceId = (value: string): WorkspaceId => brandString<WorkspaceId>(value)

async function journal(pool = new MemoryMediaPool()): Promise<{ ctx: Context; journal: MiningSessionJournal; pool: MemoryMediaPool }> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const result = new MiningSessionJournal(ctx)
  await result.open()
  return { ctx, journal: result, pool }
}

describe('MiningSessionJournal', () => {
  it('reserves a deterministic Session and rejects operation reuse with different input', async () => {
    const { journal: store } = await journal()
    const request = {
      operationId: operationId('create-one'),
      title: 'One',
      objective: 'Review the selected source.',
      source: { kind: 'local-directory' as const, path: 'C:\\source' },
      extensions: [],
      cwd: 'C:\\source',
    }
    const first = await store.reserve(request, 10)
    const retry = await store.reserve(request, 20)
    expect(retry).toEqual(first)
    expect(first.sessionId).toMatch(/^mining_[0-9a-f]{24}$/)
    await expect(store.reserve({ ...request, title: 'Different' }, 30))
      .rejects.toMatchObject({ code: 'MINING_SESSION_OPERATION_REUSED' })
  })

  it('commits one binding idempotently and restores it after reopening the domain', async () => {
    const first = await journal()
    const operation = await first.journal.reserve({
      operationId: operationId('create-bound'),
      title: 'Bound',
      objective: 'Audit.',
      source: { kind: 'git', url: 'https://example.test/repo.git', revision: 'abc' },
      extensions: [],
      workspaceId: workspaceId('workspace-bound'),
    }, 10)
    const binding = {
      operationId: operation.operationId,
      sessionId: operation.sessionId,
      projectId: projectId('mining_bound'),
      title: operation.request.title,
      objective: operation.request.objective,
      source: operation.request.source,
      extensionPlan: { version: 1 as const, entries: [], digest: '0'.repeat(64) },
      boundAt: 11,
    }
    expect(await first.journal.bind(operation.operationId, binding, 12)).toEqual(binding)
    expect(await first.journal.bind(operation.operationId, binding, 13)).toEqual(binding)
    expect(first.journal.ownsSession(operation.sessionId)).toBe(true)
    await first.journal.close()

    const second = new MiningSessionJournal(first.ctx)
    await second.open()
    expect(second.binding(operation.sessionId)).toEqual(binding)
    expect(second.operation(operation.operationId)).toMatchObject({
      state: 'bound',
      projectId: binding.projectId,
    })
    await second.close()
  })

  it('refuses to bind one reserved Session to two projects', async () => {
    const { journal: store } = await journal()
    const operation = await store.reserve({
      operationId: operationId('create-conflict'),
      title: 'Conflict',
      objective: 'Audit.',
      source: { kind: 'local-directory', path: 'C:\\source' },
      extensions: [],
      cwd: 'C:\\source',
    }, 1)
    const binding = {
      operationId: operation.operationId,
      sessionId: operation.sessionId,
      projectId: projectId('mining_first'),
      title: operation.request.title,
      objective: operation.request.objective,
      source: operation.request.source,
      extensionPlan: { version: 1 as const, entries: [], digest: '1'.repeat(64) },
      boundAt: 2,
    }
    await store.bind(operation.operationId, binding, 2)
    await expect(store.bind(operation.operationId, { ...binding, projectId: projectId('mining_second') }, 3))
      .rejects.toMatchObject({ code: 'MINING_SESSION_BINDING_CONFLICT' })
  })
})
