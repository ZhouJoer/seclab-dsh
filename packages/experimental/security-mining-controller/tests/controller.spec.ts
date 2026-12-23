/** Product-level creation binds one deterministic Session and queues one objective. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type {
  MiningOperationId,
  MiningProject,
  MiningProjectId,
} from '@deepseek-ai/dsh-security-mining'
import { SessionId, type SessionId as SessionIdType } from '@deepseek-ai/dsh-session'
import SessionStore, { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import {
  createLiveSession,
  MemorySessionDataService,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import SecurityMiningController, {
  type LegacyMiningProjectId,
  type MiningSessionOperationId,
} from '../src/index.ts'
import { MINING_PROJECT_BOUND_RECORD } from '../src/projection.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('SecurityMiningController', () => {
  it('reconciles an exact create retry without replacing the Session or duplicating records', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Storage)
    ctx.storage.backend.register('memory', new MemoryStorageBackend())
    const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
    ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TypertRegistry)

    const projects = new Map<MiningProjectId, MiningProject>()
    const createProject = vi.fn((request: { operationId: MiningOperationId; title: string; source: MiningProject['source'] }) => {
      const id = brandString<MiningProjectId>('mining_controller_test')
      const project: MiningProject = {
        id,
        title: request.title,
        source: request.source,
        mode: 'full',
        checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
        lifecycleVersion: 3,
        extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
        revision: 1,
        state: { kind: 'draft' },
        createdAt: 1,
        updatedAt: 1,
      }
      projects.set(id, project)
      return Promise.resolve(project)
    })
    ctx.provide('securityMining', {
      createProject,
      extensionCatalog: () => [],
      analyzers: () => [],
      dynamicValidators: () => [],
      reviewWorkerCatalog: () => [],
      project: (id: MiningProjectId) => projects.get(id),
      projects: () => [...projects.values()],
      findings: () => [],
      analyzerRuns: () => [],
      dynamicValidationRuns: () => [],
      stageRuns: () => [],
      reviewBatches: () => [],
    } as never)
    ctx.provide('remoteAccess', { allows: () => true } as never)

    const agents = new Map<SessionIdType, Agent>()
    const restrictedAgents = new WeakSet<Agent>()
    const fixedTools = [
      { name: 'security_mining_scope' },
      { name: 'security_mining_run' },
      { name: 'security_mining_snapshot' },
      { name: 'security_mining_read' },
      { name: 'security_mining_glob' },
      { name: 'security_mining_search' },
    ]
    const inheritedTools = [{ name: 'security_mining_process' }, { name: 'bash' }]
    ctx.provide('agents', { list: () => [...agents.values()] } as never)
    ctx.provide('agentPresets', { composedPreset: () => 'security-mining' } as never)
    ctx.provide('tools', {
      getAll: (agent: Agent) => restrictedAgents.has(agent) ? fixedTools : [...fixedTools, ...inheritedTools],
    } as never)
    const workspaceId = brandString<WorkspaceId>('controller-workspace')
    const attachSession = vi.fn(async (_sessionId: SessionIdType) => {})
    const workspace = { id: workspaceId, path: process.cwd(), sessionIds: [], attachSession }
    ctx.provide('workspaceRegistry', {
      get: (id: WorkspaceId) => id === workspaceId ? workspace : undefined,
    } as never)
    let reuseGuard: ((sessionId: SessionIdType) => boolean) | undefined
    const createSession = vi.fn(async (request: {
      sessionId?: SessionIdType
      workspaceId?: WorkspaceId
      cwd?: string
      agentPreset?: string
    }) => {
      const sessionId = request.sessionId ?? SessionId('unexpected')
      const session = await createLiveSession(ctx, {
        id: sessionId, meta: { cwd: request.cwd ?? process.cwd() },
      })
      const restrict = vi.fn((filter: { allow?: readonly string[] }) => {
        expect(filter).toEqual({ allow: [] })
        restrictedAgents.add(agent)
      })
      const agent: Agent = {
        id: sessionId,
        session,
        ctx: { tools: { restrict } },
        followup(message: UserMessage) {
          session.append('user/message', message, { surfaceOp: 'append' })
        },
      } as never
      agents.set(sessionId, agent)
      if (request.workspaceId !== undefined) await attachSession(sessionId)
      return { sessionId, agentPreset: request.agentPreset }
    })
    ctx.provide('sessionController', {
      resolveAgent: (sessionId: SessionIdType) => {
        const agent = agents.get(sessionId)
        return Promise.resolve(agent === undefined
          ? { error: new RemoteError('session/not-found', 'not found', { sessionId }) }
          : { agent })
      },
      create: createSession,
      registerReuseGuard: (guard: (sessionId: SessionIdType) => boolean) => {
        reuseGuard = guard
        return () => { reuseGuard = undefined }
      },
    } as never)

    const fiber = await ctx.plugin(SecurityMiningController)
    await fiber.await()
    const operationId = brandString<MiningSessionOperationId>('controller-create')
    const request = {
      operationId,
      title: 'Controller test',
      objective: 'Find major vulnerabilities.',
      source: { kind: 'local-directory' as const, path: process.cwd() },
      origin: { kind: 'legacy-workbench-mining' as const,
        projectId: brandString<LegacyMiningProjectId>('legacy-project') },
      workspaceId,
    }
    const first = await ctx.securityMiningController.create(request)
    const retry = await ctx.securityMiningController.create(request)

    expect(retry).toEqual(first)
    expect(first.binding.origin).toEqual(request.origin)
    expect(createSession).toHaveBeenCalledTimes(1)
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: first.binding.sessionId,
      workspaceId,
      agentPreset: 'security-mining',
    }))
    expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty('cwd')
    expect(attachSession).toHaveBeenCalledTimes(2)
    expect(createProject).toHaveBeenCalledTimes(2)
    expect(ctx.tools.getAll(agents.get(first.binding.sessionId)).map(tool => tool.name))
      .toEqual([
        'security_mining_scope',
        'security_mining_run',
        'security_mining_snapshot',
        'security_mining_read',
        'security_mining_glob',
        'security_mining_search',
      ])
    expect(reuseGuard?.(first.binding.sessionId)).toBe(false)
    const events = agents.get(first.binding.sessionId)!.session.snapshotEvents()
    expect(events.filter(event => pluginRecordOf(event)?.type === MINING_PROJECT_BOUND_RECORD)).toHaveLength(1)
    expect(events.filter(event => event.type === 'user/message'
      && event.data.source.kind === 'security-mining-objective')).toHaveLength(1)
    expect(ctx.sessionProjections.getProjections(agents.get(first.binding.sessionId)!.session)
      .values.securityMiningProject).toEqual({
      projectId: first.project.id,
      title: first.project.title,
    })

    const early: MiningProject = { ...projectFixture('early-project'), title: 'Early v2 project' }
    projects.set(early.id, early)
    expect(ctx.securityMiningController.unbound({}).items.map(project => project.id)).toContain(early.id)
    const adoption = {
      operationId: brandString<MiningSessionOperationId>('adopt-early-project'),
      projectId: early.id,
      objective: 'Continue the early v2 project in a dedicated Session.',
      cwd: process.cwd(),
    }
    const adopted = await ctx.securityMiningController.adopt(adoption)
    expect(await ctx.securityMiningController.adopt(adoption)).toEqual(adopted)
    expect(adopted.project).toEqual(early)
    expect(adopted.binding).toMatchObject({ projectId: early.id, objective: adoption.objective })
    expect(ctx.securityMiningController.unbound({}).items).toEqual([])
    expect(createSession).toHaveBeenCalledTimes(2)
  })
})

function projectFixture(id: string): MiningProject {
  return {
    id: brandString<MiningProjectId>(id),
    title: id,
    source: { kind: 'local-directory', path: process.cwd() },
    mode: 'full',
    checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
    lifecycleVersion: 3,
    extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
    revision: 1,
    state: { kind: 'draft' },
    createdAt: 1,
    updatedAt: 1,
  }
}
