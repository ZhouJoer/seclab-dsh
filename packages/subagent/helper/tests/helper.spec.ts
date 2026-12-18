import { onTestFinished } from 'vitest'
import { MemorySessionDataService, createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId, ReasoningEffortId, createUserMessage } from '@deepseek-ai/dsh-llm'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import type { PostToolDecision } from '@deepseek-ai/dsh-tools'
import { defineContentToolFixture, executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import Helper, { type ApiConsultationOptions } from '../src/index.ts'
import { helperProjection } from '../src/projection.ts'
import type { ConsultationId, HelperState } from '../src/types.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })

async function setup(script: ConstructorParameters<typeof MockAdapter>[0], enabled = true, effort = 'high', backend: 'api' | 'codex' = 'api', apiReadSteps = 12) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(SubagentRuntime)
  const adapter = new MockAdapter(script, { efforts: [{ id: ReasoningEffortId('high'), name: 'High' }] })
  ctx.llm.registerAdapter(['mock'], adapter)
  const helper = await ctx.plugin(Helper, { enabled, backend, apiReadSteps, provider: 'mock', model: 'expert', reasoningEffort: effort })
  const parent = await ctx.agentLoop.create(SessionId('parent'), { provider: 'mock', model: 'flash' }, { cwd: process.cwd() })
  const invoke = (signal = new AbortController().signal, callId = ToolCallId('helper-1')) => executeToolFixture(parent.ctx, { name: 'advisor',
    callId, arguments: { reason: 'uncertain', question: 'Inspect evidence', attempts: 'read logs', context: 'README.md' }, agent: parent, signal })
  return { ctx, parent, adapter, invoke, helper }
}

describe('Helper consultations', () => {
  it('scopes task review to matching sessions and preserves the independent selection across Advisor changes', async () => {
    const { ctx, parent, adapter } = await setup([], false)
    const command = async (input: string) => (await ctx.commands.execute(parent, input, [], new AbortController().signal))?.result.kind
    expect(await command('/review-method combined')).toBe('error')
    expect(ctx.helper.state(parent).reviewMethod).toBeUndefined()
    const remove = ctx.helper.registerReviewer(agent => agent === parent)
    const second = await ctx.agentLoop.create(SessionId('other-task'), { provider: 'mock', model: 'flash' }, { cwd: process.cwd() })
    expect(ctx.helper.state(second).reviewMethod).toBeUndefined()
    expect(ctx.helper.state(parent)).toMatchObject({ enabled: false, reviewMethod: 'local' })
    expect(await command('/review-method unknown')).toBe('error')
    expect(await command('/advisor proactive')).toBe('success')
    expect(ctx.helper.state(parent)).toMatchObject({ mode: 'proactive', reviewMethod: 'local' })
    expect(await command('/review-method combined')).toBe('success')
    expect(ctx.helper.state(parent)).toMatchObject({ mode: 'proactive', reviewMethod: 'combined' })
    expect(await command('/advisor normal')).toBe('success')
    const previous = ctx.helper.state(parent)
    expect(previous).toMatchObject({ enabled: true, mode: 'normal', reviewMethod: 'combined' })
    await command('/review-method combined')
    expect(ctx.helper.state(parent)).toBe(previous)
    remove()
    expect(ctx.helper.state(parent).reviewMethod).toBeUndefined()
    expect(await command('/review-method local')).toBe('error')
    ctx.effect(() => ctx.helper.registerReviewer(() => true))
    expect(ctx.helper.state(parent).reviewMethod).toBe('combined')
    expect(ctx.helper.state(second).reviewMethod).toBe('local')
    expect(adapter.requests).toHaveLength(0)
  })

  it.each(['model', 'combined'])('allows only tool-free %s reviews independently of the Advisor tool', async (method) => {
    const { ctx, adapter, parent } = await setup([textResponse('Checked')], false)
    const remove = ctx.helper.registerReviewer(() => true)
    const signal = new AbortController().signal
    const question = { reason: 'Inspect a dependency', question: 'Is it supported?' }
    const options: ApiConsultationOptions = { provider: 'mock', model: 'review', reasoningEffort: '', maxTokens: 128, toolAccess: 'read-only' }
    const id = brandString<ConsultationId>('task-review')
    const review = () => ctx.helper.consultForReview(question, parent, signal, id, options)
    expect(review).toThrow('Select model or combined')
    await ctx.commands.execute(parent, '/review-method ' + method, [], signal)
    expect(parent.ctx.tools.get('advisor', parent)).toBeUndefined()
    expect(() => ctx.helper.consultAutomatically(question, parent, signal, id, options)).toThrow('requires proactive mode')
    parent.ctx.tools.register(defineContentToolFixture({ name: 'read', description: 'Read a file', parameters: {},
      execute: async () => [{ type: 'text', text: 'Unexpected read' }] }))
    expect(await review()).toBe('Checked')
    expect(adapter.requests[0]?.tools ?? []).toEqual([])
    expect(ctx.helper.state(parent)).toMatchObject({ enabled: false, reviewMethod: method, calls: [
      { status: 'completed', model: 'review', answer: 'Checked' },
    ] })
    remove()
    expect(review).toThrow('Select model or combined')
    expect(adapter.requests).toHaveLength(1)
    expect(ctx.agents.list()).toEqual([parent])
  })

  it('restores review choices across policy events and resets paid review on an inherited seed', async () => {
    const fixtureCtx = new Context()
    onTestFinished(() => fixtureCtx.fiber.dispose())
    await fixtureCtx.plugin(MemorySessionDataService)
    const session = await createUnpublishedSession(fixtureCtx, { id: SessionId('review-choice') })
    session.append('helper/policy', { enabled: true, mode: 'normal', reviewMethod: 'model' })
    const selected = session.snapshotEvents().reduce<HelperState>(helperProjection.apply, helperProjection.init())
    const checkpoint = helperProjection.stateSchema.parse(JSON.parse(JSON.stringify(selected)))
    session.append('helper/policy', { enabled: false })
    const events = session.snapshotEvents()
    const resumed = events.slice(1).reduce<HelperState>(helperProjection.apply, checkpoint)
    expect(resumed).toEqual(events.reduce<HelperState>(helperProjection.apply, helperProjection.init()))
    expect(resumed).toMatchObject({ enabled: false, mode: 'normal', reviewMethod: 'model' })
    session.append('session/end-seed', { inherited: true })
    expect(session.snapshotEvents().reduce<HelperState>(helperProjection.apply, helperProjection.init()).reviewMethod).toBeUndefined()
  })

  it('preserves manual concurrency while refusing an overlapping automatic consultation', async () => {
    const { ctx, parent, invoke } = await setup(['hang', textResponse('second advice')])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    const started = Promise.withResolvers<undefined>()
    ctx.on('session/event', (session, event) => {
      if (session.header.parentSession === parent.id && event.type === 'request/header') started.resolve(undefined)
    })
    const abort = new AbortController()
    const pending = invoke(abort.signal)
    try {
      await started.promise
      await expect(ctx.helper.consultAutomatically({ reason: 'stalled', question: 'Inspect.' }, parent,
        abort.signal, brandString<ConsultationId>('automatic-overlap'))).rejects.toThrow('already running')
      const second = await invoke(new AbortController().signal, ToolCallId('helper-2'))
      expect(second.isError).not.toBe(true)
      expect(second.content).toEqual([{ type: 'text', text: 'second advice' }])
      expect(ctx.helper.state(parent).calls.map(call => call.status)).toEqual(['running', 'completed'])
    } finally {
      abort.abort()
      await pending
    }
    expect(ctx.agents.list()).toHaveLength(1)
  })

  it('starts disabled and persists session overrides independently of model defaults', async () => {
    const { ctx, parent, helper } = await setup([], false)
    parent.ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'probe', parameters: {},
      execute: async () => [{ type: 'text', text: 'NO_PROGRESS' }] }))
    const probe = () => executeToolFixture(parent.ctx, { name: 'probe', callId: ToolCallId('probe'),
      arguments: {}, agent: parent, signal: new AbortController().signal })
    expect(parent.ctx.tools.get('advisor', parent)).toBeUndefined()
    expect((await probe()).content).toEqual([{ type: 'text', text: 'NO_PROGRESS' }])
    await ctx.commands.execute(parent, '/helper on', [], new AbortController().signal)
    expect(parent.ctx.tools.get('advisor', parent)).toBeDefined()
    expect((await probe()).additionalContexts).toBeUndefined()
    expect(ctx.helper.state(parent).mode).toBe('normal')
    const normalDescription = parent.ctx.tools.get('advisor', parent)?.description
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    expect(ctx.helper.state(parent).mode).toBe('proactive')
    expect(parent.ctx.tools.get('advisor', parent)?.description).not.toBe(normalDescription)
    const reminded = await probe()
    expect(reminded.content).toEqual([{ type: 'text', text: 'NO_PROGRESS' }])
    expect(reminded.additionalContexts).toBeUndefined()
    expect(parent.ctx.tools.get('advisor', parent)?.description).toContain('smallest executable check')
    expect(parent.ctx.tools.get('advisor', parent)?.description).not.toContain('roughly three')
    expect((await probe()).additionalContexts).toBeUndefined()
    await ctx.commands.execute(parent, '/advisor normal', [], new AbortController().signal)
    expect((await probe()).additionalContexts).toBeUndefined()
    expect(parent.ctx.tools.get('advisor', parent)?.description).toBe(normalDescription)
    await ctx.commands.execute(parent, '/advisor off', [], new AbortController().signal)
    expect(parent.ctx.tools.get('advisor', parent)).toBeUndefined()
    expect((await probe()).additionalContexts).toBeUndefined()
    expect(ctx.helper.state(parent).enabled).toBe(false)
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    expect((await probe()).additionalContexts).toBeUndefined()
    await helper.dispose()
    expect(parent.ctx.tools.get('advisor', parent)).toBeUndefined()
    expect((await probe()).additionalContexts).toBeUndefined()
  })

  it('does not turn reconnaissance tool activity into advice or consultation reminders', async () => {
    const { ctx, parent } = await setup([
      toolCallResponse('read-one', 'probe', {}), toolCallResponse('read-two', 'probe', {}), textResponse('Partial observation'),
      toolCallResponse('read-three', 'probe', {}), textResponse('Next observation'),
    ])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    parent.ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'Read one observation', parameters: {},
      execute: async () => [{ type: 'text', text: 'Observation' }] }))
    const ask = () => { parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Inspect another observation' }], source: { kind: 'user' } })) }
    const reminders = () => parent.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'helper-checkpoint')
    ask()
    await parent.whenIdle()
    expect(reminders()).toHaveLength(0)
    ask()
    await parent.whenIdle()
    expect(reminders()).toHaveLength(0)
    expect(ctx.helper.state(parent).calls).toEqual([])
  })

  it('uses a fresh high-effort expert, records usage and disposes the child', async () => {
    const { ctx, parent, adapter, invoke } = await setup([textResponse('expert advice')])
    const result = await invoke()
    expect(result.isError).not.toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: 'expert advice' }])
    expect(result.additionalContexts).toBeUndefined()
    expect(adapter.requests[0]).toMatchObject({ model: 'expert', reasoningEffort: 'high' })
    expect(ctx.agents.list()).toHaveLength(1)
    expect(ctx.helper.state(parent).calls).toEqual([
      expect.objectContaining({ status: 'completed', model: 'expert', reasoningEffort: 'high', backend: 'api',
        usage: { inputTokens: 10, outputTokens: 13 } }),
    ])
  })

  it('uses a bounded automatic API route without changing the saved Codex adviser', async () => {
    const { ctx, parent, invoke } = await setup([textResponse('PARENT_ONLY_ANALYSIS')], true, 'high', 'codex')
    ctx.effect(() => ctx.subagents.registerProvider({ name: 'helper-codex', inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: false },
      start: async () => ({ id: SessionId('manual-codex'),
        result: Promise.resolve({ output: [{ type: 'text', text: 'Manual Codex advice' }], structured: undefined, stopReason: 'completed' }),
        dispose: async () => {},
      }),
    }))
    const review = new MockAdapter([textResponse('Review advice')], { efforts: [{ id: ReasoningEffortId('high'), name: 'High' }] })
    ctx.llm.registerAdapter(['review'], review)
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'PARENT_ONLY_TASK' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    const settings = ctx.helper.settings()
    const childHeaders: object[] = []
    ctx.on('session/event', (session, event) => {
      if (session.header.parentSession === parent.id && event.type === 'request/header') childHeaders.push(event.data.header.config)
    })
    const options: ApiConsultationOptions = { provider: 'review', model: 'fresh-flash', reasoningEffort: 'high', maxTokens: 384, toolAccess: 'none' }
    const answer = await ctx.helper.consultAutomatically({ reason: 'Direction review', question: 'Inspect the observation.', context: 'RAW_OBSERVATION' },
      parent, new AbortController().signal, brandString<ConsultationId>('automatic-route'), options)
    expect(answer).toBe('Review advice')
    expect(review.requests[0]).toMatchObject({ provider: 'review', model: 'fresh-flash', reasoningEffort: 'high', maxTokens: 384 })
    expect(review.requests[0]?.tools ?? []).toEqual([])
    expect(JSON.stringify(review.requests[0]?.messages)).toContain('RAW_OBSERVATION')
    expect(JSON.stringify(review.requests[0]?.messages)).not.toContain('PARENT_ONLY')
    expect(childHeaders).toEqual([expect.objectContaining({ provider: 'review', model: 'fresh-flash', maxTokens: 384 })])
    expect(ctx.helper.settings()).toEqual(settings)
    const helperState = ctx.helper.state(parent)
    expect(helperState).toMatchObject({ enabled: true, mode: 'proactive', calls: [
      { backend: 'api', model: 'fresh-flash', reasoningEffort: 'high', status: 'completed',
        usage: { inputTokens: 10, outputTokens: 13 } },
    ] })
    expect(helperState?.calls[0]?.childSessionId).toEqual(expect.any(String))
    expect((await invoke()).content).toEqual([{ type: 'text', text: 'Manual Codex advice' }])
    expect(ctx.agents.list()).toHaveLength(1)
  })

  it('hides and denies even child-local read tools when an automatic call has no tool access', async () => {
    const { ctx, parent, adapter } = await setup([
      toolCallResponse('hidden-read', 'read', {}), textResponse('Only supplied evidence'),
    ])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    parent.options.reasoningEffort = ReasoningEffortId('high')
    let reads = 0
    const read = () => defineContentToolFixture({ name: 'read', description: 'Read evidence', parameters: {},
      execute: async () => { reads++; return [{ type: 'text', text: 'Extra evidence' }] } })
    parent.ctx.tools.register(read())
    ctx.on('agent/created', ({ agent }) => {
      if (agent.session.header.parentSession === parent.id) agent.ctx.tools.register(read())
    }, { prepend: true })
    await ctx.helper.consultAutomatically({ reason: 'Review', question: 'Use supplied evidence only.' }, parent,
      new AbortController().signal, brandString<ConsultationId>('automatic-no-tools'),
      { provider: 'mock', model: 'review', reasoningEffort: '', maxTokens: 96, toolAccess: 'none' })
    expect(reads).toBe(0)
    expect(adapter.requests).toHaveLength(2)
    for (const request of adapter.requests) {
      expect(request.tools ?? []).toEqual([])
      expect(request.reasoningEffort).toBeUndefined()
      expect(request.maxTokens).toBe(96)
    }
    expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('unknown tool \\"read\\"')
    expect(ctx.agents.list()).toHaveLength(1)
  })

  it.each([false, true])('keeps read-only automatic calls available with explicit options=%s', async (explicit) => {
    const { ctx, parent, adapter } = await setup([
      toolCallResponse('read-evidence', 'read', {}), textResponse('Evidence checked'),
    ])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    let reads = 0
    ctx.tools.register(defineContentToolFixture({ name: 'read', description: 'Read evidence', parameters: {},
      execute: async () => { reads++; return [{ type: 'text', text: 'Original observation' }] } }))
    const options: ApiConsultationOptions | undefined = explicit
      ? { provider: 'mock', model: 'review', reasoningEffort: 'high', maxTokens: 256, toolAccess: 'read-only' }
      : undefined
    expect(await ctx.helper.consultAutomatically({ reason: 'Review', question: 'Inspect the evidence.' }, parent,
      new AbortController().signal, brandString<ConsultationId>('automatic-read-only'), options)).toBe('Evidence checked')
    expect(reads).toBe(1)
    expect(adapter.requests[0]?.tools?.map(tool => tool.name)).toEqual(['read'])
    expect(adapter.requests[0]?.model).toBe(explicit ? 'review' : 'expert')
    expect(adapter.requests[0]?.maxTokens).toBe(explicit ? 256 : 32768)
    expect(ctx.agents.list()).toHaveLength(1)
  })

  it('keeps enabled and proactive policy requirements when automatic API options are supplied', async () => {
    const { ctx, parent, adapter } = await setup([])
    const options: ApiConsultationOptions = { provider: 'mock', model: 'review', reasoningEffort: '', maxTokens: 128, toolAccess: 'none' }
    const call = () => ctx.helper.consultAutomatically({ reason: 'Review', question: 'Inspect.' }, parent,
      new AbortController().signal, brandString<ConsultationId>('automatic-policy'), options)
    expect(call).toThrow('requires proactive mode')
    parent.session.append('helper/policy', { enabled: false, mode: 'proactive' })
    await expect(call()).rejects.toThrow('disabled')
    expect(adapter.requests).toEqual([])
    expect(ctx.helper.state(parent).calls).toEqual([])
  })

  it('preserves downstream feedback and context without adding a consultation reminder', async () => {
    const { ctx, parent } = await setup([])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    parent.ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'probe', parameters: {},
      execute: async () => [{ type: 'text', text: 'raw result' }] }))
    const context = createUserMessage({ content: [{ type: 'text', text: 'additional evidence' }], source: { kind: 'user' } })
    ctx.on('tools/post-execute', async (_exec, _result, next): Promise<PostToolDecision> => {
      const decision = await next()
      return { ...decision, kind: 'block', feedback: [{ type: 'text', text: 'needs correction' }],
        additionalContexts: [...decision.additionalContexts ?? [], context] }
    })
    const result = await executeToolFixture(parent.ctx, { name: 'probe', callId: ToolCallId('probe'),
      arguments: {}, agent: parent, signal: new AbortController().signal })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: 'needs correction' }])
    expect(result.additionalContexts).toHaveLength(1)
    expect(result.additionalContexts).toContainEqual(context)
    expect(result.additionalContexts?.filter(message => message.source.kind === 'helper-checkpoint')).toHaveLength(0)
  })

  it('denies writes and recursive delegation even when the adviser requests hidden tools', async () => {
    const { ctx, parent, adapter, invoke } = await setup([
      toolCallResponse('write-1', 'write', { path: 'file', content: 'bad' }),
      toolCallResponse('recursive-1', 'advisor', { reason: 'recursive', question: 'more' }),
      textResponse('read only advice'),
    ])
    await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
    let writes = 0
    parent.ctx.tools.register(defineContentToolFixture({ name: 'write', description: 'write', parameters: {},
      execute: async () => { writes++; return [] } }))
    await invoke()
    expect(writes).toBe(0)
    expect(adapter.requests).toHaveLength(3)
    expect(adapter.requests.flatMap(request => request.messages)
      .some(message => message.source?.kind === 'helper-checkpoint')).toBe(false)
    expect(adapter.requests[0]?.tools?.some(tool => tool.name === 'write' || tool.name === 'advisor' || tool.name === 'run_code')).not.toBe(true)
  })

  it('reports unsupported effort without issuing inference', async () => {
    const { ctx, parent, adapter, invoke } = await setup([], true, 'ultra')
    const result = await invoke()
    expect(result.isError).toBe(true)
    expect(adapter.requests).toHaveLength(0)
    expect(ctx.helper.state(parent).calls[0]?.status).toBe('error')
  })

  it.each(['manual', 'automatic'])('finishes %s consultations when the saved API read allowance ends', async (mode) => {
    const { ctx, parent, adapter, invoke } = await setup([
      toolCallResponse('read-one', 'read', {}), textResponse('The observation conflicts with the earlier assumption.'),
    ], true, 'high', 'api', 1)
    ctx.tools.register(defineContentToolFixture({ name: 'read', description: 'Read evidence', parameters: {},
      execute: async () => [{ type: 'text', text: 'observed evidence' }] }))
    if (mode === 'automatic') {
      await ctx.commands.execute(parent, '/advisor proactive', [], new AbortController().signal)
      const advice = await ctx.helper.consultAutomatically({ reason: 'Repeated attempts', question: 'What is missing?' },
        parent, new AbortController().signal, brandString<ConsultationId>('read-allowance'))
      expect(advice).toBe('The observation conflicts with the earlier assumption.')
    } else {
      const result = await invoke()
      expect(result.isError).not.toBe(true)
      expect(result.content).toEqual([{ type: 'text', text: 'The observation conflicts with the earlier assumption.' }])
    }
    expect(adapter.requests[0]?.tools?.map(tool => tool.name)).toContain('read')
    expect(adapter.requests[1]?.tools ?? []).toEqual([])
    expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('observed evidence')
    expect(adapter.requests[1]?.messages.at(-1)?.source?.kind).toBe('helper-checkpoint')
    expect(ctx.helper.state(parent).calls[0]?.status).toBe('completed')
  })

  it('records the same terminal mode in the named catalog row and the consultation', async () => {
    const { ctx, parent, invoke } = await setup([textResponse('answer')])
    const modes = new Map<string, string>()
    ctx.on('session/event', (session, event) => {
      if (event.type === 'subagent/descriptor' && session.header.parentSession === parent.id)
        modes.set(session.id, event.data.mode)
    })
    await invoke()
    const row = parent.session.snapshotEvents().find(event => event.type === 'subagent/catalog')
    expect(row?.data.mode).toBe('one-shot')
    expect(row?.data).toHaveProperty('name', expect.any(String))
    expect(row && modes.get(row.data.childId)).toBe('one-shot')
  })

  it('cancels an active consultation and releases its local agent', async () => {
    const { ctx, parent, invoke } = await setup(['hang'])
    const started = Promise.withResolvers<undefined>()
    ctx.on('session/event', (session, event) => {
      if (session.header.parentSession === parent.id && event.type === 'request/header') started.resolve(undefined)
    })
    const abort = new AbortController()
    const pending = invoke(abort.signal)
    await started.promise
    abort.abort()
    await pending
    expect(ctx.agents.list()).toHaveLength(1)
    expect(ctx.helper.state(parent).calls[0]?.status).toBe('aborted')
  })

  it('keeps statistics idempotent and marks an unfinished restored consultation interrupted', async () => {
    const state: HelperState = { enabled: true, mode: 'normal', calls: [] }
    const data = { callId: ToolCallId('call'), backend: 'codex' as const, model: 'expert', startedAt: 10, status: 'running' as const }
    const fixtureCtx = new Context()
    onTestFinished(() => fixtureCtx.fiber.dispose())
    await fixtureCtx.plugin(MemorySessionDataService)
    const session = await createUnpublishedSession(fixtureCtx, { id: SessionId('projection') })
    session.append('helper/start', data)
    session.append('helper/start', data)
    session.append('session/end-seed', {})
    let value = state
    for (const entry of session.snapshotEvents()) value = helperProjection.apply(value, entry)
    expect(value.calls).toHaveLength(1)
    expect(value.calls[0]?.status).toBe('interrupted')
  })

  it('restores the selected mode and reads earlier policies as normal mode', async () => {
    const fixtureCtx = new Context()
    onTestFinished(() => fixtureCtx.fiber.dispose())
    await fixtureCtx.plugin(MemorySessionDataService)
    const session = await createUnpublishedSession(fixtureCtx, { id: SessionId('restored-mode') })
    session.append('helper/policy', { enabled: true, mode: 'proactive' })
    let state: HelperState = helperProjection.init()
    for (const event of session.snapshotEvents()) state = helperProjection.apply(state, event)
    expect(state).toMatchObject({ enabled: true, mode: 'proactive' })
    session.append('helper/policy', { enabled: true })
    for (const event of session.snapshotEvents()) state = helperProjection.apply(state, event)
    expect(state).toMatchObject({ enabled: true, mode: 'normal' })
  })
})


it('links the native advisor thread to its parent call without adding model messages', async () => {
  const { ctx, parent, invoke } = await setup([], true, 'high', 'codex')
  ctx.effect(() => ctx.subagents.registerProvider({ name: 'helper-codex', inheritsParentContext: false,
    capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: false },
    start: async () => ({ id: SessionId('native-thread'),
      result: Promise.resolve({ output: [{ type: 'text', text: 'Inspect the observed input.' }], structured: undefined, stopReason: 'completed' }),
      dispose: async () => {},
    }),
  }))
  const before = parent.session.deriveMessages()
  expect((await invoke()).isError).not.toBe(true)
  const records = parent.session.snapshotEvents().filter(record => record?.type === 'helper/codex-trace')
  expect(records).toHaveLength(1)
  expect(records[0]?.data).toMatchObject({ callId: 'helper-1', childSessionId: 'native-thread' })
  expect(parent.session.deriveMessages()).toEqual(before)
})
