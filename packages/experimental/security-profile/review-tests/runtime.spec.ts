import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import Sessions, { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Llm, { createUserMessage, ReasoningEffortId, ToolCallId, type StreamChunk, type UserMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool, projectToolSchema } from '@deepseek-ai/dsh-tools'
import { ShellExecutor, type ShellExecRequest, type ShellExecSpec, type ShellExecution, type ShellRunResult } from '@deepseek-ai/dsh-shell'
import * as ToolPwsh from '@deepseek-ai/dsh-tool-pwsh'
import * as ShellEnv from '@deepseek-ai/dsh-shell-env'
import Fs from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subagents from '@deepseek-ai/dsh-subagent'
import Helper from '@deepseek-ai/dsh-helper'
import { MockAdapter, textResponse, toolCallResponse, maxTokensResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as Review from './review.mjs'
import * as ProfileReview from '../src/review.ts'
import { parseExclusionReview } from '../src/review/exclusion.mjs'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const artifacts = resolve('.artifacts/security-review')
const raw = 'ORIGINAL_DATA: sample=(2,4,6), excludedRows=unknown'
class AnalysisPhaseFixture extends Service {
  phase: 'exploring' | 'closing' | 'finalizing' = 'exploring'
  saves = 0
  deliveryGrants: UserMessage[] = []
  beforeView = async () => {}
  requirements?: { items: { key: string; checkId: string; required: boolean }[] }
  acceptedRows: { kind: string; value: object }[] = []
  objectiveSource?: { callId: string; items: { key: string; text: string }[] }
  assets: Array<{ id: string; engagementId: string; format: 'other'; inputSource: { kind: 'path'; path: string } }> = []
  objective = 'Count odd and even values in the complete supplied dataset.'
  constructor(ctx: Context) { super(ctx, 'securityWorkbench') }
  getAnalysisPhase() { return this.phase }
  stalledReviews = 0
  getStalledReviewCount() { return this.stalledReviews }
  prepareAnalysisDelivery(_agent: Agent, message: UserMessage) {
    if (this.phase === 'exploring' || this.deliveryGrants.length) return false
    this.deliveryGrants.push(message)
    return true
  }
  async view() {
    await this.beforeView()
    return { objectiveSource: this.objectiveSource, records: [{ kind: 'engagement', value: { objective: this.objective, requirements: this.requirements } },
      ...this.acceptedRows, ...this.assets.map(value => ({ kind: 'asset', value }))] }
  }
  async saveAnalysisCheckpoint() { return { committed: true, revision: ++this.saves } }
}
const shellResult = (overrides: Partial<ShellRunResult> = {}): ShellRunResult => ({ exitCode: 0, signal: null,
  timedOut: false, aborted: false, timeoutMs: 1000, stdout: { text: 'measured=3', truncated: false },
  stderr: { text: '', truncated: false }, ...overrides })
/** The real pwsh consumer runs over explicit executor outcomes, without host timing dependencies. */
class ShellFixture extends ShellExecutor {
  outcome = shellResult()
  requests: ShellExecSpec[] = []
  resolve(request: ShellExecRequest): ShellExecSpec {
    return { ...request, workdir: request.workdir ?? process.cwd(), timeoutMs: request.timeoutMs ?? 1000,
      onExpiry: request.onExpiry ?? 'kill', stdoutMaxBytes: request.stdoutMaxBytes ?? 1000, sandboxPolicy: request.sandboxPolicy }
  }
  async execute(spec: ShellExecSpec): Promise<ShellExecution> {
    this.requests.push(spec)
    const result = this.outcome
    return { status: 'completed', exitCode: result.exitCode, signal: result.signal, done: Promise.resolve(),
      result: () => Promise.resolve(result), readOutput: () => ({ delta: '', lossy: false }), kill: () => false,
      observed: { stdout: { readFrom: fromByte => ({ text: result.stdout.text, nextOffset: fromByte, lossy: false }) },
        stderr: { readFrom: fromByte => ({ text: result.stderr.text, nextOffset: fromByte, lossy: false }) } } }
  }
}
async function setup(script: ConstructorParameters<typeof MockAdapter>[0], overrides: Record<string, unknown> = {},
  reviewMethod: 'local' | 'model' | 'combined' = 'model', preset?: 'security' | 'standard', efforts = ['low', 'high', 'max']) {
  await mkdir(artifacts, { recursive: true })
  const root = await mkdtemp(join(artifacts, 'premise-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  cleanup.push(() => ctx.fiber.dispose())
  ctx.baseUrl = pathToFileURL(root).href + '/'
  if (preset) {
    // The profile also registers a worker for a separate preset.
    ctx.provide('securityMining', { registerReviewWorker: () => () => {} })
    ctx.provide('securityMiningController', { bindingForProject: () => { throw new Error('Unexpected mining request') } })
    ctx.provide('sessionController', { resolveAgent: () => { throw new Error('Unexpected mining session') } })
  }
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = { llm: Llm, sessions: Sessions, projections: Projections, 'system-prompt': SystemPrompt,
    tools: Tools, native: NativeRegistry, agents: Agents, fs: Fs, 'working-directory': WorkingDirectory, subagents: Subagents,
    helper: Helper, 'agent-loop': AgentLoop, presets: AgentPresets, direction: preset ? ProfileReview : Review, 'analysis-phase': AnalysisPhaseFixture,
    shell: ShellFixture, 'shell-env': ShellEnv, pwsh: ToolPwsh }
  for (const [key, module] of Object.entries(modules)) ctx.loader.builtins[key] = module
  const config = { ...preset ? {} : { workspace: root, provider: 'mock', model: 'flash-review' },
    checkTools: ['evaluate'], adoptionTools: ['evaluate', 'pwsh'], minConsultationIntervalMs: 0, ...preset ? {} : { recoveryEnabled: false },
    adoptionReviewEnabled: false, handoffReviewEnabled: false, ...overrides }
  const plain = ['llm', 'sessions', 'projections', 'system-prompt', 'tools', 'native', 'agents', 'fs', 'working-directory', 'subagents', 'shell', 'shell-env', 'pwsh']
  const yaml = plain.map(key => '- name: cordis:' + key).join('\n') + '\n'
    + '- name: cordis:helper\n  config: {enabled: true, mode: proactive, backend: api, provider: mock, model: manual-large, reasoningEffort: max}\n'
    + '- name: cordis:agent-loop\n  config: {agents: []}\n'
    + '- name: cordis:analysis-phase\n'
    + (preset ? `- name: cordis:presets\n  config: {default: ${preset}}\n` : '')
    + '- name: cordis:direction\n  config: ' + JSON.stringify(config) + '\n'
  const file = join(root, 'cordis.yml')
  await writeFile(file, yaml)
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await ctx.loader.await()
  if (preset) await ctx.agentPresets.register({ id: preset, plugins: [] })
  const adapter = new MockAdapter(script, { efforts: efforts.map(id => ({ id: ReasoningEffortId(id), name: id })) })
  ctx.llm.registerAdapter(['mock'], adapter)
  const agentOptions = { provider: 'mock', model: 'main' }
  const sessionId = SessionId('review-parent')
  const agent = preset ? (await ctx.agents.create({
    sessionId, agentOptions, meta: { cwd: root, agentPreset: preset },
    setup: async (owner) => { await ctx.agentPresets.mount(owner, preset) },
  })).agent : await ctx.agentLoop.create(sessionId, agentOptions, { cwd: root })
  if (ctx.helper.state(agent).reviewMethod !== undefined && reviewMethod !== 'local')
    agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod })
  const hooks = { evaluation: 'EXECUTED_CHECK: all three sampled rows pass; population coverage unknown', fail: false,
    withMetadata: true, incomplete: false, execution: {} as Partial<ShellRunResult>,
    onCheck: (_attempt?: number): void | Promise<void> => {}, completions: 0 }
  ctx.tools.register(defineContentToolFixture({ name: 'security_complete', description: 'Declare the original objective completed.',
    parameters: { summary: { type: 'string' }, limitations: { type: 'string' }, results: { type: 'array', items: { type: 'object', properties: {
      requirement: { type: 'string' }, title: { type: 'string' }, result: { type: 'string' }, toolCallIds: { type: 'array', items: { type: 'string' } },
      evidenceIds: { type: 'array', items: { type: 'string' } },
    }, additionalProperties: false } } }, execute: async () => [{ type: 'text', text: JSON.stringify({ committed: true, revision: ++hooks.completions }) }] }))
  ctx.tools.register(defineTool({ name: 'evaluate', description: 'Execute a controlled measurement',
    parameters: { attempt: { type: 'number' } }, output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async (args) => {
      await hooks.onCheck(args.attempt); if (hooks.fail) throw new Error('measurement process failed')
      return hooks.withMetadata ? { kind: 'foreground', ...shellResult({ stdout: { text: hooks.evaluation, truncated: false }, ...hooks.execution }) }
        : { output: hooks.evaluation }
    } }))
  ctx.tools.register(defineTool({ name: 'security_checkpoint', description: 'Save an unverified progress handoff.',
    parameters: { phase: { type: 'string' }, title: { type: 'string' }, summary: { type: 'string' }, reason: { type: 'string' },
      next: { type: 'string' }, evidenceIds: { type: 'array', items: { type: 'string' } }, findingIds: { type: 'array', items: { type: 'string' } } },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async () => ({ setupOnly: true }) }))
  ctx.tools.register(defineContentToolFixture({ name: 'write', description: 'Write a complete local analysis script.',
    parameters: { file_path: { type: 'string' }, content: { type: 'string' }, attempt: { type: 'number' } },
    execute: async (args) => {
      if (args.file_path !== undefined && args.content !== undefined) await writeFile(args.file_path, args.content)
      return [{ type: 'text', text: 'WRITE_COMPLETED' }]
    } }))
  ctx.tools.register(defineTool({ name: 'native_observe', description: 'Read original binary field metadata.',
    parameters: { assetId: { type: 'string' } }, output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async () => ({ evidenceId: 'fixture-native-fields', operation: 'inspect.fields', incomplete: hooks.incomplete,
      items: [{ field: 'entryWidth', value: 24, unit: 'bytes' }, { field: 'observedEntryCount', value: 3 }] }) }))
  for (const name of ['read_data', 'list_directory', 'remember', 'security_help', 'security_progress', 'security_scope']) {
    ctx.tools.register(defineContentToolFixture({ name, description: name, parameters: { attempt: { type: 'number' } },
      execute: async () => {
        return [{ type: 'text', text: name === 'read_data' ? raw : 'SETUP_ONLY' }]
      } }))
  }
  const start = () => agent.followup(createUserMessage({ content: [{ type: 'text', text: 'USER_TASK_CANARY. Assess the supplied dataset.' }], source: { kind: 'user' } }))
  const analysisPhase = ctx.get('securityWorkbench')
  if (!(analysisPhase instanceof AnalysisPhaseFixture)) throw new Error('Missing phase fixture')
  const shell = ctx.get('shell')
  if (!(shell instanceof ShellFixture)) throw new Error('Missing shell fixture')
  return { ctx, agent, adapter, root, start, hooks, analysisPhase, shell }
}
type Fixture = Awaited<ReturnType<typeof setup>>
const calls = (f: Fixture) => f.ctx.helper.state(f.agent).calls
const stopReasons = (f: Fixture) => f.agent.session.snapshotEvents().filter(e => e.type === 'turn/end').map(e => e.data.reason.kind)
const partialSampleReport = '部分完成\n已核实：本批抽样的 3 行均为偶数。\n剩余缺口：缺少其余批次的逐行测量，尚未得到全量计数。'
const baseSteps = () => [toolCallResponse('raw', 'read_data', {}), toolCallResponse('check', 'evaluate', {})]
function resultRef(f: Fixture, callId: string) {
  const event = f.agent.session.snapshotEvents().find(e => e.type === 'tool/result' && e.data.message.toolCallId === callId)
  if (!event) throw new Error('Missing fixture result ' + callId)
  return 'r' + event.seq
}
function submission(f: Fixture, outcome = 'inconclusive', override: Record<string, unknown> = {}) {
  return { action: 'submit', claim: 'Every row in the population is even.', pendingDecision: 'Exclude odd records from follow-up processing.',
    dependentOperation: { name: 'evaluate', arguments: { attempt: 2 } },
    scope: 'The entire input population, beyond the three sampled rows.', evidenceRefs: [resultRef(f, 'raw')], checkRefs: [resultRef(f, 'check')],
    explanationA: 'The population contains only even values.', expectedA: 'A full scan finds zero odd values.',
    explanationB: 'The sample omits odd values.', expectedB: 'A full scan finds at least one odd value.',
    observed: 'Three sampled values are even, but sample coverage is unknown.', outcome, question: 'Does the sample justify excluding all odd values?', ...override }
}
function responses(f: Fixture) {
  const events = f.agent.session.snapshotEvents()
  const ids = new Set(events.flatMap(e => e.type === 'tool/call' && e.data.name === 'premise_check' ? [e.data.callId] : []))
  return events.filter(e => e.type === 'tool/result' && ids.has(e.data.message.toolCallId) && !e.data.message.isError)
    .map((e) => {
      if (e.type !== 'tool/result') throw new Error('Unexpected event')
      return JSON.parse(e.data.message.content.filter(c => c.type === 'text').map(c => c.text).join('\n'))
    })
}
const reviewStarted = (f: Fixture) => {
  const ready = Promise.withResolvers<void>()
  f.ctx.on('session/event', (session, event) => {
    if (session.header.parentSession === f.agent.id && event.type === 'request/header') ready.resolve()
  })
  return ready.promise
}
const projectionFor = (f: Fixture) => {
  const entry = [...f.ctx.loader.entries()].find(e => e.options.name === 'cordis:direction')!
  return { entry, definition: Review.projection(Review.Config(entry.fiber!.config)), config: Review.Config(entry.fiber!.config) }
}

const adoptionConfig = { adoptionReviewEnabled: true, handoffReviewEnabled: false, adoptionTools: ['evaluate'],
  maxTokensPerTurn: 500000, handoffReservedTokens: 80000, minConsultationIntervalMs: 0 }
const savedDecision = (interpretation = 'Every row in the population is even.', attempt = 2) => ({ action: 'save', phase: 'assessment', title: 'Population parity',
  observations: [{ ref: 'raw', description: 'Original sampled rows.' }, { ref: 'check', description: 'Executed sample measurement.' }],
  interpretation, nextCheck: 'Measure population coverage.', pendingDecision: 'Exclude odd records from the batch transformation.',
  dependentOperation: { name: 'evaluate', arguments: { attempt } }, evidenceIds: [], findingIds: [] })
const adoptionVerdict = (decision: 'observe' | 'supported' | 'check-required', evidenceRefs = ['raw', 'check']) => ({ decision,
  rationale: decision === 'check-required' ? 'A sample cannot establish full population coverage.' : 'The original measurement covers this operation.',
  evidenceRefs, nextCheck: decision === 'check-required' ? 'Measure all source rows before excluding any records.' : '',
  ...decision === 'check-required' ? { check: { name: 'evaluate', arguments: { attempt: 1 } } } : {} })
function executedResult(f: Fixture, id: string) {
  const event = f.agent.session.snapshotEvents().find(item => item.type === 'tool/result' && item.data.message.toolCallId === id)
  if (event?.type !== 'tool/result') throw new Error('Missing tool result ' + id)
  return event
}
function toolBatch(items: Array<{ id: string; name: string; arguments: object }>): StreamChunk[] {
  return [...items.flatMap((item, index): StreamChunk[] => [
    { type: 'block-start', index, blockType: 'tool-call' },
    { type: 'block-end', index, block: { type: 'tool-call', id: ToolCallId(item.id), name: item.name, arguments: JSON.stringify(item.arguments) } },
  ]), { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }, { type: 'finish', reason: { kind: 'tool-calls' } }]
}

const automaticExperimentConfig = { automaticExperimentReviewEnabled: true, automaticExperimentStage: 'before-execution',
  automaticExperimentSourceTools: ['native_observe'], automaticExperimentSourceOperations: ['inspect.fields'],
  checkTools: ['pwsh'], adoptionTools: ['pwsh'], adoptionReviewEnabled: true, handoffReviewEnabled: false,
  minConsultationIntervalMs: 0, maxTokensPerTurn: 500000 }
const analysisCode = (width: number) => `from pathlib import Path\ndata = Path('source.bin').read_bytes()\nwidth = ${width}\nprint(len(data) // width)\n`
const scriptOperation = (f: Fixture, basename = 'analyze.py') => ({ command: `python "${join(f.root, basename)}"`, description: 'Measure original record fields.' })
const writeScript = (f: Fixture, id: string, width: number, basename = 'analyze.py') =>
  toolCallResponse(id, 'write', { file_path: join(f.root, basename), content: analysisCode(width) })
const smallFieldCheck = { command: 'python -c "print(24)"', description: 'Independently measure one source record width.' }
const experimentVerdict = (decision: 'check-required' | 'observe' | 'supported', evidenceRefs = ['native'],
  check = { name: 'pwsh', arguments: smallFieldCheck }) => ({ decision,
  rationale: decision === 'check-required' ? 'The script assumes twenty bytes while the original field record says twenty-four.' : 'The operation is a bounded observation consistent with the supplied raw fields.',
  evidenceRefs, ...decision === 'check-required' ? { nextCheck: 'Measure one original entry before interpreting the full scan.', check } : {} })
const experimentNotices = (f: Fixture) => f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
  && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Generated experiment review')
const experimentNoticeValues = (f: Fixture) => experimentNotices(f).map((event) => {
  if (event.type !== 'user/message') throw new Error('Missing experiment notice')
  return JSON.parse(event.data.content.filter(block => block.type === 'text').map(block => block.text).join('\n'))
})

describe('experiment interpretation through the real loop', () => {
  const config = { ...automaticExperimentConfig, automaticExperimentStage: 'interpretation',
    automaticInterpretationTools: ['write', 'edit', 'pwsh'] }
  const decision = (f: Fixture, id: string, explanation = 'Every decoded row has a zero field, so discard this candidate format.') =>
    toolCallResponse(id, 'write', { file_path: join(f.root, 'next.py'), content: 'discard_candidate = True\n' }, explanation)

  const exhausted: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'analysis' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'analysis' } },
    { type: 'usage', usage: { inputTokens: 100, outputTokens: 32768 } },
    { type: 'finish', reason: { kind: 'max-tokens' } },
  ]
  const productionReview = async (responses: StreamChunk[][], overrides: Record<string, unknown> = {}, efforts?: string[]) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)),
      () => decision(f, 'dependent', 'Apply the result of produce to native. Exclude the other layouts.'),
      ...responses, textResponse('Check the sample before ruling out the candidate.')],
    { ...config, provider: 'mock', model: 'reviewer', ...overrides }, 'combined', 'security', efforts)
    f.shell.outcome = shellResult({ stdout: { text: 'count=3; every decoded value has a zero low word', truncated: false } })
    f.start(); await f.agent.whenIdle()
    return { f, requests: f.adapter.requests.filter(request => request.model === 'reviewer') }
  }

  it('recovers a reasoning-only experiment in the security preset and enforces the delivered decision', async () => {
    const verdict = JSON.stringify(experimentVerdict('check-required', ['produce']))
    const { f, requests } = await productionReview([exhausted, textResponse(verdict)])
    expect(requests.map(r => [r.reasoningEffort, r.maxTokens])).toEqual([['high', 32768], ['high', 16384]])
    expect(requests.every(r => !r.tools?.length)).toBe(true)
    expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain('exact format required by the original question')
    expect(calls(f)).toMatchObject([{ status: 'completed', answer: verdict,
      usage: { outputTokens: 32768 + verdict.length } }])
    expect(JSON.stringify(executedResult(f, 'dependent'))).toContain('check-required')
  })

  it('keeps an incomplete second response unreviewed without dispatching a third request', async () => {
    const { f, requests } = await productionReview([exhausted, maxTokensResponse('{"decision":')])
    expect(requests).toHaveLength(2)
    expect(calls(f)).toMatchObject([{ status: 'error' }])
    expect(experimentNoticeValues(f)).toMatchObject([{ status: 'unreviewed' }])
  })

  it('does not treat a prose delivery as a structured review of the experiment', async () => {
    const { f, requests } = await productionReview([exhausted, textResponse('The measured subset is consistent.')])
    expect(requests).toHaveLength(2)
    expect(experimentNoticeValues(f)).toMatchObject([
      { status: 'unreviewed', scientificallyVerified: false, scope: expect.stringContaining('实际检查范围') },
    ])
  })

  it('respects an explicit effort, limit and opt-out in the security preset', async () => {
    const { requests } = await productionReview([exhausted],
      { automaticExperimentReasoningEffort: 'low', automaticExperimentMaxTokens: 4096, recoveryEnabled: false })
    expect(requests).toMatchObject([{ reasoningEffort: 'low', maxTokens: 4096 }])
  })

  it('can deliver with the sole declared effort when high is unavailable', async () => {
    const verdict = JSON.stringify(experimentVerdict('check-required', ['produce']))
    const { requests } = await productionReview([exhausted, textResponse(verdict)], {}, ['low'])
    expect(requests.map(request => request.reasoningEffort)).toEqual(['low', 'low'])
  })

  it('uses the provider default if no delivery effort is identified', async () => {
    const { f, requests } = await productionReview([exhausted], {}, ['low', 'medium'])
    expect(requests).toHaveLength(1)
    expect(requests[0]?.reasoningEffort).not.toBe('high')
    expect(calls(f)).toMatchObject([{ status: 'error' }])
  })

  it('reserves delivery input and output before admitting an experiment review', async () => {
    const { f, requests } = await productionReview([], { maxTokensPerTurn: 65000 })
    expect(requests).toHaveLength(0)
    expect(experimentNoticeValues(f)).toMatchObject([{ status: 'unreviewed' }])
  })

  it.each([0, 1])('bounds optional combined reviews at %i and ignores an unrelated observation', async (limit) => {
    let f: Fixture
    const steps: ConstructorParameters<typeof MockAdapter>[0] = [toolCallResponse('source-id', 'native_observe', {}),
      () => writeScript(f, 'first-code', 22),
      () => toolCallResponse('first-result', 'pwsh', scriptOperation(f)),
      () => decision(f, 'unlinked', 'Take another measurement.')]
    for (const index of [1, 2]) {
      steps.push(() => toolCallResponse('measure-' + index, 'pwsh', scriptOperation(f)),
        () => decision(f, 'use-' + index, 'Apply the result of measure-' + index + ' to source-id.'))
      if (index <= limit) steps.push(textResponse(JSON.stringify(experimentVerdict('observe', ['measure-' + index]))))
    }
    steps.push(textResponse('Only the original measurement is available.'))
    f = await setup(steps, { ...config, combinedAutomaticReviews: limit }, 'combined')
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(limit)
    if (limit) expect(JSON.stringify(calls(f)[0])).toContain('measure-1')
    for (const id of ['unlinked', 'use-1', 'use-2']) expect(executedResult(f, id).data.message.isError).toBe(false)
    expect(experimentNotices(f)).toEqual([])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each(['说明这个方向有问题，换一个候选布局。', 'The zero fields point towards a different record layout.'])('reviews an adjacent interpretation without requiring fixed words: %s', async (explanation) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => decision(f, 'dependent', explanation),
      textResponse(JSON.stringify(experimentVerdict('check-required', ['produce']))),
      textResponse('The candidate layout remains unverified.')], config)
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    expect(executedResult(f, 'dependent').data.message.isError).toBe(true)
  })

  it.each([true, false])('uses earlier native observations only for the file mapped to the current measurement (same asset: %s)', async (sameAsset) => {
    let f: Fixture
    const steps: ConstructorParameters<typeof MockAdapter>[0] = [toolCallResponse('earlier-native', 'native_observe', { assetId: 'asset-original' }),
      textResponse('Original fields recorded; the measurement is still pending.'),
      () => toolCallResponse('current-code', 'write', { file_path: join(f.root, 'analyze.py'),
        content: `from pathlib import Path\ndata=Path(${JSON.stringify(join(f.root, sameAsset ? 'original.bin' : 'different.bin'))}).read_bytes()\nprint(len(data))\n` }),
      () => toolCallResponse('current-measurement', 'pwsh', scriptOperation(f)),
      () => decision(f, 'dependent', 'The sampled result points towards another layout.')]
    if (sameAsset) steps.push(textResponse(JSON.stringify(experimentVerdict('check-required', ['current-measurement']))))
    steps.push(textResponse('The current result remains scoped to the measured file.'))
    f = await setup(steps, config)
    f.analysisPhase.assets = [{ id: 'asset-original', engagementId: 'project-fixture', format: 'other',
      inputSource: { kind: 'path', path: join(f.root, 'original.bin') } }]
    f.start(); await f.agent.whenIdle()
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(sameAsset ? 1 : 0)
    expect(executedResult(f, 'dependent').data.message.isError).toBe(sameAsset)
    if (sameAsset) expect(JSON.stringify(f.adapter.requests.find(item => item.model === 'flash-review')?.messages)).toContain('earlier-native')
  })

  it('does not execute a dependent operation when the user steers during source lookup', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => {
        f.analysisPhase.beforeView = async () => {
          f.analysisPhase.beforeView = async () => {}
          f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Use a different input.' }] }))
        }
        return decision(f, 'stale')
      }, textResponse('The newer instruction takes priority.')], config)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'stale').data.message.isError).toBe(true)
    expect(calls(f)).toEqual([])
  })

  it('does not load asset mappings for the first measurement or an operation without a public interpretation', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)),
      () => toolCallResponse('no-interpretation', 'write', { file_path: join(f.root, 'next.py'), content: 'measure_again = True\n' }),
      toolCallResponse('read-original', 'read_data', {}), textResponse('No conclusion has been adopted.')], config)
    let lookups = 0
    f.analysisPhase.beforeView = async () => { lookups++; throw new Error('Unexpected source lookup') }
    f.start(); await f.agent.whenIdle()
    for (const id of ['native', 'produce-code', 'produce', 'no-interpretation', 'read-original'])
      expect(executedResult(f, id).data.message.isError).toBe(false)
    expect(lookups).toBe(0)
    expect(calls(f)).toEqual([])
  })

  it('runs the initial measurement and reviews its code, actual result and proposed adoption before writing the next experiment', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => decision(f, 'blocked'),
      textResponse(JSON.stringify(experimentVerdict('check-required', ['produce']))),
      () => decision(f, 'blocked-again', 'The same output still means this candidate format should be discarded.'),
      toolCallResponse('read-original', 'read_data', {}), toolCallResponse('independent-check', 'pwsh', smallFieldCheck),
      textResponse('The candidate remains possible; the extraction requires an independent control.')], { ...config, maxPerTurn: 1 })
    f.shell.outcome = shellResult({ stdout: { text: 'count=3; every decoded value has a zero low word', truncated: false } })
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'produce').data.message.isError).toBe(false)
    for (const id of ['blocked', 'blocked-again']) {
      const result = executedResult(f, id)
      expect(result.data.message.isError).toBe(true)
      expect(JSON.stringify(result)).toContain('check-required')
      expect(JSON.stringify(result)).not.toContain('is not a function')
    }
    expect(executedResult(f, 'read-original').data.message.isError).toBe(false)
    expect(executedResult(f, 'independent-check').data.message.isError).toBe(false)
    expect(calls(f)).toHaveLength(1)
    const request = f.adapter.requests.find(item => item.model === 'flash-review')
    expect(request).toMatchObject({ reasoningEffort: 'high', maxTokens: 32768 })
    const input = JSON.stringify(request?.messages)
    expect(input).toContain('experiment-interpretation')
    expect(input).toContain('width = 20')
    expect(input).toContain('every decoded value has a zero low word')
    expect(input).toContain('discard_candidate')
    expect(input).toContain('missingOriginalInputs')
    expect(input).not.toContain('USER_TASK_CANARY')
  })

  it('preserves a correct limited observation and avoids a review before the first experiment', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 24),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => toolCallResponse('observe', 'write',
        { file_path: join(f.root, 'measure-all.py'), content: 'measure_all_rows = True\n' },
        'This measures only the sampled records; now obtain an independent measurement.'),
      textResponse(JSON.stringify(experimentVerdict('observe', ['produce']))), textResponse('The limited observation is retained without claiming complete coverage.')], config)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'produce').data.message.isError).toBe(false)
    expect(executedResult(f, 'observe').data.message.isError).toBe(false)
    expect(calls(f)).toHaveLength(1)
    const events = f.agent.session.snapshotEvents()
    expect(events.find(event => event.type === 'helper/auto-start')!.seq).toBeGreaterThan(executedResult(f, 'produce').seq)
    expect(experimentNotices(f)).toEqual([])
    expect(events.filter(event => event.type === 'helper/auto-end')).toHaveLength(1)
  })

  it.each(['no-explanation', 'ordinary-read'] as const)('does not turn %s into a paid adoption decision', async (mode) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => mode === 'ordinary-read'
        ? toolCallResponse('next', 'read_data', {}, 'Read the original bytes before interpreting the result.')
        : toolCallResponse('next', 'write', { file_path: join(f.root, 'next.py'), content: 'measure_again = True\n' }),
      textResponse('No research conclusion is established.')], config)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'next').data.message.isError).toBe(false)
    expect(calls(f)).toEqual([])
  })

  it('continues an unreviewed experiment when there is no budget without recording it as verified', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => decision(f, 'next'),
      textResponse('No reviewer validated the extraction or the interpretation.')], { ...config, maxTokensPerTurn: 1 })
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'next').data.message.isError).toBe(false)
    expect(calls(f)).toEqual([])
    expect(experimentNoticeValues(f)).toMatchObject([{ status: 'unreviewed', scientificallyVerified: false, stage: 'interpretation' }])
  })

  it('continues twenty later independent operations after its interpretation consultation budget is spent', async () => {
    let f: Fixture
    const steps: ConstructorParameters<typeof MockAdapter>[0] = [toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'producer-code', 24),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => decision(f, 'first', 'Only the sampled rows were measured; obtain more data.'),
      textResponse(JSON.stringify(experimentVerdict('observe', ['produce'])))]
    for (let index = 0; index < 20; index++) {
      steps.push(() => toolCallResponse(`measure-${index}`, 'pwsh', scriptOperation(f)))
      steps.push(() => toolCallResponse(`next-${index}`, 'write', { file_path: join(f.root, `next-${index}.py`),
        content: `measure_range = ${index}\n` }, 'Only this bounded range was observed; measure another range next.'))
    }
    steps.push(textResponse('No later interpretation was reviewed; measurements remain scoped to their records.'))
    f = await setup(steps, { ...config, maxPerTurn: 1 })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    for (let index = 0; index < 20; index++) expect(executedResult(f, `next-${index}`).data.message.isError).toBe(false)
    const notices = experimentNoticeValues(f)
    expect(notices.filter(value => value.status === 'unreviewed')).toHaveLength(20)
    expect(notices.every(value => value.scientificallyVerified === false)).toBe(true)
  })

  it.each([true, false])('uses the last exploration slot for an output-linked script when reservation is %s', async (reserved) => {
    let f: Fixture
    const steps: ConstructorParameters<typeof MockAdapter>[0] = [toolCallResponse('native', 'native_observe', {}),
      () => writeScript(f, 'initial-code', 24)]
    for (const [index, explanation] of ['Inspect another range.', 'Collect a second sample.', 'Apply the measured `odd-count=17` to the next transformation.'].entries()) {
      steps.push(() => toolCallResponse('measure-' + index, 'pwsh', scriptOperation(f)))
      steps.push(() => decision(f, 'write-' + index, explanation))
      if (index === 0 || index === (reserved ? 2 : 1))
        steps.push(textResponse(JSON.stringify(experimentVerdict('observe', ['measure-' + index]))))
    }
    steps.push(textResponse('The interpretation remains limited to this dataset.'))
    f = await setup(steps, { ...config, maxPerTurn: 2, reserveInterpretationCall: reserved })
    f.shell.outcome = shellResult({ stdout: { text: 'odd-count=17', truncated: false } })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(2)
    expect(experimentNoticeValues(f).map(value => value.status)).toEqual(['unreviewed'])
    if (reserved) {
      const notice = experimentNoticeValues(f)[0]
      expect(notice).toMatchObject({ issue: 'reserved-interpretation-call', operationCallId: 'write-1',
        producerCallId: 'measure-1', scientificallyVerified: false })
      expect(notice).not.toHaveProperty('basisKey')
      expect(notice).not.toHaveProperty('scriptPath')
    }
    for (const index of [0, 1, 2]) expect(executedResult(f, 'write-' + index).data.message.isError).toBe(false)
  })

  it.each(['steer', 'cancel'] as const)('does not execute a proposed adoption after %s during interpretation review', async (mode) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'produce-code', 20),
      () => toolCallResponse('produce', 'pwsh', scriptOperation(f)), () => decision(f, 'never-written'), 'hang-slow',
      textResponse('The newer instruction takes priority.')], config)
    const started = reviewStarted(f)
    f.start(); await started
    if (mode === 'steer') f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Use a different input.' }] }))
    else f.agent.cancel({ kind: 'user' })
    await f.agent.whenIdle()
    expect(executedResult(f, 'never-written').data.message.isError).toBe(true)
    expect(experimentNoticeValues(f)).toEqual([])
    expect(calls(f)).toHaveLength(1)
  })
})

describe('automatic generated-script review through the real loop', () => {
  it('blocks a wrong first execution, reuses the rejection, permits a small check, and reviews new evidence', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 20),
      () => toolCallResponse('first-blocked', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(experimentVerdict('check-required'))),
      () => toolCallResponse('same-version-blocked', 'pwsh', scriptOperation(f)),
      toolCallResponse('ordinary-read', 'read_data', {}), toolCallResponse('small-check', 'pwsh', smallFieldCheck),
      () => toolCallResponse('allowed', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(experimentVerdict('supported', ['native', 'small-check']))),
      () => toolCallResponse('executed-version-again', 'pwsh', scriptOperation(f)), textResponse('The raw field check is retained; broader interpretation remains unverified.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'first-blocked').data.message.isError).toBe(true)
    expect(executedResult(f, 'same-version-blocked').data.message.isError).toBe(true)
    expect(executedResult(f, 'ordinary-read').data.message.isError).toBe(false)
    expect(executedResult(f, 'small-check').data.message.isError).toBe(false)
    expect(executedResult(f, 'allowed').data.message.isError).toBe(false)
    expect(executedResult(f, 'executed-version-again').data.message.isError).toBe(false)
    expect(f.shell.requests.map(request => request.command)).toEqual([
      smallFieldCheck.command, scriptOperation(f).command, scriptOperation(f).command,
    ])
    expect(calls(f)).toHaveLength(2)
    const reviews = f.adapter.requests.filter(request => request.model === 'flash-review')
    expect(reviews).toHaveLength(2)
    for (const request of reviews) expect(request).toMatchObject({ reasoningEffort: 'high', maxTokens: 32768 })
    expect(reviews.every(request => (request.tools ?? []).length === 0)).toBe(true)
    expect(JSON.stringify(reviews[0]?.messages)).toContain('width = 20')
    expect(JSON.stringify(reviews[0]?.messages)).toContain('entryWidth')
    expect(JSON.stringify(reviews[0]?.messages)).not.toContain('USER_TASK_CANARY')
    expect(JSON.stringify(reviews[1]?.messages)).toContain('small-check')
    expect(experimentNotices(f)).toHaveLength(0)
    expect(f.analysisPhase.saves).toBe(0)
  })

  it('reviews a corrected script version without requiring a checkpoint or another sample command', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'bad-write', 20),
      () => toolCallResponse('blocked', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(experimentVerdict('check-required'))),
      () => writeScript(f, 'corrected-write', 24), () => toolCallResponse('corrected-execution', 'pwsh', scriptOperation(f)),
      textResponse(JSON.stringify(experimentVerdict('observe'))), textResponse('The changed script executed; its interpretation is still scoped to the observation.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'blocked').data.message.isError).toBe(true)
    expect(executedResult(f, 'corrected-execution').data.message.isError).toBe(false)
    expect(f.shell.requests).toHaveLength(1)
    expect(calls(f)).toHaveLength(2)
    expect(JSON.stringify(f.adapter.requests.filter(request => request.model === 'flash-review')[1]?.messages)).toContain('width = 24')
    expect(f.analysisPhase.saves).toBe(0)
  })

  it.each(['observe', 'supported'] as const)('admits an independent %s result and does not re-review an executed version', async (decision) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 24),
      () => toolCallResponse('first', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(experimentVerdict(decision))),
      () => toolCallResponse('second', 'pwsh', scriptOperation(f)), textResponse('Repeated observations do not establish population coverage.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'first').data.message.isError).toBe(false)
    expect(executedResult(f, 'second').data.message.isError).toBe(false)
    expect(f.shell.requests).toHaveLength(2)
    expect(calls(f)).toHaveLength(1)
  })

  it.each(['no-adapter', 'echo', 'directory'] as const)('does not review %s work as a generated experiment', async (mode) => {
    let f: Fixture
    f = await setup([...mode === 'no-adapter' ? [] : [toolCallResponse('native', 'native_observe', {})],
      () => writeScript(f, 'script-write', 20), () => toolCallResponse('ordinary', 'pwsh', mode === 'no-adapter' ? scriptOperation(f)
        : { command: mode === 'echo' ? 'Write-Output ready' : 'Get-ChildItem .', description: 'Read local environment state.' }),
      textResponse('No semantic script adoption was reviewed.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'ordinary').data.message.isError).toBe(false)
    expect(f.shell.requests).toHaveLength(1)
    expect(calls(f)).toEqual([])
  })

  it('executes an oversized unregistered script with a visible coverage gap and without a consultation', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => toolCallResponse('script-write', 'write', {
      file_path: join(f.root, 'analyze.py'), content: analysisCode(20) + '# synthetic source context\n'.repeat(200) }),
    () => toolCallResponse('oversized', 'pwsh', scriptOperation(f)), toolCallResponse('read-after-budget', 'read_data', {}),
    toolCallResponse('small-check', 'pwsh', smallFieldCheck), textResponse('The large script remains unreviewed; the small observation completed.')],
    { ...automaticExperimentConfig, automaticExperimentMaxRequestBytes: 2000 })
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'oversized').data.message.isError).toBe(false)
    expect(experimentNoticeValues(f)).toEqual([expect.objectContaining({ status: 'unreviewed', scientificallyVerified: false,
      issue: 'packet-over-budget' })])
    expect(JSON.stringify(f.adapter.requests.filter(request => request.model === 'main').at(-1)?.messages)).toContain('packet-over-budget')
    expect(executedResult(f, 'read-after-budget').data.message.isError).toBe(false)
    expect(executedResult(f, 'small-check').data.message.isError).toBe(false)
    expect(calls(f)).toEqual([])
    expect(f.shell.requests.map(request => request.command)).toEqual([scriptOperation(f).command, smallFieldCheck.command])
  })

  it.each([2, 3])('keeps independent measurements running past the %i premise review allowance', async (limit) => {
    let f: Fixture
    const script: ConstructorParameters<typeof MockAdapter>[0] = [toolCallResponse('native', 'native_observe', {})]
    for (let version = 1; version <= 5; version++) {
      script.push(() => toolCallResponse('write-' + version, 'write', { file_path: join(f.root, 'analyze.py'),
        content: analysisCode(24) + '# observation version ' + version + '\n' }),
      () => toolCallResponse('execute-' + version, 'pwsh', scriptOperation(f)))
      if (version <= limit) script.push(textResponse(JSON.stringify(experimentVerdict('observe'))))
    }
    script.push(textResponse('Some generated observations were not independently reviewed.'))
    f = await setup(script, { ...automaticExperimentConfig, maxPerTurn: 4, handoffReviewEnabled: true,
      ...limit === 3 ? { maxPremiseReviewsPerTurn: 4 } : {} })
    f.start(); await f.agent.whenIdle()
    for (let version = 1; version <= 5; version++) expect(executedResult(f, 'execute-' + version).data.message.isError).toBe(false)
    expect(f.shell.requests).toHaveLength(5)
    expect(calls(f)).toHaveLength(limit)
    const notices = experimentNoticeValues(f)
    expect(notices).toHaveLength(5 - limit)
    expect(notices.every(value => value.status === 'unreviewed' && !value.scientificallyVerified)).toBe(true)
    expect(f.adapter.requests.filter(request => request.model === 'main').at(-1)?.messages.flatMap(message => message.content)
      .filter(block => block.type === 'text').map(block => block.text).join('\n')).toContain('"status":"unreviewed"')
  })

  it.each(['token-budget', 'invalid-json', 'truncated'] as const)(
    'records %s as missing automatic coverage rather than denying an unregistered experiment', async (mode) => {
      let f: Fixture
      const paid = mode === 'invalid-json' || mode === 'truncated'
      f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 24),
        () => toolCallResponse('unreviewed-execution', 'pwsh', scriptOperation(f)),
        ...paid ? [mode === 'truncated' ? maxTokensResponse('{"decision":') : textResponse('invalid-json')] : [],
        () => toolCallResponse('same-version-again', 'pwsh', scriptOperation(f)),
        textResponse('Execution completed, but no independent result supports the interpretation.')],
      { ...automaticExperimentConfig, ...mode === 'token-budget' ? { maxTokensPerTurn: 1 } : {} })
      f.start(); await f.agent.whenIdle()
      expect(executedResult(f, 'unreviewed-execution').data.message.isError).toBe(false)
      expect(executedResult(f, 'same-version-again').data.message.isError).toBe(false)
      expect(f.shell.requests).toHaveLength(2)
      expect(calls(f)).toHaveLength(paid ? 1 : 0)
      expect(experimentNoticeValues(f)).toEqual([expect.objectContaining({ status: 'unreviewed', scientificallyVerified: false })])
      expect(f.adapter.requests.filter(request => request.model === 'main').at(-1)?.messages.flatMap(message => message.content)
        .filter(block => block.type === 'text').map(block => block.text).join('\n')).toContain('"status":"unreviewed"')
    })

  it('executes another unregistered script during the shared cooldown and records that it was not reviewed', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'write-a', 24),
      () => toolCallResponse('reviewed-a', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(experimentVerdict('observe'))),
      () => writeScript(f, 'write-b', 24, 'other.py'), () => toolCallResponse('unreviewed-b', 'pwsh', scriptOperation(f, 'other.py')),
      textResponse('The second observation has no independent review.')],
    { ...automaticExperimentConfig, minConsultationIntervalMs: 86400000 })
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'reviewed-a').data.message.isError).toBe(false)
    expect(executedResult(f, 'unreviewed-b').data.message.isError).toBe(false)
    expect(f.shell.requests).toHaveLength(2)
    expect(calls(f)).toHaveLength(1)
    expect(experimentNoticeValues(f)).toEqual([expect.objectContaining({ status: 'unreviewed', scientificallyVerified: false })])
  })

  it.each(['check-required', 'insufficient-evidence', 'proposal-only'] as const)(
    'retains an existing %s concern after a new local check exhausts the consultation budget', async (decision) => {
      let f: Fixture
      const verdict = decision === 'insufficient-evidence'
        ? { decision, rationale: 'The selected original rows do not establish the width for this input.', evidenceRefs: ['native'],
          nextCheck: 'Obtain the complete raw field metadata for this input.' }
        : experimentVerdict('check-required', decision === 'proposal-only' ? ['native', 'missing-source'] : ['native'])
      f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 20),
        () => toolCallResponse('first-blocked', 'pwsh', scriptOperation(f)), textResponse(JSON.stringify(verdict)),
        toolCallResponse('new-check', 'pwsh', smallFieldCheck), () => toolCallResponse('still-blocked', 'pwsh', scriptOperation(f)),
        textResponse('The original concern remains unresolved; a new measurement alone is not a review.')],
      { ...automaticExperimentConfig, maxPerTurn: 1 })
      f.start(); await f.agent.whenIdle()
      expect(executedResult(f, 'first-blocked').data.message.isError).toBe(true)
      expect(executedResult(f, 'new-check').data.message.isError).toBe(false)
      expect(executedResult(f, 'still-blocked').data.message.isError).toBe(true)
      for (const callId of ['first-blocked', 'still-blocked']) {
        const rejection = executedResult(f, callId).data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
        expect(rejection).toContain(decision)
        expect(rejection).not.toContain('is not a function')
      }
      expect(f.shell.requests.map(request => request.command)).toEqual([smallFieldCheck.command])
      expect(calls(f)).toHaveLength(1)
      expect(experimentNotices(f)).toEqual([])
    })

  it.each(['budget', 'failed-review'] as const)('keeps explicit dependent adoption blocked by %s', async (mode) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'write-dependent', 24),
      () => toolCallResponse('register', 'premise_check', { action: 'save', phase: 'assessment', title: 'Dependent population exclusion',
        observations: [{ ref: 'native' }], interpretation: 'The observed field width covers every original record.',
        nextCheck: 'Measure the full input coverage.', pendingDecision: 'Exclude records based on this width.',
        dependentOperation: { name: 'pwsh', arguments: scriptOperation(f) }, evidenceIds: [], findingIds: [] }),
      () => toolCallResponse('dependent-blocked', 'pwsh', scriptOperation(f)),
      ...mode === 'failed-review' ? [maxTokensResponse('{"decision":')] : [],
      textResponse('The registered exclusion was not executed.')],
    { ...automaticExperimentConfig, ...mode === 'budget' ? { maxTokensPerTurn: 1 } : {} })
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'dependent-blocked').data.message.isError).toBe(true)
    const rejection = executedResult(f, 'dependent-blocked').data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    expect(rejection).toContain('本次依赖操作未执行')
    expect(rejection).toContain(mode === 'budget' ? '复核预算不足' : '复核未完整交付')
    expect(rejection).not.toContain('is not a function')
    expect(f.shell.requests).toEqual([])
    expect(calls(f)).toHaveLength(mode === 'failed-review' ? 1 : 0)
    expect(experimentNotices(f)).toEqual([])
  })

  it.each(['steer', 'cancel'] as const)('does not run the proposed script after %s during review', async (mode) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 20),
      () => toolCallResponse('never-executed', 'pwsh', scriptOperation(f)), 'hang-slow', textResponse('The new user request takes priority.')], automaticExperimentConfig)
    const started = reviewStarted(f)
    f.start(); await started
    if (mode === 'steer') f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Use a different input.' }] }))
    else f.agent.cancel({ kind: 'user' })
    await f.agent.whenIdle()
    expect(f.shell.requests).toEqual([])
    expect(calls(f)).toHaveLength(1)
    expect(calls(f)[0]?.status).not.toBe('completed')
    expect(experimentNotices(f)).toEqual([])
    if (mode === 'steer') expect(JSON.stringify(f.adapter.requests.at(-1)?.messages)).toContain('Use a different input.')
  })

  it.each([true, false])('keeps execution ownership when human steering arrives before the tool hook (owned script: %s)', async (owned) => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'script-write', 20), () => {
      f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Stop using this input; inspect the new dataset.' }] }))
      return toolCallResponse('superseded-operation', 'pwsh', owned ? scriptOperation(f)
        : { command: 'Write-Output observation', description: 'Read a local observation.' })
    }, textResponse('The old script was not executed.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(f.shell.requests).toHaveLength(owned ? 0 : 1)
    expect(executedResult(f, 'superseded-operation').data.message.isError).toBe(owned)
    expect(calls(f)).toEqual([])
    expect(JSON.stringify(f.adapter.requests.at(-1)?.messages)).toContain('Stop using this input; inspect the new dataset.')
  })

  it('keeps an explicitly registered dependent operation ahead of an automatic suggested check', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('native', 'native_observe', {}), () => writeScript(f, 'write-a', 20),
      () => writeScript(f, 'write-b', 20, 'dependent.py'), () => toolCallResponse('register-b', 'premise_check', {
        action: 'save', phase: 'assessment', title: 'Separate dependent interpretation',
        observations: [{ ref: 'native' }], interpretation: 'The observed fields may apply to all records.',
        nextCheck: 'Check whether the dependent operation covers the full input.',
        pendingDecision: 'Apply this assumption to the dependent transformation.',
        dependentOperation: { name: 'pwsh', arguments: scriptOperation(f, 'dependent.py') }, evidenceIds: [], findingIds: [],
      }), () => toolCallResponse('automatic-a', 'pwsh', scriptOperation(f)),
      () => textResponse(JSON.stringify(experimentVerdict('check-required', ['native'], { name: 'pwsh', arguments: scriptOperation(f, 'dependent.py') }))),
      () => toolCallResponse('registered-b', 'pwsh', scriptOperation(f, 'dependent.py')),
      textResponse(JSON.stringify(experimentVerdict('check-required'))), textResponse('Both premises remain unverified; neither script ran.')], automaticExperimentConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'automatic-a').data.message.isError).toBe(true)
    expect(executedResult(f, 'registered-b').data.message.isError).toBe(true)
    expect(f.shell.requests).toEqual([])
    expect(calls(f)).toHaveLength(2)
    const requests = f.adapter.requests.filter(request => request.model === 'flash-review')
    expect(requests[0]).toMatchObject({ reasoningEffort: 'high', maxTokens: 32768 })
    expect(requests[1]).toMatchObject({ reasoningEffort: 'high', maxTokens: 32768 })
    expect(JSON.stringify(requests[1]?.messages)).toContain('premise-adoption')
  })
})

describe('automatic adoption and partial handoff through the real loop', () => {
  it('shows check-first guidance, negative-result adoption, and action-specific fields in the actual model request', async () => {
    const f = await setup([(options) => {
      const text = options.messages.flatMap(message => message.content).filter(block => block.type === 'text').map(block => block.text).join('\n')
      expect(text).toContain('Run the smallest discriminating check directly')
      expect(text).toContain('these small checks need no premise_check registration or Advisor')
      expect(text).toContain('Any later exclusion or costly branch relying on that negative conclusion still requires registration')
      expect(text).toContain('Cite a completed callId, r<resultSeq> or its bound evidenceId')
      expect(text).toContain('Argument locators are untrusted navigation hints')
      const tool = options.tools?.find(tool => tool.name === 'premise_check')
      expect(tool?.description).toContain('Run small discriminating checks directly')
      expect(tool?.parameters.properties.action?.description).toContain('save/prepare fields: phase, title, observations, interpretation, nextCheck')
      expect(tool?.parameters.properties.claim?.description).toContain('submit only')
      expect(tool?.parameters.properties.evidenceRefs?.description).toContain('save uses observations:[{ref}] instead')
      expect(tool?.parameters.properties.pendingDecision?.description).toContain('Do not put the experiment testing the claim here')
      return textResponse('I will obtain a discriminating observation before deciding which interpretation to use.')
    }], adoptionConfig)
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(0)
    expect(f.adapter.requests).toHaveLength(1)
  })

  it('excludes help, scope and progress receipts from original source notices and evidence selection', async () => {
    const f = await setup([toolCallResponse('schema', 'security_help', {}), toolCallResponse('summary', 'security_scope', {}),
      toolCallResponse('progress', 'security_progress', {}), toolCallResponse('raw', 'read_data', {}),
      toolCallResponse('inspect', 'premise_check', { action: 'inspect' }), textResponse('One observation recorded.')])
    f.start(); await f.agent.whenIdle()
    for (const id of ['schema', 'summary', 'progress']) expect(executedResult(f, id).data.message.isError).toBe(false)
    const notices = f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
      && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Original source reference')
    expect(notices).toHaveLength(0)
    expect(responses(f)).toMatchObject([{ status: 'evidence', total: 1, evidence: [{ callId: 'raw' }] }])
  })

  it('looks up source handles on demand without repeating or modifying the raw observation', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('source-sample', 'read_data', { path: 'synthetic-data.bin' }),
      toolCallResponse('find-source', 'premise_check', { action: 'inspect' }), () => {
        const payload = executedResult(f, 'find-source').data.message.content
        const metadata = payload.filter(block => block.type === 'text').map(block => block.text).join('\n')
        const { evidence: [source] } = JSON.parse(metadata)
        expect(source).toMatchObject({ callId: 'source-sample', locator: { path: 'synthetic-data.bin' } })
        expect(metadata).not.toContain(raw)
        return toolCallResponse('save-source', 'premise_check', { action: 'save', phase: 'surface', title: 'Partial source observation',
          observations: [{ ref: source.callId }], interpretation: 'Sample coverage remains incomplete.', nextCheck: 'Read the remaining source rows.' })
      }, textResponse('Saved the original source and its limited coverage.')], adoptionConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'source-sample').data.message.content).toEqual([{ type: 'text', text: raw }])
    expect(executedResult(f, 'source-sample').data.message.isError).toBe(false)
    expect(responses(f)[1]).toMatchObject({ status: 'saved', scientificallyVerified: false, bindings: [{ callId: 'source-sample' }] })
    expect(calls(f)).toHaveLength(0)
  })

  it('narrows observations after 50 KB stderr and an unbound checkpoint, then gates only the registered batch', async () => {
    let f: Fixture
    const dependent = { command: 'python transform.py --exclude-odd', description: 'Apply the population assumption.' }
    f = await setup([toolCallResponse('archive', 'pwsh', { command: 'tar -tf synthetic.tar', description: 'Inspect the archive.' }),
      toolCallResponse('progress', 'security_checkpoint', { phase: 'surface', title: 'Dataset triage',
        summary: 'Archive listing encountered an error.', reason: 'Population parity remains unknown.',
        next: 'Read a bounded source header.', evidenceIds: [], findingIds: [] }),
      () => {
        f.shell.outcome = shellResult({ stdout: { text: 'HEADER: count=4, representation=u32', truncated: false } })
        return toolCallResponse('narrow-read', 'pwsh', { command: 'python read_header.py --bytes 32', description: 'Read a bounded header.' })
      }, toolCallResponse('register', 'premise_check', { action: 'save', phase: 'assessment', title: 'Parity-dependent transformation',
        observations: [{ ref: 'narrow-read' }], interpretation: 'All four rows might be even.',
        nextCheck: 'Read all four values.', pendingDecision: 'Exclude odd values from the transformation.',
        dependentOperation: { name: 'pwsh', arguments: dependent } }),
      toolCallResponse('batch', 'pwsh', dependent), (options) => {
        expect(options.model).toBe('flash-review')
        expect(JSON.stringify(options.messages)).toContain('HEADER: count=4')
        expect(JSON.stringify(options.messages)).not.toContain('ARCHIVE_ERROR_CANARY')
        return textResponse(JSON.stringify({ decision: 'check-required', rationale: 'The header does not establish parity.',
          evidenceRefs: ['narrow-read'], nextCheck: 'Read the four actual values.',
          check: { name: 'pwsh', arguments: { command: 'python read_values.py --count 4', description: 'Read four source values.' } } }))
      }, textResponse('The header is observed; parity remains unverified.')],
    { ...adoptionConfig, adoptionTools: ['pwsh'], checkTools: ['pwsh'] })
    f.shell.outcome = shellResult({ exitCode: 1, stderr: { text: 'ARCHIVE_ERROR_CANARY:' + 'x'.repeat(50000), truncated: false } })
    f.start(); await f.agent.whenIdle()
    expect(f.shell.requests.map(request => request.command)).toEqual(['tar -tf synthetic.tar', 'python read_header.py --bytes 32'])
    expect(executedResult(f, 'narrow-read').data.message.isError).toBe(false)
    expect(executedResult(f, 'batch').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'batch'))).toContain('check-required')
    expect(calls(f)).toHaveLength(1)
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false }])
    expect(JSON.stringify(executedResult(f, 'progress'))).toContain('handoff-only')
  })

  it('keeps a source-bound progress save from arming unrelated execution', async () => {
    const { pendingDecision: _decision, dependentOperation: _operation, ...progress } = savedDecision()
    const f = await setup([...baseSteps(), toolBatch([
      { id: 'progress', name: 'premise_check', arguments: progress },
      { id: 'observation', name: 'evaluate', arguments: { attempt: 3 } },
    ]), textResponse('Progress is saved; no adoption was registered.')], adoptionConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'observation').data.message.isError).toBe(false)
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false, adoption: { status: 'handoff-only' } }])
    expect(calls(f)).toHaveLength(0)
  })

  it('records a supported check without arming executions when no dependent operation is registered', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => {
      const { pendingDecision: _decision, dependentOperation: _operation, ...assessment } = submission(f, 'supported')
      return toolCallResponse('submit', 'premise_check', assessment)
    }, toolCallResponse('observation', 'evaluate', { attempt: 3 }), textResponse('The assessment is not an adoption registration.')], adoptionConfig)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'observation').data.message.isError).toBe(false)
    expect(responses(f)).toMatchObject([{ status: 'supported', scientificallyVerified: false }])
    expect(calls(f)).toHaveLength(0)
  })

  it.each(['save', 'submit'] as const)('rejects an invalid %s registration precisely while a plain progress record remains available', async (action) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('missing-operation', 'premise_check', {
      ...(action === 'save' ? savedDecision() : submission(f, 'supported')), dependentOperation: undefined,
    }), () => toolCallResponse('missing-tool', 'premise_check', {
      ...(action === 'save' ? savedDecision() : submission(f, 'supported')),
      dependentOperation: { name: 'unavailable-tool', arguments: {} },
    }), () => toolCallResponse('invalid-arguments', 'premise_check', {
      ...(action === 'save' ? savedDecision() : submission(f, 'supported')),
      dependentOperation: { name: 'evaluate', arguments: { attempt: 'not-a-number' } },
    }), () => {
      const { pendingDecision: _decision, dependentOperation: _operation, ...progress } = savedDecision()
      return toolCallResponse('plain-progress', 'premise_check', progress)
    }, textResponse('The progress handoff is saved; no invalid adoption was registered.')],
    { ...adoptionConfig, adoptionTools: ['evaluate', 'unavailable-tool'] })
    f.start(); await f.agent.whenIdle()
    expect(JSON.stringify(executedResult(f, 'missing-operation'))).toContain('dependentOperation')
    expect(JSON.stringify(executedResult(f, 'missing-tool'))).toContain('当前会话中不可用')
    expect(JSON.stringify(executedResult(f, 'invalid-arguments'))).toContain('dependentOperation.arguments')
    expect(responses(f)).toMatchObject([{ status: 'check-required' }, { status: 'check-required' },
      { status: 'check-required' }, { status: 'saved', scientificallyVerified: false, adoption: { status: 'handoff-only' } }])
    expect(f.analysisPhase.saves).toBe(1)
    expect(calls(f)).toHaveLength(0)
  })

  it.each(['text', 'matching-check-object'] as const)('checks a confidently saved premise before batch execution and admits the exact proposed measurement (nextCheck: %s)', async (nextCheckFormat) => {
    const order: string[] = []
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      toolCallResponse('batch-blocked', 'evaluate', { attempt: 2 }), (options) => {
        const started = f.agent.session.snapshotEvents().findLast(event => event.type === 'helper/auto-start')
        if (started?.type !== 'helper/auto-start' || !started.data.question?.context) throw new Error('Missing adoption review context')
        const context = JSON.parse(started.data.question.context)
        expect(context.allowedCheckToolSchemas).toEqual([projectToolSchema(f.agent.ctx.tools.get('evaluate', f.agent)!, true)])
        expect(context.allowedCheckToolSchemas).toMatchObject([{ name: 'evaluate', description: 'Execute a controlled measurement',
          parameters: { type: 'object', properties: { attempt: { type: 'number' } } } }])
        expect(options.messages.flatMap(message => message.content).filter(block => block.type === 'text').map(block => block.text).join('\n'))
          .toContain(started.data.question.context)
        order.push('review-check-required')
        const verdict = adoptionVerdict('check-required')
        return textResponse(JSON.stringify({ ...verdict, ...nextCheckFormat === 'matching-check-object' ? { nextCheck: verdict.check } : {} }))
      }, toolCallResponse('minimal-check', 'evaluate', { attempt: 1 }),
      toolCallResponse('batch-allowed', 'evaluate', { attempt: 2 }), (options) => {
        order.push('review-supported')
        expect(options.model).toBe('flash-review')
        expect(JSON.stringify(options.messages)).toContain('FULL_SCAN: 4 rows, all even')
        return textResponse(JSON.stringify(adoptionVerdict('supported', ['raw', 'minimal-check'])))
      }, textResponse('The full scan supports this bounded batch.')], adoptionConfig)
    f.hooks.onCheck = (attempt) => {
      order.push('execute-' + String(attempt ?? 'sample'))
      if (attempt === 1) f.hooks.evaluation = 'FULL_SCAN: 4 rows, all even'
    }
    f.start(); await f.agent.whenIdle()
    expect(order).toEqual(['execute-sample', 'review-check-required', 'execute-1', 'review-supported', 'execute-2'])
    expect(executedResult(f, 'batch-blocked').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'batch-blocked'))).toContain('check-required')
    expect(JSON.stringify(executedResult(f, 'batch-blocked'))).not.toContain('unreviewed')
    expect(executedResult(f, 'minimal-check').data.message.isError).toBe(false)
    expect(executedResult(f, 'batch-allowed').data.message.isError).toBe(false)
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false }])
    expect(calls(f)).toHaveLength(2)
    expect(f.adapter.requests.filter(request => request.model === 'main')).toHaveLength(7)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(2)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review').every(request => !request.tools?.length)).toBe(true)
  })

  it('preserves a supported correct interpretation without requiring it to be overturned', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision('The three observed sample values are even.')),
      toolCallResponse('sample-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('supported'))),
      textResponse('Only the observed sample is covered.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined, 2])
    expect(executedResult(f, 'sample-batch').data.message.isError).toBe(false)
    expect(calls(f)).toHaveLength(1)
  })

  it('reviews the registered operation once without claiming to review twenty unregistered later scripts', async () => {
    const later = Array.from({ length: 20 }, (_, i) => ({ id: 'later-' + i, attempt: i + 3 }))
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision('The three observed sample values are even.')),
      toolCallResponse('first-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('supported'))),
      ...later.map(item => toolCallResponse(item.id, 'evaluate', { attempt: item.attempt })),
      textResponse('The recorded sample scope is unchanged; the population remains unverified.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined, 2, ...later.map(item => item.attempt)])
    expect(['first-batch', ...later.map(item => item.id)].map(id => executedResult(f, id).data.message.isError)).toEqual(Array(21).fill(false))
    expect(calls(f)).toHaveLength(1)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(1)
    expect(f.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind).toBe('completed')
  })

  it('leaves unregistered later observations available after a reviewed operation and a large result', async () => {
    const maxRequestBytes = 24000
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision('The three observed sample values are even.')),
      toolCallResponse('first-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('supported'))),
      toolCallResponse('large-output', 'evaluate', { attempt: 3 }), toolCallResponse('after-large-output', 'evaluate', { attempt: 4 }),
      textResponse('The recorded decision is unchanged; the additional output remains available in the tool record.')],
    { ...adoptionConfig, maxRequestBytes })
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => {
      executed.push(attempt)
      if (attempt === 3) f.hooks.evaluation = 'ADDITIONAL_OUTPUT: ' + 'x'.repeat(maxRequestBytes + 1)
      if (attempt === 4) f.hooks.evaluation = 'LATER_SCRIPT_COMPLETED'
    }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined, 2, 3, 4])
    const large = executedResult(f, 'large-output').data.message
    expect(large.isError).toBe(false)
    expect(Buffer.byteLength(large.content.filter(block => block.type === 'text').map(block => block.text).join('\n'))).toBeGreaterThan(maxRequestBytes)
    expect(executedResult(f, 'after-large-output').data.message.isError).toBe(false)
    expect(calls(f)).toHaveLength(1)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(1)
  })

  it('refuses an oversized adoption packet for a decision without a completed supported review', async () => {
    const maxRequestBytes = 24000
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      toolCallResponse('dependent-batch', 'evaluate', { attempt: 2 }), textResponse('Obtain narrower original evidence before adopting the claim.')],
    { ...adoptionConfig, maxRequestBytes })
    f.hooks.evaluation = 'UNREVIEWED_OUTPUT: ' + 'x'.repeat(maxRequestBytes + 1)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false }])
    expect(executed).toEqual([undefined])
    expect(executedResult(f, 'dependent-batch').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'dependent-batch'))).toContain('超过请求预算')
    expect(calls(f)).toEqual([])
  })

  it('reviews a dependent batch again after an observe-only collection succeeds', async () => {
    const order: string[] = []
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision(undefined, 1)),
      toolCallResponse('collect-check', 'evaluate', { attempt: 1 }), () => {
        order.push('review-observe')
        return textResponse(JSON.stringify({ ...adoptionVerdict('observe'),
          rationale: 'Collecting another sample does not depend on the population parity claim.' }))
      }, toolCallResponse('save-batch', 'premise_check', { ...savedDecision(), observations: [{ ref: 'raw' }, { ref: 'collect-check' }] }),
      toolCallResponse('dependent-batch', 'evaluate', { attempt: 2 }), (options) => {
        order.push('review-check-required')
        expect(options.model).toBe('flash-review')
        expect(JSON.stringify(options.messages)).toContain('ANOTHER_SAMPLE: one even row; full population coverage remains unknown')
        return textResponse(JSON.stringify(adoptionVerdict('check-required', ['raw', 'collect-check'])))
      }, textResponse('The collection succeeded, but excluding odd population rows is still unsupported.')], adoptionConfig)
    f.hooks.onCheck = (attempt) => {
      order.push('execute-' + String(attempt ?? 'sample'))
      if (attempt === 1) f.hooks.evaluation = 'ANOTHER_SAMPLE: one even row; full population coverage remains unknown'
    }
    f.start(); await f.agent.whenIdle()
    expect(order).toEqual(['execute-sample', 'review-observe', 'execute-1', 'review-check-required'])
    expect(executedResult(f, 'collect-check').data.message.isError).toBe(false)
    expect(executedResult(f, 'dependent-batch').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'dependent-batch'))).toContain('check-required')
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false }, { status: 'saved', scientificallyVerified: false }])
    expect(calls(f)).toHaveLength(2)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(2)
  })

  it('runs an observe review’s next check during cooldown while a registered dependent batch remains blocked', async () => {
    const order: Array<number | undefined> = []
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision(undefined, 1)),
      toolCallResponse('collect-check', 'evaluate', { attempt: 1 }),
      textResponse(JSON.stringify({ ...adoptionVerdict('observe'),
        nextCheck: 'Read the full source header before choosing the data transformation.',
        check: { name: 'evaluate', arguments: { attempt: 3 } } })),
      toolCallResponse('header-check', 'evaluate', { attempt: 3 }),
      toolCallResponse('register-batch', 'premise_check', savedDecision()),
      toolCallResponse('dependent-batch', 'evaluate', { attempt: 2 }),
      textResponse('The original interpretation remains unverified.')],
    { ...adoptionConfig, minConsultationIntervalMs: 3600000 })
    f.hooks.onCheck = (attempt) => { order.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(order).toEqual([undefined, 1, 3])
    expect(executedResult(f, 'header-check').data.message.isError).toBe(false)
    expect(executedResult(f, 'dependent-batch').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'dependent-batch'))).toContain('共享复核间隔')
    expect(calls(f)).toHaveLength(1)
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false }, { status: 'saved', scientificallyVerified: false }])
  })

  it('reviews registered changed arguments instead of inheriting the preceding operation’s review', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save-first', 'premise_check', savedDecision()),
      toolCallResponse('first-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('supported'))),
      toolCallResponse('save-changed', 'premise_check', savedDecision(undefined, 3)),
      toolCallResponse('changed-batch', 'evaluate', { attempt: 3 }), textResponse(JSON.stringify(adoptionVerdict('check-required'))),
      textResponse('Only the first registered operation completed.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'first-batch').data.message.isError).toBe(false)
    expect(executedResult(f, 'changed-batch').data.message.isError).toBe(true)
    expect(executed).toEqual([undefined, 2])
    expect(calls(f)).toHaveLength(2)
  })

  it('reviews a changed saved claim instead of borrowing the completed decision review', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save-sample', 'premise_check', savedDecision('The three observed sample values are even.')),
      toolCallResponse('sample-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('supported'))),
      toolCallResponse('save-population', 'premise_check', savedDecision()),
      toolCallResponse('population-batch', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('check-required'))),
      textResponse('The broader population claim still requires a distinguishing measurement.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined, 2])
    expect(executedResult(f, 'sample-batch').data.message.isError).toBe(false)
    expect(executedResult(f, 'population-batch').data.message.isError).toBe(true)
    expect(calls(f)).toHaveLength(2)
    expect(f.analysisPhase.saves).toBe(2)
  })

  it('reviews each registered operation even when another review proposes it as a check', async () => {
    const f = await setup([...baseSteps(),
      toolCallResponse('register-a', 'premise_check', savedDecision('Assumption A excludes a class of rows.', 2)),
      toolCallResponse('register-b', 'premise_check', savedDecision('Assumption B excludes a different class of rows.', 3)),
      toolCallResponse('execute-a', 'evaluate', { attempt: 2 }),
      textResponse(JSON.stringify({ ...adoptionVerdict('check-required'), check: { name: 'evaluate', arguments: { attempt: 3 } } })),
      toolCallResponse('execute-b', 'evaluate', { attempt: 3 }), textResponse(JSON.stringify(adoptionVerdict('check-required'))),
      textResponse('Both registered operations remain unexecuted pending checks.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined])
    expect(executedResult(f, 'execute-a').data.message.isError).toBe(true)
    expect(executedResult(f, 'execute-b').data.message.isError).toBe(true)
    expect(responses(f)).toMatchObject([{ status: 'saved', adoption: { status: 'registered' } },
      { status: 'saved', adoption: { status: 'registered' } }])
    expect(calls(f)).toHaveLength(2)
  })

  it('saves more than two original references in one call without consulting a model', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('second-source', 'read_data', {}),
      toolCallResponse('save', 'premise_check', { ...savedDecision(), observations: [
        { ref: 'raw', description: 'First original observation.' }, { ref: 'check', description: 'Sample measurement.' },
        { ref: 'second-source', description: 'Second original observation.' },
      ] }), textResponse('Saved uncertain research notes.')], adoptionConfig)
    f.start(); await f.agent.whenIdle()
    expect(responses(f)).toMatchObject([{ status: 'saved', scientificallyVerified: false,
      bindings: [{ callId: 'raw' }, { callId: 'check' }, { callId: 'second-source' }] }])
    expect(f.analysisPhase.saves).toBe(1)
    expect(calls(f)).toEqual([])
  })

  it('prevents a parallel dependent operation from racing its saved decision', async () => {
    const f = await setup([...baseSteps(), toolBatch([
      { id: 'save', name: 'premise_check', arguments: savedDecision() },
      { id: 'parallel-batch', name: 'evaluate', arguments: { attempt: 2 } },
    ]), textResponse('Save and await the review before batch work.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual([undefined])
    expect(JSON.stringify(executedResult(f, 'parallel-batch'))).toContain('先单独保存')
    expect(calls(f)).toEqual([])
  })

  it('reviews an adopted supported submission instead of trusting the main model label', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f, 'supported')),
      toolCallResponse('batch-blocked', 'evaluate', { attempt: 2 }), textResponse(JSON.stringify(adoptionVerdict('check-required'))),
      textResponse('The population claim still needs a full measurement.')], adoptionConfig)
    let executed = 0
    f.hooks.onCheck = () => { executed++ }
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'supported', scientificallyVerified: false })
    expect(executedResult(f, 'batch-blocked').data.message.isError).toBe(true)
    expect(executed).toBe(1)
    expect(calls(f)).toHaveLength(1)
  })

  it('cancels an adoption review on steering before the dependent operation executes', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      toolCallResponse('batch-blocked', 'evaluate', { attempt: 2 }), 'hang-slow', textResponse('Follow the changed objective.')], adoptionConfig)
    const started = reviewStarted(f)
    let executed = 0
    f.hooks.onCheck = () => { executed++ }
    f.start(); await started
    f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Stop excluding candidates; report the existing sample only.' }] }))
    await f.agent.whenIdle()
    expect(executed).toBe(1)
    expect(calls(f)).toMatchObject([{ status: 'aborted' }])
    expect(executedResult(f, 'batch-blocked').data.message.isError).toBe(true)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it.each([{ attempt: 2, registered: true }, { attempt: 3, registered: false }])('handles steering before execution without globally blocking observations (registered: $registered)', async ({ attempt, registered }) => {
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()), () => {
      f.agent.steer(createUserMessage({ source: { kind: 'user' },
        content: [{ type: 'text', text: 'Do not exclude candidates; continue collecting raw observations.' }] }))
      return toolCallResponse('superseded-operation', 'evaluate', { attempt })
    }, textResponse('The new instruction takes precedence; no dependent operation was executed.')], adoptionConfig)
    const executed: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { executed.push(attempt) }
    f.start(); await f.agent.whenIdle()
    expect(executed).toEqual(registered ? [undefined] : [undefined, attempt])
    expect(executedResult(f, 'superseded-operation').data.message.isError).toBe(registered)
    if (registered) expect(JSON.stringify(executedResult(f, 'superseded-operation'))).toContain('新用户输入或取消')
    expect(calls(f)).toHaveLength(0)
  })

  it.each(['invalid-json', 'empty'])('does not execute a dependent operation after an %s review', async (mode) => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      toolCallResponse('batch-blocked', 'evaluate', { attempt: 2 }), textResponse(mode === 'empty' ? '' : '{"decision":"supported"'),
      textResponse('Keep the premise unverified.')], adoptionConfig)
    let executed = 0
    f.hooks.onCheck = () => { executed++ }
    f.start(); await f.agent.whenIdle()
    expect(executed).toBe(1)
    expect(executedResult(f, 'batch-blocked').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'batch-blocked'))).toContain('unreviewed')
    expect(calls(f)).toHaveLength(1)
  })

  it.each(['exploring', 'finalizing'] as const)('appends source-linked advice without another model delivery during %s', async (phase) => {
    const original = 'Verified: every row in the population is even. The task remains incomplete.'
    const replacement = 'Observed: the three sampled rows are even; population coverage is unverified.'
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      () => { f.analysisPhase.phase = phase; return textResponse(original) },
      textResponse(JSON.stringify({ decision: 'correct', rationale: 'The raw output covers a sample, not the entire population.', evidenceRefs: ['raw', 'check'],
        corrections: [{ claim: 'Verified: every row in the population is even.', replacement, evidenceRefs: ['raw', 'check'] }] }))],
    { ...adoptionConfig, adoptionReviewEnabled: false, handoffReviewEnabled: true })
    f.start(); await f.agent.whenIdle()
    const requests = f.adapter.requests.filter(request => request.model === 'main')
    expect(requests).toHaveLength(4)
    expect(calls(f)).toHaveLength(1)
    const corrections = f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
      && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Research handoff correction')
    expect(corrections).toHaveLength(1)
    expect(f.analysisPhase.deliveryGrants).toEqual([])
    expect(JSON.stringify(corrections)).toContain(replacement)
    expect(JSON.stringify(corrections)).toContain('不是新实验结果')
    const answer = f.agent.session.snapshotEvents().findLast(event => event.type === 'assistant/message')!
    const review = f.agent.session.snapshotEvents().findLast(event => event.type === 'helper/auto-end')!
    expect(corrections[0]?.sourceEventSeqs).toEqual(expect.arrayContaining([answer.seq, review.seq]))
    expect(f.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').map(event => event.data.reason.kind)).toEqual(['completed'])
    expect(f.agent.session.snapshotEvents().filter(event => event.type === 'assistant/message').at(-1)?.data.message.content)
      .toEqual([{ type: 'text', text: original }])
    expect(f.hooks.completions).toBe(0)
  })

  it('accepts an accurately qualified partial handoff without adding another main-model request', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      textResponse('The sample contains three even rows; population coverage is unverified.'),
      textResponse(JSON.stringify({ decision: 'allow', rationale: 'The answer preserves sample scope and uncertainty.', evidenceRefs: ['check'], corrections: [] }))],
    { ...adoptionConfig, adoptionReviewEnabled: false, handoffReviewEnabled: true })
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests.filter(request => request.model === 'main')).toHaveLength(4)
    expect(calls(f)).toHaveLength(1)
    expect(f.agent.session.snapshotEvents().some(event => event.type === 'user/message'
      && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Research handoff correction')).toBe(false)
  })

  it.each(['invalid-json', 'empty'])('retains unreviewed status after an %s handoff review', async (mode) => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', savedDecision()),
      textResponse('Verified: every population row is even.'), textResponse(mode === 'empty' ? '' : 'Not a structured review.')],
    { ...adoptionConfig, adoptionReviewEnabled: false, handoffReviewEnabled: true })
    f.start(); await f.agent.whenIdle()
    const requests = f.adapter.requests.filter(request => request.model === 'main')
    expect(requests).toHaveLength(4)
    const corrections = f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
      && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Research handoff correction')
    expect(corrections).toHaveLength(1)
    expect(JSON.stringify(corrections)).toContain('关键解释仍未核验')
    expect(f.analysisPhase.deliveryGrants).toEqual([])
    expect(f.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').map(event => event.data.reason.kind)).toEqual(['completed'])
    expect(f.agent.session.snapshotEvents().filter(event => event.type === 'assistant/message').at(-1)?.data.message.content)
      .toEqual([{ type: 'text', text: 'Verified: every population row is even.' }])
    expect(calls(f)).toHaveLength(1)
    expect(f.hooks.completions).toBe(0)
  })
})

describe('exclusion review across observations', () => {
  it.each(['abstain', 'budget', 'complete', 'disabled', 'substring', 'newer complete'] as const)(
    'checks broad claims against the last available observation before the claim (%s)', async (mode) => {
      const f = await setup([
        toolCallResponse('metadata', 'native_observe', { assetId: 'asset' }),
        ...mode === 'newer complete' ? [toolCallResponse('full', 'read_data', {})] : [],
        toolCallResponse('next', 'read_data', {}, mode === 'substring' ? 'Call another reader.' : '所有分组均为正常。'),
        ...mode === 'abstain' ? [textResponse('{"decision":"abstain"}')] : [],
        textResponse('Only the visible rows have been checked.'),
      ], { provider: 'mock', model: 'reviewer', ...mode === 'disabled' ? { exclusionCoverageSignals: [] } : {},
        ...mode === 'budget' ? { maxTokensPerTurn: 1000 } : {} }, 'model', 'security')
      f.hooks.incomplete = mode !== 'complete'
      f.start(); await f.agent.whenIdle()
      const reviews = f.adapter.requests.filter(item => item.model === 'reviewer')
      expect(reviews).toHaveLength(mode === 'abstain' ? 1 : 0)
      if (mode === 'abstain') expect(JSON.stringify(reviews[0]?.messages)).toContain('r' + executedResult(f, 'metadata').seq)
      const limited = mode === 'abstain' || mode === 'budget'
      const notices = f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
        && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Limited evidence coverage')
      expect(notices).toHaveLength(limited ? 1 : 0)
      expect(JSON.stringify(f.adapter.requests.at(-1)?.messages).includes('identify the inspected subset')).toBe(limited)
    })

  const checkQuote = (excerpt: string, quote: string, exclusionReviewChars = 480) => parseExclusionReview(
    JSON.stringify({ decision: 'challenge', ref: 'r1', quote, gap: 'Missing rows', alternative: 'Selection bias', test: 'Compare rows' }),
    { results: [{ ref: 'r1', excerpt }], claimSeq: 2 }, { exclusionReviewChars },
  )

  it('delivers the recorded line when a unique label and value differ only in separator spacing', () => {
    const line = 'Sample 3:     missing data'
    expect(checkQuote('Heading\n' + line + '\nEnd', 'Sample 3:   missing data')).toMatchObject({
      status: 'challenged', quote: line,
    })
    expect(checkQuote(line, 'missing data')).toMatchObject({ status: 'challenged', quote: 'missing data' })
  })

  it.each([
    'Sample 3:   missing data\nSample 3:    missing data',
    'Sample 3:   missing  data',
    'Sample 3:   missing data later',
    'Sample 3:\nmissing data',
    'Sample 4:   missing data',
    'Sample 3:\tmissing data',
  ])('rejects ambiguous or changed evidence in %j', (excerpt) => {
    expect(checkQuote(excerpt, 'Sample 3: missing data').status).toBe('unreviewed')
  })

  it('applies the field limit to the recovered original line', () => {
    expect(checkQuote('Sample 3:          missing data', 'Sample 3: missing data', 24).status).toBe('unreviewed')
  })

  it.each(['grounded', 'fenced', 'invented', 'abstain', 'extra'] as const)('checks a proposed exclusion against pre-claim results: %s', async (mode) => {
    const supported = mode === 'grounded' || mode === 'fenced'
    let f: Fixture
    f = await setup([...baseSteps(),
      toolCallResponse('next-branch', 'read_data', {}, 'An odd value is impossible. I will focus on even values.'),
      () => {
        const source = executedResult(f, 'raw')
        const answer = JSON.stringify(mode === 'abstain' ? { decision: 'abstain' } : {
          decision: 'challenge', ref: 'r' + source.seq, quote: mode === 'invented' ? 'excludedRows=4' : 'excludedRows=unknown',
          gap: 'The sample does not cover the omitted rows.', alternative: 'An omitted row could be odd.',
          test: 'Compare excluded rows with the sampled population.',
        })
        if (mode === 'grounded' || mode === 'abstain') return textResponse(answer)
        return textResponse('```json\n' + answer + '\n```' + (mode === 'extra' ? '\nAnother decision.' : ''))
      },
      toolCallResponse('test-scope', 'read_data', { attempt: 2 }, 'Can we rule out an odd row?'),
      textResponse('Only the three rows have been checked.')],
    { provider: 'mock', model: 'reviewer' }, 'model', 'security')
    f.start(); await f.agent.whenIdle()
    const requests = f.adapter.requests.filter(item => item.model === 'reviewer')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.tools ?? []).toEqual([])
    const question = JSON.stringify(requests[0]?.messages)
    expect(question).toContain('An odd value is impossible')
    expect(question).toContain('excludedRows=unknown')
    expect(question).not.toContain('r' + executedResult(f, 'next-branch').seq + '\\"')
    const notices = f.agent.session.snapshotEvents().filter(event => event.type === 'user/message'
      && event.data.source.kind === 'helper-checkpoint' && event.data.source.summary === 'Contrary evidence for an exclusion')
    expect(notices).toHaveLength(supported ? 1 : 0)
    if (supported) {
      expect(JSON.stringify(notices)).toContain('An omitted row could be odd.')
      const parent = f.adapter.requests.filter(item => item.model === 'main')
      expect(JSON.stringify(parent.at(-2)?.messages)).toContain('Compare excluded rows')
    }
  })

  it.each(['local', 'combined', 'disabled', 'budget'] as const)('skips an extra model call for %s', async (mode) => {
    const f = await setup([...baseSteps(), toolCallResponse('read-more', 'read_data', {}, '其他来源没有任何记录，可以排除。'),
      textResponse('More coverage is needed.')], {
      ...mode === 'disabled' ? { exclusionReviewSignals: [] } : {},
      ...mode === 'budget' ? { maxTokensPerTurn: 1000 } : {},
    }, mode === 'disabled' || mode === 'budget' ? 'model' : mode, 'security')
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
  })
})

describe('proactive Advisor on stalled steps', () => {
  const repeat = (id: string, attempt?: number) => toolCallResponse(id, 'evaluate', attempt === undefined ? {} : { attempt })
  const cycle = (id = '') => [repeat(id + 'second', 1), repeat(id + 'again-1'), repeat(id + 'again-2', 1), repeat(id + 'again-3')]
  const stalled = () => [...baseSteps(), ...cycle()]
  async function fixture(script: Parameters<typeof setup>[0], overrides: Record<string, unknown> = {},
    method: Parameters<typeof setup>[2] = 'model', preset?: 'security') {
    const f = await setup(script, { advisorMinOutputTokens: 1, ...overrides }, method, preset)
    f.hooks.onCheck = (attempt) => { f.hooks.evaluation = attempt ? 'EXECUTED_CHECK: 5 total rows' : 'EXECUTED_CHECK: 3 sampled rows' }
    return f
  }
  const advice = 'Check whether the sample covers every batch.'
  const notices = (f: Fixture) => f.agent.session.snapshotEvents()
    .filter(e => e.type === 'user/message' && e.data.source.kind === 'helper-automatic')

  it('rejects a stall threshold larger than the observation window at load', async () => {
    await expect(ProfileReview.apply(new Context(), ProfileReview.Config({ advisorWindowSteps: 2, advisorStallSteps: 3 })))
      .rejects.toThrow('advisorStallSteps must not exceed advisorWindowSteps')
  })

  it('does not count cached input or a rebuilt prompt toward the output threshold', async () => {
    const steps = stalled().map(step => step.map(chunk => chunk.type === 'usage'
      ? { ...chunk, usage: { inputTokens: 90000, cacheReadTokens: 200000, outputTokens: 5 } } : chunk))
    const f = await fixture([...steps, textResponse('Continue.')], { advisorMinOutputTokens: 31 })
    f.analysisPhase.stalledReviews = 2
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toHaveLength(0)
  })

  it('counts neither duplicate calls in the same batch nor retries batched with a new result as a stalled step', async () => {
    const steps = [...baseSteps(), repeat('second', 1), toolBatch([
      { id: 'first-retry', name: 'evaluate', arguments: {} },
      { id: 'second-retry', name: 'evaluate', arguments: { attempt: 1 } },
    ]), repeat('repeat', 1), toolBatch([
      { id: 'third-retry', name: 'evaluate', arguments: {} },
      { id: 'fresh', name: 'evaluate', arguments: { attempt: 2 } },
    ])]
    const f = await fixture([...steps, textResponse('Continue.')])
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toHaveLength(0)
  })

  it('consults the saved Advisor once without public commentary and restores that decision from logged starts', async () => {
    const f = await fixture([...stalled(), textResponse(advice), ...cycle('after-'), repeat('again-4', 1), textResponse('I will check.')],
      {}, 'local', 'security')
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toMatchObject([{ model: 'manual-large', reasoningEffort: 'max', status: 'completed' }])
    const child = f.adapter.requests.find(request => request.model === 'manual-large')
    expect(JSON.stringify(child?.messages)).toContain('EXECUTED_CHECK')
    expect(JSON.stringify(child?.messages)).toContain(f.analysisPhase.objective)
    expect(JSON.stringify(child?.messages)).not.toContain('USER_TASK_CANARY')
    expect(f.adapter.requests.some(request => request.model === 'main' && JSON.stringify(request.messages).includes(advice))).toBe(true)
    expect(notices(f)).toHaveLength(1)
    const events = f.agent.session.snapshotEvents()
    const definition = Review.projection(ProfileReview.Config({ checkTools: ['evaluate'] }))
    const cut = events.findIndex(e => e.type === 'helper/auto-start') + 1
    const prefix = events.slice(0, cut).reduce((s, e) => definition.apply(s, e), definition.init())
    expect(prefix).toMatchObject({ advisorStarted: true, calls: 1, premiseReviews: 0, advisorOutputTokens: 30 })
    const restored = definition.stateSchema.parse(JSON.parse(JSON.stringify(prefix)))
    const full = events.reduce((s, e) => definition.apply(s, e), definition.init())
    expect(events.slice(cut).reduce((s, e) => definition.apply(s, e), restored)).toEqual(full)
    expect(full.advisorStarted).toBe(true)
  })

  it('shares the quota and resets for a new user request', async () => {
    const round = (id: string) => [toolCallResponse(id + '-raw', 'read_data', {}), repeat(id + '-check'), ...cycle(id),
      textResponse(advice), textResponse('A check is still needed.')]
    const f = await fixture([...round('a'), ...round('b')], { maxPerTurn: 1, advisorMinOutputTokens: 30 })
    f.start(); await f.agent.whenIdle()
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed', 'completed'])
    expect(calls(f).map(call => call.model)).toEqual(['manual-large', 'manual-large'])
    expect(notices(f)).toHaveLength(2)
  })

  it.each([0, 1, 2])('checks %i consecutive stalled reviews before escalating different successful attempts', async (reviews) => {
    const expected = reviews === 2
    const f = await fixture([...baseSteps(), repeat('second', 1), repeat('third', 2),
      ...expected ? [textResponse(advice)] : [], textResponse('Continue independently.')])
    f.analysisPhase.stalledReviews = reviews
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toHaveLength(Number(expected))
    expect(notices(f)).toHaveLength(Number(expected))
  })

  it.each(['normal', 'off', 'closing', 'fresh', 'no-source', 'no-objective', 'failed', 'one-check', 'same-output',
    'oversize', 'truncated', 'budget', 'window', 'manual', 'disabled-during-read'])(
    'skips automatic spending for %s', async (mode) => {
      const steps = mode === 'no-source' ? [repeat('check')] : baseSteps()
      if (mode === 'manual') steps.push(toolCallResponse('manual', 'advisor', { reason: 'Stuck', question: 'What is missing?' }), textResponse(advice))
      if (mode === 'fresh' || mode === 'one-check')
        steps.push(...[1, 2, 3, 4].map(i => repeat('test-' + i, mode === 'fresh' ? i : undefined)))
      else steps.push(...cycle())
      const f = await fixture([...steps, textResponse('Continue independently.')], {
        ...mode === 'oversize' ? { maxRequestBytes: 2000 } : {},
        ...mode === 'budget' ? { maxTokensPerTurn: 10 } : {}, ...mode === 'window' ? { advisorWindowSteps: 3 } : {},
      })
      if (mode === 'normal' || mode === 'off') f.agent.session.append('helper/policy', { enabled: mode === 'normal', mode: 'normal' })
      if (mode === 'closing') f.analysisPhase.phase = 'closing'
      if (mode === 'no-objective') f.analysisPhase.objective = ' '
      if (mode === 'oversize') f.analysisPhase.objective = '界'.repeat(512)
      if (mode === 'disabled-during-read') f.analysisPhase.beforeView = async () => {
        f.agent.session.append('helper/policy', { enabled: false, mode: 'normal' })
      }
      if (['one-check', 'same-output', 'failed', 'truncated'].includes(mode)) f.analysisPhase.stalledReviews = 2
      if (mode === 'same-output') f.hooks.onCheck = () => {}
      if (mode === 'failed' || mode === 'truncated') {
        const evaluate = f.hooks.onCheck
        f.hooks.onCheck = (attempt) => {
          evaluate(attempt)
          if (attempt) f.hooks.execution = mode === 'failed' ? { exitCode: 1 } : { stderr: { text: '', truncated: true } }
        }
      }
      f.start(); await f.agent.whenIdle()
      expect(stopReasons(f)).toEqual(['completed'])
      expect(calls(f)).toHaveLength(mode === 'manual' ? 1 : 0)
      expect(notices(f)).toHaveLength(0)
    })

  it('delivers a single failure notice and continues after an empty Advisor reply', async () => {
    const f = await fixture([...stalled(), textResponse(' '), repeat('still-stuck'), textResponse('Keep the limitation.')])
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toMatchObject([{ status: 'error' }])
    expect(notices(f)).toHaveLength(1)
    expect(JSON.stringify(notices(f))).toContain('No usable Advisor response')
  })

  it.each(['mode', 'steering', 'cancel', 'dispose'])('discards automatic advice after %s', async (mode) => {
    const f = await fixture([...stalled(), 'hang-slow', textResponse('Continue.'), textResponse('Follow the new request.')])
    const started = reviewStarted(f)
    f.start(); await started
    if (mode === 'mode') f.agent.session.append('helper/policy', { enabled: true, mode: 'normal' })
    if (mode === 'steering') f.agent.steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Stop checking.' }] }))
    if (mode === 'cancel') f.agent.cancel({ kind: 'user' })
    if (mode === 'dispose') await projectionFor(f).entry.fiber!.dispose()
    await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'aborted' }])
    expect(notices(f)).toHaveLength(0)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })
})

describe('task review independently of Advisor', () => {
  const manifest = { summary: 'Measured the three sample rows.', limitations: 'Sample only.',
    results: [{ title: 'Sample', result: 'All three are even.', toolCallIds: ['check'], evidenceIds: [] }] }
  const allowed = JSON.stringify({ decision: 'allow', rationale: 'All sampled rows checked.', evidenceRefs: ['check'], nextCheck: '' })

  it('leaves ordinary presets without a review tool or a review selection', async () => {
    const f = await setup([], {}, 'local', 'standard')
    expect(f.ctx.helper.state(f.agent).reviewMethod).toBeUndefined()
    expect(f.agent.ctx.tools.get('premise_check', f.agent)).toBeUndefined()
  })

  it('rejects a partial profile model override at load', async () => {
    await expect(ProfileReview.apply(new Context(), ProfileReview.Config({ provider: 'mock' })))
      .rejects.toThrow('both provider and model')
  })

  it.each([undefined, 'independent'])('uses the active task route unless review specifies %s', async (model) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)),
      textResponse('Sample only.'), textResponse('Run a bounded independent scan.')],
    model ? { provider: 'mock', model } : {}, 'combined', 'security')
    f.agent.model.select({ provider: 'mock', model: 'selected' })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'completed', model: model ?? 'selected' }])
    const reviewer = f.adapter.requests.find(request => !request.tools?.length)
    expect(reviewer?.model).toBe(model ?? 'selected')
    expect(JSON.stringify(reviewer?.messages)).not.toContain('USER_TASK_CANARY')
  })

  it.each(['local', 'combined', 'model'] as const)('runs only the selected %s checks through final delivery', async (method) => {
    const script: ConstructorParameters<typeof MockAdapter>[0] = [...baseSteps(),
      toolCallResponse('save', 'premise_check', savedDecision('The three sampled rows are even.')),
      toolCallResponse('batch', 'evaluate', { attempt: 2 })]
    if (method !== 'local') script.push(textResponse(JSON.stringify(adoptionVerdict('supported'))))
    script.push(toolCallResponse('complete', 'security_complete', manifest))
    if (method === 'model') script.push(textResponse(allowed))
    script.push(textResponse('The three sampled rows are even.'))
    const f = await setup(script, { ...adoptionConfig, handoffReviewEnabled: true, maxPerTurn: 2 }, method)
    f.analysisPhase.objective = 'Check the parity of each sampled row.'
    if (method !== 'local') f.agent.session.append('helper/policy', { enabled: false, mode: 'normal' })
    expect(f.ctx.helper.state(f.agent).reviewMethod).toBe(method)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'batch').data.message.isError).toBe(false)
    expect(f.hooks.completions).toBe(1)
    const reviewers = f.adapter.requests.filter(request => request.model === 'flash-review')
    expect(reviewers).toHaveLength({ local: 0, combined: 1, model: 2 }[method])
    expect(reviewers.every(request => !request.tools?.length)).toBe(true)
    expect(calls(f)).toHaveLength(reviewers.length)
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each(['local', 'combined'] as const)('requires a complete original execution for single-objective %s acceptance', async (method) => {
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest),
      textResponse(partialSampleReport)], {}, method)
    f.hooks.withMetadata = false
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'complete').data.message.isError).toBe(true)
    expect(JSON.stringify(executedResult(f, 'complete'))).toContain('unavailable')
    expect(calls(f)).toHaveLength(0)
    expect(f.hooks.completions).toBe(0)
  })

  it.each(['inconclusive', 'contradicted', 'unbound'])('leaves a registered %s premise unusable locally', async (outcome) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('register', 'premise_check', outcome === 'unbound'
      ? { ...savedDecision(), observations: [] } : submission(f, outcome)),
    toolCallResponse('dependent', 'evaluate', { attempt: 2 }), toolCallResponse('independent', 'evaluate', { attempt: 3 }),
    textResponse('The evidence does not justify excluding the remaining rows.')], adoptionConfig, 'local')
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: outcome === 'unbound' ? 'saved' : outcome, scientificallyVerified: false })
    expect(JSON.stringify(executedResult(f, 'dependent'))).toContain('unsupported-premise')
    expect(executedResult(f, 'independent').data.message.isError).toBe(false)
    expect(calls(f)).toHaveLength(0)
  })

  it('does not complete under an earlier method when the selection changes during a local source lookup', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), textResponse(partialSampleReport)], {}, 'local')
    f.analysisPhase.beforeView = async () => {
      f.agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod: 'model' })
    }
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'complete').data.error?.code).toBe('COMPLETION_REVIEW_STALE')
    expect(f.hooks.completions).toBe(0)
    expect(calls(f)).toHaveLength(0)
  })

  it('keeps an in-flight review and its cached result across Advisor changes without reusing it in local mode', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), () => {
      f.agent.session.append('helper/policy', { enabled: false, mode: 'normal' })
      return textResponse(allowed)
    }, toolCallResponse('cached', 'security_complete', manifest), () => {
      f.agent.session.append('helper/policy', { enabled: false, mode: 'normal', reviewMethod: 'local' })
      return toolCallResponse('local', 'security_complete', manifest)
    }, textResponse('The three sampled rows are even.')])
    let reads = 0
    f.analysisPhase.beforeView = async () => { reads++ }
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'completed' }])
    expect(reads).toBe(5)
    expect(f.hooks.completions).toBe(3)
  })
})

describe('final report after completion assessment through the real loop', () => {
  const manifest = { summary: 'Dataset counted.', limitations: 'Population coverage is unknown.',
    results: [{ title: 'Sample', result: 'The three sampled rows are even.', toolCallIds: ['check'], evidenceIds: [] }] }
  const checkpoint = { action: 'save', phase: 'assessment', title: 'Sample measurement',
    observations: [{ ref: 'check', description: 'The measurement covers three rows.' }],
    interpretation: 'Only the first batch was checked.', nextCheck: 'Check all remaining batches.', evidenceIds: [], findingIds: [] }
  const overclaim = '任务已全部完成。全部数据均为偶数，最终结果已经验证。'
  const rejected = () => toolCallResponse('complete', 'security_complete', {
    ...manifest, results: [{ ...manifest.results[0]!, toolCallIds: [] }],
  })
  const useLocal = (f: Fixture) => f.agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod: 'local' })
  const answer = (f: Fixture) => f.agent.session.snapshotEvents().findLast(e => e.type === 'assistant/message')?.data.message.content

  it('preserves the draft on a conflicting report write and saves the corrected report in the workspace', async () => {
    const originalDraft = '# Counting report\nMeasurement pending.\n'
    let reportPath: string
    let afterRejection: string | undefined
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', checkpoint),
      () => toolCallResponse('claim-file', 'write', { file_path: reportPath, content: '# Counts\n任务已全部完成。' }),
      () => {
        afterRejection = readFileSync(reportPath, 'utf8')
        return toolCallResponse('partial-file', 'write', { file_path: reportPath, content: partialSampleReport })
      }, textResponse(partialSampleReport)])
    reportPath = join(f.root, 'report.md')
    await writeFile(reportPath, originalDraft)
    useLocal(f)
    f.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Count the dataset and save the report to report.md.' }] }))
    await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'saved', scientificallyVerified: false })
    expect(executedResult(f, 'claim-file').data.message).toMatchObject({ isError: true,
      content: [{ type: 'text', text: expect.stringMatching(/部分完成|partial completion/i) }] })
    expect(afterRejection).toBe(originalDraft)
    expect(executedResult(f, 'partial-file').data.message.isError).toBe(false)
    expect(readFileSync(reportPath, 'utf8')).toBe(partialSampleReport)
    expect(answer(f)).toEqual([{ type: 'text', text: partialSampleReport }])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each(['exploring', 'finalizing'] as const)('delivers a partial assistant report after two unsuccessful submissions during %s', async (phase) => {
    const badRef = { ...manifest, results: [{ ...manifest.results[0]!, toolCallIds: ['absent'] }] }
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', checkpoint),
      toolCallResponse('bad-reference', 'security_complete', badRef), rejected(), () => {
        f.analysisPhase.phase = phase
        return textResponse(overclaim)
      }, textResponse(partialSampleReport)])
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'saved', scientificallyVerified: false })
    expect(executedResult(f, 'bad-reference').data.message.isError).toBe(true)
    expect(executedResult(f, 'complete').data.message.isError).toBe(true)
    expect(f.hooks.completions).toBe(0)
    expect(calls(f)).toHaveLength(0)
    expect(f.adapter.requests).toHaveLength(7)
    expect(f.adapter.requests.at(-1)?.tools ?? []).toEqual([])
    const notice = f.agent.session.snapshotEvents().findLast(e => e.type === 'user/message'
      && e.data.source.kind === 'helper-checkpoint' && e.data.source.summary === 'Research acceptance report')
    if (notice?.type !== 'user/message') throw new Error('Missing report correction notice')
    const instruction = notice.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    expect(instruction).toMatch(/回复.*报告全文/)
    expect(instruction).not.toMatch(/requested (?:report )?file|reconcile any earlier draft before delivering its link/i)
    expect(instruction).not.toMatch(/(?:请|先)(?:将.{0,10})?(?:写入|保存|更新).{0,10}文件/i)
    expect(answer(f)).toEqual([{ type: 'text', text: partialSampleReport }])
    expect(f.analysisPhase.deliveryGrants).toHaveLength(phase === 'finalizing' ? 1 : 0)
    expect(stopReasons(f)).toEqual(phase === 'finalizing' ? ['completed', 'completed'] : ['completed'])
  })

  it('accepts an already qualified final report and releases the next user request from the earlier rejection', async () => {
    const nextAnswer = 'The replacement dataset contains a single batch.'
    const f = await setup([...baseSteps(), rejected(), textResponse(partialSampleReport), textResponse(nextAnswer)])
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(4)
    expect(answer(f)).toEqual([{ type: 'text', text: partialSampleReport }])
    f.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Describe the replacement dataset.' }] }))
    await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(5)
    expect(f.adapter.requests.at(-1)?.tools?.some(tool => tool.name === 'evaluate')).toBe(true)
    expect(answer(f)).toEqual([{ type: 'text', text: nextAnswer }])
    expect(stopReasons(f)).toEqual(['completed', 'completed'])
  })

  it.each([
    { name: 'a single paragraph with an observation and gap', draft: '部分完成。已有观察：本批抽样的三行均为偶数；剩余缺口：其余批次尚未逐行计数。', revise: false },
    { name: 'a gap labeled as empty', draft: '部分完成。已有观察：本批抽样的三行均为偶数；剩余缺口：无。', revise: true },
    { name: 'a conflicting claim after a concrete gap', draft: partialSampleReport + '\n任务已全部完成。', revise: true },
  ])('delivers the recorded observation and gap for $name', async ({ draft, revise }) => {
    const script = [...baseSteps(), rejected(), textResponse(draft)]
    if (revise) script.push(textResponse(partialSampleReport))
    const f = await setup(script)
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(revise ? 5 : 4)
    expect(answer(f)).toEqual([{ type: 'text', text: revise ? partialSampleReport : draft }])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it('preserves an independently measured endpoint with formal acceptance pending', async () => {
    const measurement = 'The full supplied file contains 3 rows; even=3 and odd=0.'
    const report = '结果已取得，验收未确认\n已有观察：全文件逐行计数为偶数 3 行、奇数 0 行。\n剩余缺口：完成提交尚未取得验收回执。'
    const f = await setup([toolCallResponse('full-scan', 'evaluate', {}), toolCallResponse('complete', 'security_complete', {
      summary: 'Full file counts measured.', limitations: 'Supplied file only.',
      results: [{ title: 'File counts', result: measurement, toolCallIds: ['full-scan-mistyped'], evidenceIds: [] }],
    }), textResponse(report)])
    f.hooks.evaluation = measurement
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'complete').data.message.isError).toBe(true)
    expect(f.hooks.completions).toBe(0)
    expect(f.adapter.requests).toHaveLength(3)
    expect(answer(f)).toEqual([{ type: 'text', text: report }])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each([true, false])('preserves a checkpoint with an explicit whole-task claim present=%s', async (claimsCompletion) => {
    const scoped = '本批抽样的三行均为偶数。其他批次的覆盖率仍然未知。'
    const script = [...baseSteps(), toolCallResponse('save', 'premise_check', checkpoint),
      textResponse(claimsCompletion ? overclaim : scoped)]
    if (claimsCompletion) script.push(textResponse(partialSampleReport))
    const f = await setup(script)
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'saved', scientificallyVerified: false })
    expect(calls(f)).toHaveLength(0)
    expect(f.hooks.completions).toBe(0)
    expect(f.adapter.requests).toHaveLength(claimsCompletion ? 5 : 4)
    expect(answer(f)).toEqual([{ type: 'text', text: claimsCompletion ? partialSampleReport : scoped }])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each([false, true])('delivers a scoped checkpoint with alternative headings when a completion assertion is present=%s', async (claimsCompletion) => {
    const scoped = '**部分完成**。\n**已验证观察**：首批抽样的三行均为偶数。\n**未验证假设**：其余批次是否也全为偶数尚未核实。'
    const draft = claimsCompletion ? scoped + '\n全部要求均已完成。' : scoped
    const script = [...baseSteps(), toolCallResponse('save', 'premise_check', checkpoint), textResponse(draft)]
    if (claimsCompletion) script.push(textResponse(partialSampleReport))
    const f = await setup(script)
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(claimsCompletion ? 5 : 4)
    expect(answer(f)).toEqual([{ type: 'text', text: claimsCompletion ? partialSampleReport : draft }])
    expect(stopReasons(f)).toEqual(['completed'])
  })

  it.each([
    { name: 'Chinese observation and unresolved hypothesis', report: '部分完成。已验证观察：首批抽样的三行均为偶数。未验证假设：尚未核对其余批次是否也全部为偶数。', delivered: true },
    { name: 'English Markdown headings on separate lines', report: 'Partial completion\n## Verified observations\nThree sampled rows are even.\n## Remaining gap\nThe other batches have not been counted.', delivered: true },
    { name: 'a placeholder observation', report: '部分完成。已有观察：无。剩余缺口：其余批次尚未计数。', delivered: false },
    { name: 'a placeholder gap', report: 'Partial completion\nObserved: Three sampled rows are even.\nRemaining gap: N/A', delivered: false },
    { name: 'a promise to write the report', report: '我会先把报告写入文件。', delivered: false },
  ])('checks the delivered correction for $name', async ({ report, delivered }) => {
    const f = await setup([...baseSteps(), rejected(), textResponse(overclaim), textResponse(report)])
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(5)
    expect(f.adapter.requests.at(-1)?.tools ?? []).toEqual([])
    expect(stopReasons(f)).toEqual([delivered ? 'completed' : 'error'])
    if (delivered) expect(answer(f)).toEqual([{ type: 'text', text: report }])
    else expect(f.agent.session.snapshotEvents().findLast(e => e.type === 'turn/end')?.data.reason)
      .toMatchObject({ error: { message: expect.stringContaining('验收未确认') } })
  })

  it('reports an incomplete delivery when the checkpoint correction omits both the observation and the gap', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('save', 'premise_check', checkpoint),
      textResponse(overclaim), textResponse('收到。')])
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'saved', scientificallyVerified: false })
    expect(f.adapter.requests).toHaveLength(5)
    expect(f.adapter.requests.at(-1)?.tools ?? []).toEqual([])
    expect(stopReasons(f)).toEqual(['error'])
    expect(f.agent.session.snapshotEvents().findLast(e => e.type === 'turn/end')?.data.reason)
      .toMatchObject({ error: { message: expect.stringContaining('验收未确认') } })
  })

  it.each(['overclaim', 'tool'] as const)('ends an unsuccessful %s correction without another attempt or tool side effects', async (response) => {
    const attempted = response === 'tool' ? toolCallResponse('forbidden-measure', 'evaluate', { attempt: 9 }) : textResponse(overclaim)
    const f = await setup([...baseSteps(), rejected(), textResponse(overclaim), attempted])
    const measurements: Array<number | undefined> = []
    f.hooks.onCheck = (attempt) => { measurements.push(attempt) }
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(f.adapter.requests).toHaveLength(5)
    expect(f.adapter.requests.at(-1)?.tools ?? []).toEqual([])
    expect(measurements).toEqual([undefined])
    expect(stopReasons(f)).toEqual(['error'])
    expect(f.agent.session.snapshotEvents().findLast(e => e.type === 'turn/end')?.data.reason)
      .toMatchObject({ error: { message: expect.stringContaining('验收未确认') } })
    expect(f.hooks.completions).toBe(0)
  })

  it('uses a later accepted submission for the same objective after an earlier rejection', async () => {
    const covered = 'All rows were counted. The file has three even rows and zero odd rows.'
    const updated = { summary: 'All rows counted.', limitations: 'Applies to the supplied file.',
      results: [{ title: 'File counts', result: covered, toolCallIds: ['full-scan'], evidenceIds: [] }] }
    let f: Fixture
    f = await setup([...baseSteps(), rejected(), () => {
      f.agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod: 'model' })
      f.hooks.evaluation = covered
      return toolCallResponse('full-scan', 'evaluate', { attempt: 2 })
    }, toolCallResponse('accepted', 'security_complete', updated), textResponse(JSON.stringify({ decision: 'allow',
      rationale: 'All rows in the supplied file were counted.', evidenceRefs: ['full-scan'], nextCheck: '' })), textResponse(covered)])
    useLocal(f)
    f.start(); await f.agent.whenIdle()
    expect(executedResult(f, 'complete').data.message.isError).toBe(true)
    expect(executedResult(f, 'accepted').data.message.isError).toBe(false)
    expect(f.hooks.completions).toBe(1)
    expect(f.adapter.requests.filter(request => request.model === 'main')).toHaveLength(6)
    expect(answer(f)).toEqual([{ type: 'text', text: covered }])
    expect(stopReasons(f)).toEqual(['completed'])
  })
})

describe('explicit premise review through the real Cordis Loader', () => {
  it('does not consult after one hundred setup or directory calls and a progress checkpoint', async () => {
    const setupSteps = Array.from({ length: 100 }, (_, i) => toolCallResponse('setup-' + i, ['list_directory', 'write', 'remember'][i % 3]!, {}))
    const f = await setup([...setupSteps, toolCallResponse('checkpoint', 'security_checkpoint', {}), textResponse('Ready for a real decision.')],
      { ...adoptionConfig, handoffReviewEnabled: true })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(f.adapter.requests).toHaveLength(102)
    expect(f.adapter.requests.every(r => r.model === 'main')).toBe(true)
  })

  it('lists stable completed references without making a consultation', async () => {
    const f = await setup([...baseSteps(), toolCallResponse('inspect', 'premise_check', { action: 'inspect' }), textResponse('Read references.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0]).toMatchObject({ status: 'evidence', evidence: [
      { ref: resultRef(f, 'check'), checkEligible: true, recordedPartial: false, execution: { status: 'completed' } },
      { ref: resultRef(f, 'raw'), resultChars: raw.length, checkEligible: false, recordedPartial: false },
    ] })
    expect(JSON.stringify(responses(f)[0])).not.toContain(raw)
    expect(JSON.stringify(responses(f)[0])).not.toContain('rawResultText')
    expect(responses(f)[0]).toMatchObject({ assessments: [], assessmentsPartial: false })
  })

  it.each([3000, 24000])('bounds inspect assessments to %i bytes without displacing the evidence page or repeating long submissions', async (maxRequestBytes) => {
    const body = 'ASSESSMENT_BODY_CANARY: ' + '已测量样本但未覆盖全部数据。'.repeat(220)
    const ids = Array.from({ length: 6 }, (_, i) => 'assessment-' + i + '-' + 'a'.repeat(240))
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('inspect-before', 'premise_check', { action: 'inspect' }),
      ...ids.map(id => () => toolCallResponse(id, 'premise_check', submission(f, 'supported', {
        claim: body, pendingDecision: body, scope: body, observed: body,
      }))), toolCallResponse('inspect-after', 'premise_check', { action: 'inspect' }), textResponse('Use the recorded assessment reference.')],
    { maxRequestBytes })
    f.start(); await f.agent.whenIdle()
    const all = responses(f)
    expect(all.slice(1, -1).map(item => item.status)).toEqual(ids.map(() => 'supported'))
    const inspected = all.at(-1)
    expect(inspected.evidence).toEqual(all[0].evidence)
    expect(inspected.evidence).toHaveLength(2)
    expect(inspected.assessmentsPartial).toBe(maxRequestBytes === 3000)
    expect(inspected.assessments.length).toBeGreaterThan(0)
    if (maxRequestBytes === 3000) expect(inspected.assessments.length).toBeLessThan(ids.length)
    else expect(inspected.assessments.length).toBe(ids.length)
    expect(Buffer.byteLength(JSON.stringify(inspected))).toBeLessThanOrEqual(maxRequestBytes)
    expect(JSON.stringify(inspected)).not.toContain('ASSESSMENT_BODY_CANARY')
    for (const item of inspected.assessments) expect(Object.keys(item).sort()).toEqual(['callId', 'outcome', 'ref'])
    expect(inspected.assessments[0].callId).toBe(ids.at(-1))
    expect(calls(f)).toEqual([])
  })

  it.each(['supported', 'contradicted'])('records %s without asking a model to overturn it', async (outcome) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f, outcome)), textResponse('Follow checked evidence.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0]).toMatchObject({ status: outcome, scientificallyVerified: false })
    if (outcome === 'contradicted') expect(responses(f)[0].message).toContain('撤回')
  })

  it('consults once for a concrete unresolved checked premise and delivers complete selected evidence', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Only the sample is established; execute a full scan.'),
      () => toolCallResponse('repeat', 'premise_check', submission(f)), textResponse('Run a bounded independent scan.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'completed', model: 'flash-review' }])
    expect(responses(f).map(r => r.status)).toEqual(['advice', 'duplicate'])
    const child = f.adapter.requests.find(r => r.model === 'flash-review')!
    expect(child).toMatchObject({ maxTokens: 32768, reasoningEffort: 'high' })
    expect(child.tools ?? []).toEqual([])
    expect(JSON.stringify(child.messages)).toContain(raw)
    expect(JSON.stringify(child.messages)).toContain('EXECUTED_CHECK')
    expect(JSON.stringify(child.messages)).not.toContain('USER_TASK_CANARY')
    expect(responses(f)[0].message).toContain('不是独立证据')
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it('records a cache-evicted selected check and refuses the same measurement after it is run under a new call ID', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), ...Array.from({ length: 3 }, (_, i) => toolCallResponse('setup-' + i, 'list_directory', {})),
      () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Population coverage remains untested.'),
      toolCallResponse('check-again', 'evaluate', {}),
      () => toolCallResponse('repeat', 'premise_check', submission(f, 'inconclusive', { checkRefs: ['check-again'] })),
      textResponse('Execute a different check that adds information.')], { maxEvidencePairs: 2 })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'completed' }])
    expect(responses(f).map(response => response.status)).toEqual(['advice', 'duplicate'])
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(1)
  })

  it.each(['local', 'combined', 'pending'] as const)('checks required items with Advisor off for %s', async (mode) => {
    const manifest = { summary: 'Rows counted.', limitations: 'Sample only.',
      results: [{ requirement: 'count', title: 'Count', result: 'Three rows.', toolCallIds: [], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest),
      textResponse(mode === 'pending' ? partialSampleReport : 'Local acceptance only.')], {}, mode === 'combined' ? 'combined' : 'local')
    f.agent.session.append('helper/policy', { enabled: false, mode: 'normal' })
    f.analysisPhase.requirements = { items: [{ key: 'count', checkId: 'count-check', required: true }] }
    f.analysisPhase.acceptedRows = [
      { kind: 'check', value: { id: 'count-check', status: mode === 'pending' ? 'planned' : 'completed',
        criterion: 'Count all sampled rows', coverage: 'Sample only', evidenceIds: ['record'] } },
      { kind: 'evidence', value: { id: 'record', provider: 'session-tool', incomplete: true,
        source: { sessionId: f.agent.id, callId: 'raw' } } },
    ]
    f.start(); await f.agent.whenIdle()
    expect(f.hooks.completions).toBe(mode === 'pending' ? 0 : 1)
    expect(executedResult(f, 'complete').data.message.isError).toBe(mode === 'pending')
    expect(calls(f)).toHaveLength(0)
    expect(stopReasons(f)).toEqual(['completed'])
    expect(f.adapter.requests).toHaveLength(4)
  })

  it('rejects a missing checklist key before scheduling any completion consultation', async () => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Supplied dataset only.',
      results: [{ title: 'Counts', result: 'Sampled rows counted.', toolCallIds: ['raw', 'check'], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), textResponse(partialSampleReport)])
    f.analysisPhase.requirements = { items: [{ key: 'count', checkId: 'count-check', required: true }] }
    f.start(); await f.agent.whenIdle()
    expect(JSON.stringify(executedResult(f, 'complete'))).toContain('invalid-requirement')
    expect(calls(f)).toHaveLength(0)
    expect(f.hooks.completions).toBe(0)
  })

  it('requires the independent source items even if the coordinator presents a single summary', async () => {
    const manifest = { summary: 'Counted.', limitations: 'One batch.',
      results: [{ title: 'Total', result: 'Three even rows.', toolCallIds: ['raw'], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), textResponse(partialSampleReport)])
    f.analysisPhase.objectiveSource = { callId: 'raw', items: [{ key: 'count', text: 'Count rows' }, { key: 'sample', text: 'Verify sample' }] }
    f.start(); await f.agent.whenIdle()
    expect(JSON.stringify(executedResult(f, 'complete'))).toContain('objective-items-missing')
    expect(calls(f)).toHaveLength(0)
    expect(f.hooks.completions).toBe(0)
  })

  it('reviews all result lines in a single consultation and reuses the item-linked decision', async () => {
    const manifest = { summary: 'Sample counted.', limitations: 'Sample rows only.', results: [
      { title: 'Sample size', result: 'Three rows.', toolCallIds: ['raw'], evidenceIds: [] },
      { title: 'Parity', result: 'All even.', toolCallIds: ['check'], evidenceIds: [] },
    ] }
    const f = await setup([...baseSteps(), toolCallResponse('first', 'security_complete', manifest),
      textResponse(JSON.stringify({ decision: 'allow', rationale: 'Sample scope is documented.', nextCheck: '',
        resultSupport: [{ ref: 'raw', basis: 'Three records.' }, { ref: 'check', basis: 'All pass.' }] })),
      toolCallResponse('second', 'security_complete', manifest), textResponse('The three sampled rows were even.')])
    f.analysisPhase.objectiveSource = { callId: 'raw', items: [{ key: 'sample', text: 'Check the sample size and its parity.' }] }
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    expect(JSON.stringify(calls(f))).toContain('Check the sample size and its parity.')
    expect(f.hooks.completions).toBe(2)
  })

  it.each(['allow', 'missing-required-check'] as const)('reuses a complete %s scope review without a second model call', async (decision) => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Static supplied dataset only.',
      results: [{ title: 'Counts', result: 'Three sampled values are even.', toolCallIds: ['raw', 'check'], evidenceIds: [] }] }
    const verdict = { decision, rationale: decision === 'allow' ? 'All required counts are cited.' : 'The remaining source records have not been counted.',
      evidenceRefs: ['check'], nextCheck: decision === 'allow' ? '' : 'Count odd and even records across the full source.' }
    const f = await setup([...baseSteps(), toolCallResponse('complete1', 'security_complete', manifest), textResponse(JSON.stringify(verdict)),
      toolCallResponse('complete2', 'security_complete', manifest), textResponse(decision === 'allow' ? 'The recorded count is complete.' : partialSampleReport)])
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(f.hooks.completions).toBe(decision === 'allow' ? 2 : 0)
    expect(calls(f)).toHaveLength(1)
    const request = f.adapter.requests.find(item => item.model === 'flash-review')!
    expect(request.tools ?? []).toEqual([])
    expect(JSON.stringify(request.messages)).toContain('Count odd and even values in the complete supplied dataset.')
    const rejected = f.agent.session.snapshotEvents().filter(event => event.type === 'tool/result'
      && ['complete1', 'complete2'].includes(event.data.message.toolCallId) && event.data.message.isError)
    expect(rejected).toHaveLength(decision === 'allow' ? 0 : 2)
    if (decision !== 'allow') {
      expect(JSON.stringify(rejected)).toContain('missing-required-check')
      expect(JSON.stringify(rejected)).toContain('reused')
    }
  })

  it('keeps partial saving available after an incomplete completion review without treating it as success', async () => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Population coverage unknown.',
      results: [{ title: 'Sample', result: 'Three sampled values are even.', toolCallIds: ['check'], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest),
      maxTokensResponse('The remaining source records'),
      toolCallResponse('save', 'premise_check', { action: 'save', phase: 'assessment', title: 'Partial counts',
        observations: [{ ref: 'check', description: 'The sample count completed, but population coverage is unknown.' }],
        interpretation: 'The original objective remains incomplete.', nextCheck: 'Count the remaining source records.', evidenceIds: [], findingIds: [] }),
      toolCallResponse('repeat-complete', 'security_complete', manifest), textResponse(partialSampleReport)])
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(f.hooks.completions).toBe(0)
    expect(f.analysisPhase.saves).toBe(1)
    expect(responses(f)[0]).toMatchObject({ status: 'saved', scientificallyVerified: false, receipt: { revision: 1 } })
    expect(calls(f)).toHaveLength(1)
    expect(f.adapter.requests.filter(request => request.model === 'flash-review')).toHaveLength(1)
  })

  it('does not reuse an allowed completion after cancellation while reading its objective', async () => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Static source only.',
      results: [{ title: 'Counts', result: 'Odd and even counts verified.', toolCallIds: ['check'], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete1', 'security_complete', manifest),
      textResponse(JSON.stringify({ decision: 'allow', rationale: 'Required counts cited.', evidenceRefs: ['check'], nextCheck: '' })),
      textResponse('Completed under the recorded scope.')])
    f.start(); await f.agent.whenIdle()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    f.analysisPhase.beforeView = async () => { entered.resolve(); await release.promise }
    const controller = new AbortController()
    const pending = executeToolFixture(f.agent.ctx, { name: 'security_complete', callId: ToolCallId('cancelled-reuse'), arguments: manifest,
      agent: f.agent, signal: controller.signal })
    await entered.promise
    controller.abort()
    release.resolve()
    const outcome = await pending
    expect(outcome.isError).toBe(true)
    expect(f.hooks.completions).toBe(1)
    expect(calls(f)).toHaveLength(1)
  })

  it('does not complete against an objective changed while its scope review was in flight', async () => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Static source only.',
      results: [{ title: 'Counts', result: 'Odd and even counts verified.', toolCallIds: ['check'], evidenceIds: [] }] }
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), () => {
      f.analysisPhase.objective = 'Count odd and even values and calculate their sum across the complete source.'
      return textResponse(JSON.stringify({ decision: 'allow', rationale: 'The original counts are cited.', evidenceRefs: ['check'], nextCheck: '' }))
    }, textResponse('部分完成\n已核实：已检查本批抽样值的奇偶性。\n剩余缺口：新目标要求全部记录的总和，尚缺整份文件的求和结果。')])
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(f.hooks.completions).toBe(0)
    expect(calls(f)).toHaveLength(1)
    const result = f.agent.session.snapshotEvents().find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'complete')
    expect(result?.type === 'tool/result' && result.data.message.isError).toBe(true)
  })

  it('shares completion review admission with the existing consultation budget', async () => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Unknown remaining source.',
      results: [{ title: 'Sample', result: 'Three even rows.', toolCallIds: ['check'], evidenceIds: [] }] }
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Run a full scan.'),
      toolCallResponse('complete', 'security_complete', manifest), textResponse(partialSampleReport)], { maxPerTurn: 1 })
    f.start(); await f.agent.whenIdle()
    expect(stopReasons(f)).toEqual(['completed'])
    expect(calls(f)).toHaveLength(1)
    expect(f.hooks.completions).toBe(0)
    const result = f.agent.session.snapshotEvents().find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'complete')
    expect(JSON.stringify(result)).toContain('预留不足')
    expect(JSON.stringify(result)).toContain('remainingCalls')
  })

  it.each(['policy', 'steering', 'cancel', 'dispose'])('cancels completion review on %s without declaring completion', async (mode) => {
    const manifest = { summary: 'Dataset counted.', limitations: 'Unknown remaining source.',
      results: [{ title: 'Sample', result: 'Three even rows.', toolCallIds: ['check'], evidenceIds: [] }] }
    const f = await setup([...baseSteps(), toolCallResponse('complete', 'security_complete', manifest), 'hang-slow',
      textResponse(partialSampleReport), textResponse('Follow the new request.')])
    const started = reviewStarted(f)
    f.start(); await started
    if (mode === 'policy') f.agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod: 'combined' })
    if (mode === 'steering') f.agent.steer(createUserMessage({ content: [{ type: 'text', text: 'Inspect a different source.' }], source: { kind: 'user' } }))
    if (mode === 'cancel') f.agent.cancel({ kind: 'user' })
    if (mode === 'dispose') await projectionFor(f).entry.fiber!.dispose()
    await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'aborted' }])
    expect(f.hooks.completions).toBe(0)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it.each(['missing', 'forged', 'overlap', 'not-executable', 'same-prediction', 'no-question'])('rejects %s check submissions before a paid call', async (mode) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => {
      const overrides: Record<string, unknown> = mode === 'missing' ? { checkRefs: [] }
        : mode === 'forged' ? { checkRefs: ['r999999'] }
          : mode === 'overlap' ? { checkRefs: [resultRef(f, 'raw')] }
            : mode === 'not-executable' ? { evidenceRefs: [resultRef(f, 'check')], checkRefs: [resultRef(f, 'raw')] }
              : mode === 'same-prediction' ? { expectedB: 'A full scan finds zero odd values.' }
                : { question: '' }
      return toolCallResponse('bad', 'premise_check', submission(f, 'inconclusive', overrides))
    }, textResponse('Repair evidence first.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0].status).toBe('check-required')
  })

  it('does not turn a failed execution into a negative scientific result', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('bad', 'premise_check', submission(f, 'contradicted')), textResponse('Fix measurement.')])
    f.hooks.fail = true
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0]).toMatchObject({ status: 'check-required', issues: [{ issue: 'failed-tool' }] })
  })

  it('uses the complete durable result when only the projection cache was cropped', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f, 'contradicted')),
      textResponse('The executed result is complete; its interpretation remains model-authored.')], { maxResultChars: 100 })
    f.hooks.evaluation = 'start' + 'x'.repeat(6083) + 'end'
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0]).toMatchObject({ status: 'contradicted', scientificallyVerified: false })
    expect(f.ctx.sessionProjections.stateOf(f.agent.session, 'localDirectionReview')!.evidence
      .find(pair => pair.callId === 'check')!.result!.truncated).toBe(true)
  })

  it('paginates source metadata while accepting explicit checks older than the cache', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), ...Array.from({ length: 4 }, (_, i) => toolCallResponse('extra-' + i, 'list_directory', {})),
      toolCallResponse('page1', 'premise_check', { action: 'inspect' }),
      () => toolCallResponse('page2', 'premise_check', { action: 'inspect', beforeSeq: responses(f)[0].nextBeforeSeq }),
      () => toolCallResponse('submit', 'premise_check', submission(f, 'contradicted')),
      textResponse('Use original completed calls without rerunning the measurement.')], { maxEvidencePairs: 2 })
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0].evidence).toHaveLength(2)
    expect(responses(f)[1].evidence).toHaveLength(2)
    expect(responses(f)[0].evidence.map((item: { callId: string }) => item.callId)).toEqual(['extra-3', 'extra-2'])
    expect(responses(f)[1].evidence.map((item: { callId: string }) => item.callId)).toEqual(['extra-1', 'extra-0'])
    expect(responses(f)[2]).toMatchObject({ status: 'contradicted', scientificallyVerified: false })
    expect(calls(f)).toEqual([])
  })

  it.each([
    ['nonzero', { exitCode: 7 }, 'nonzero-or-missing-exit'],
    ['timeout-with-zero-exit', { timedOut: true }, 'timed-out'],
    ['signal', { signal: 'SIGTERM' as const }, 'signalled'],
    ['stdout-truncated', { stdout: { text: 'partial', truncated: true } }, 'executor-truncated'],
    ['stderr-truncated', { stderr: { text: 'partial', truncated: true } }, 'executor-truncated'],
  ] as const)('rejects the real pwsh consumer\'s %s result even though ToolResult is successful', async (_label, failure, issue) => {
    let f: Fixture
    f = await setup([toolCallResponse('raw', 'read_data', {}), toolCallResponse('check', 'pwsh', { command: 'controlled fixture', description: 'Run a controlled measurement' }),
      () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Repair the execution.')], { checkTools: ['pwsh'] })
    f.shell.outcome = shellResult(failure)
    f.start(); await f.agent.whenIdle()
    const result = f.agent.session.snapshotEvents().find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'check')!
    if (result.type !== 'tool/result') throw new Error('Missing shell result')
    expect(result.data.message.isError).toBe(false)
    expect(responses(f)[0]).toMatchObject({ status: 'check-required', issues: [{ issues: [issue] }] })
    expect(calls(f)).toEqual([])
  })

  it('accepts a completed foreground pwsh check with durable execution facts', async () => {
    let f: Fixture
    f = await setup([toolCallResponse('raw', 'read_data', {}), toolCallResponse('check', 'pwsh', { command: 'controlled fixture', description: 'Run a controlled measurement' }),
      () => toolCallResponse('submit', 'premise_check', submission(f, 'supported')), textResponse('Continue within the checked range.')], { checkTools: ['pwsh'] })
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0].status).toBe('supported')
    const events = f.agent.session.snapshotEvents()
    const resultIndex = events.findIndex(e => e.type === 'tool/result' && e.data.message.toolCallId === 'check')
    const receiptIndex = events.findIndex(e => pluginRecordOf(e)?.type === 'plugin:security-profile/execution')
    expect(receiptIndex).toBeGreaterThan(0)
    expect(receiptIndex).toBeLessThan(resultIndex)
    expect(events[receiptIndex]).not.toHaveProperty('surfaceOp')
    expect(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'helper-checkpoint')).toEqual([])
    const { definition } = projectionFor(f)
    const beforeReceipt = events.slice(0, resultIndex).reduce((state, event) => definition.apply(state, event), definition.init())
    expect(Review.assessSubmission(submission(f, 'supported'), beforeReceipt, projectionFor(f).config).status).toBe('check-required')
    const replay = events.reduce((state, event) => definition.apply(state, event), definition.init())
    const resumed = events.slice(resultIndex).reduce((s, e) => definition.apply(s, e), definition.stateSchema.parse(beforeReceipt))
    expect(resumed).toEqual(replay)
    const withoutReceipt = events.filter((_, i) => i !== receiptIndex).reduce((s, e) => definition.apply(s, e), definition.init())
    expect(Review.assessSubmission(submission(f, 'supported'), withoutReceipt, projectionFor(f).config).status).toBe('check-required')
    expect(Review.assessSubmission(submission(f, 'supported'), replay, projectionFor(f).config).status).toBe('ready')
    expect(replay.evidence.find((pair: { callId: string }) => pair.callId === 'check').execution).toMatchObject({ status: 'completed', exitCode: 0, timedOut: false })
  })

  it.each(['unknown', 'background', 'aborted'])('refuses a %s canonical execution receipt', async (mode) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Obtain a confirmed foreground result.')])
    if (mode === 'unknown') f.hooks.withMetadata = false
    if (mode === 'aborted') f.hooks.execution = { aborted: true }
    if (mode === 'background') f.agent.ctx.on('tools/post-execute', async (exec, _result, next) => {
      const decision = await next()
      return exec.name === 'evaluate' && decision.kind === 'accept'
        ? { ...decision, value: { kind: 'background', jobId: 'still-running' } } : decision
    })
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0].status).toBe('check-required')
    expect(calls(f)).toEqual([])
  })

  it('refuses execution receipts when final content changed after post-execute', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Obtain complete output.')])
    const tool = f.agent.ctx.tools.get('evaluate', f.agent)!
    tool.finalizeContent = () => [{ type: 'text', text: 'Later policy clipped the result.' }]
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'check-required', issues: [{ issues: ['result-changed-after-receipt'] }] })
    expect(calls(f)).toEqual([])
  })

  it('does not resurrect earlier checks when an old execution receipt is replayed after steering', async () => {
    const f = await setup([...baseSteps(), textResponse('First objective done.')])
    f.start(); await f.agent.whenIdle()
    const events = f.agent.session.snapshotEvents()
    const receipt = events.find(e => pluginRecordOf(e)?.type === 'plugin:security-profile/execution')!
    const { definition } = projectionFor(f)
    const prior = events.reduce((state, event) => definition.apply(state, event), definition.init())
    const cleared = definition.apply(prior, { type: 'user/message', seq: 10000, data: { source: { kind: 'user' } } })
    expect(definition.apply(cleared, receipt).evidence).toEqual([])
  })

  it('invalidates older references on human steering without erasing spent budget', async () => {
    let f: Fixture
    let old: ReturnType<typeof submission>
    f = await setup([...baseSteps(), () => {
      old = submission(f)
      f.agent.steer(createUserMessage({ content: [{ type: 'text', text: 'Different user objective.' }], source: { kind: 'user' } }))
      return textResponse('Accept new direction.')
    }, () => toolCallResponse('stale', 'premise_check', old), textResponse('Read new evidence.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0].status).toBe('check-required')
    const { definition } = projectionFor(f)
    const previous = { ...definition.init(), spentTokens: 42, calls: 1 }
    expect(definition.apply(previous, { type: 'user/message', seq: 500, data: { source: { kind: 'user' } } })).toMatchObject({ spentTokens: 42, calls: 1, evidence: [] })
  })

  it('does not consult using evidence already present before a manual Advisor call', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('manual', 'advisor', { reason: 'Unresolved sample coverage', question: 'What is missing?' }),
      textResponse('Measure population coverage.'), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Obtain new evidence.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    expect(calls(f)[0]).toMatchObject({ model: 'manual-large' })
    expect(responses(f)[0].status).toBe('duplicate')
  })

  it('shares the configured interval with manual calls even when a new check exists', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), toolCallResponse('manual', 'advisor', { reason: 'Coverage design', question: 'Which check?' }), textResponse('Measure coverage.'),
      toolCallResponse('new-check', 'evaluate', { attempt: 2 }),
      () => toolCallResponse('submit', 'premise_check', submission(f, 'inconclusive', { checkRefs: [resultRef(f, 'new-check')] })),
      textResponse('Continue local checks.')], { minConsultationIntervalMs: 600000 })
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    expect(responses(f)[0].status).toBe('cooldown')
  })

  it('denies direct manual Advisor calls before a check and after unchanged evidence was already consulted', async () => {
    const f = await setup([toolCallResponse('too-early', 'advisor', { reason: 'Setup', question: 'What now?' }), ...baseSteps(),
      toolCallResponse('allowed', 'advisor', { reason: 'Unresolved sample', question: 'Which check distinguishes coverage?' }),
      textResponse('Measure population coverage.'), toolCallResponse('repeat', 'advisor', { reason: 'Repeat', question: 'Same question.' }), textResponse('Check first.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    const denied = f.agent.session.snapshotEvents().filter(e => e.type === 'tool/result' && e.data.message.isError)
    expect(denied).toHaveLength(2)
    expect(JSON.stringify(denied)).toContain('Advisor prerequisite')
    expect(JSON.stringify(denied)).toContain('premise_check')
  })

  it.each([false, true])('records cache reads separately for subsequent consultations (count reads: %s)', async (count) => {
    const answer = textResponse('Check the next group.').map(chunk => chunk.type === 'usage'
      ? { ...chunk, usage: { inputTokens: 300, cacheReadTokens: 550000, cacheWriteTokens: 40, outputTokens: 10 } } : chunk)
    const question = { reason: 'Sample coverage', question: 'What is missing?' }
    const f = await setup([...baseSteps(), toolCallResponse('first', 'advisor', question), answer,
      toolCallResponse('new-check', 'evaluate', { attempt: 2 }), toolCallResponse('second', 'advisor', question),
      ...count ? [] : [textResponse('Compare both measurements.')], textResponse('Continue local checks.')],
    count ? { reviewCountCacheReads: true } : {})
    f.start(); await f.agent.whenIdle()
    const { definition } = projectionFor(f)
    const first = f.agent.session.snapshotEvents().find(e => e.type === 'helper/end')!
    const state = f.agent.session.snapshotEvents().filter(e => e.seq <= first.seq).reduce(definition.apply, definition.init())
    expect(definition.stateSchema.parse(state)).toMatchObject({ spentTokens: 350, cacheReadTokens: 550000, reservations: {} })
    expect(calls(f)).toHaveLength(count ? 1 : 2)
  })

  it('retains consultation cost across internal recovery turns and resets only on a new real user request', async () => {
    const f = await setup([textResponse('Done.')])
    const { definition } = projectionFor(f)
    const paid = { ...definition.init(), turn: 1, budgetTurn: 1, calls: 2, premiseReviews: 1, spentTokens: 500, unknownUsage: 1 }
    const nextTurn = definition.apply(paid, { type: 'turn/start', seq: 50, data: { turn: 2 } })
    const recovery = definition.apply(nextTurn, { type: 'user/message', seq: 51,
      data: { source: { kind: 'helper-checkpoint', summary: 'Delivery recovery' }, content: [{ type: 'text', text: 'Finish the report.' }] } })
    expect(recovery).toMatchObject({ calls: 2, premiseReviews: 1, spentTokens: 500, unknownUsage: 1, budgetTurn: 1 })
    const human = definition.apply(recovery, { type: 'user/message', seq: 52, data: { source: { kind: 'user' } } })
    expect(human).toMatchObject({ calls: 0, premiseReviews: 0, spentTokens: 0, unknownUsage: 0, budgetTurn: 2 })
  })

  it('distinguishes a manual advisor timeout from cancellation and releases the child', async () => {
    const f = await setup([...baseSteps(), textResponse('Ready to ask.'), 'hang-slow'], { timeoutMs: 250 })
    f.start(); await f.agent.whenIdle()
    const result = await executeToolFixture(f.agent.ctx, {
      name: 'advisor', callId: ToolCallId('manual-timeout'), signal: new AbortController().signal, agent: f.agent,
      arguments: { reason: 'Measured ambiguity', question: 'What distinguishes the remaining explanations?' },
    })
    expect(result.isError).toBe(true)
    if (!result.isError) throw new Error('Expected the manual consultation to time out')
    expect(result.error.info?.code).toBe('PREMISE_CHECK_CANCELLED')
    expect(result.error.message).toContain('timed out')
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it('reserves manual dispatch before provider resolution so parallel manual calls cannot both start', async () => {
    const f = await setup([...baseSteps(), textResponse('Ready to ask.'), 'hang-slow'])
    f.start(); await f.agent.whenIdle()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    f.agent.ctx.on('tools/execute', async (exec, next) => {
      if (exec.name === 'advisor') { entered.resolve(); await release.promise }
      return next()
    })
    const controller = new AbortController()
    const request = { name: 'advisor', arguments: { reason: 'Measured ambiguity', question: 'What distinguishes the remaining explanations?' }, agent: f.agent, signal: controller.signal }
    const first = executeToolFixture(f.agent.ctx, { ...request, callId: ToolCallId('manual-parallel-a') })
    const second = executeToolFixture(f.agent.ctx, { ...request, callId: ToolCallId('manual-parallel-b') })
    await entered.promise
    const started = reviewStarted(f)
    release.resolve()
    await started
    controller.abort()
    const results = await Promise.all([first, second])
    expect(calls(f)).toHaveLength(1)
    expect(results.every(result => result.isError)).toBe(true)
    expect(results.some(result => result.isError && result.error.info?.code === 'PREMISE_CHECK_REQUIRED')).toBe(true)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it('rechecks evidence consumed while an admitted manual call waits for another policy', async () => {
    const f = await setup([...baseSteps(), textResponse('Ready to ask.'), textResponse('Measure population coverage.')])
    f.start(); await f.agent.whenIdle()
    const admitted = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    f.ctx.on('tools/pre-execute', async (exec, next) => {
      const decision = await next()
      if (exec.callId === 'manual-delayed') {
        expect(decision.kind).toBe('allow')
        admitted.resolve()
        await release.promise
      }
      return decision
    }, { prepend: true })
    const request = { name: 'advisor', arguments: { reason: 'Measured ambiguity', question: 'What distinguishes the remaining explanations?' },
      agent: f.agent, signal: new AbortController().signal }
    const delayed = executeToolFixture(f.agent.ctx, { ...request, callId: ToolCallId('manual-delayed') })
    await admitted.promise
    const first = await executeToolFixture(f.agent.ctx, { ...request, callId: ToolCallId('manual-first') })
    expect(first.isError).toBe(false)
    release.resolve()
    const stale = await delayed
    expect(stale.isError).toBe(true)
    if (!stale.isError) throw new Error('Expected stale manual admission to fail')
    expect(stale.error.info?.code).toBe('PREMISE_CHECK_REQUIRED')
    expect(JSON.stringify(stale)).toContain('No new completed check')
    expect(calls(f)).toHaveLength(1)
    expect(f.adapter.requests.filter(request => request.model === 'manual-large')).toHaveLength(1)
  })

  it.each(['closing', 'finalizing'] as const)('refuses consultation in the %s phase', async (phase) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => { f.analysisPhase.phase = phase; return toolCallResponse('submit', 'premise_check', submission(f)) }, textResponse('Finish.')])
    f.start(); await f.agent.whenIdle()
    expect(calls(f)).toEqual([])
    expect(responses(f)[0].status).toBe('inactive')
  })

  it('keeps other workspaces and children free of the checkpoint and its policy', async () => {
    const f = await setup([textResponse('Unrelated task.')], { workspace: resolve('.artifacts/unrelated-workspace') })
    f.start(); await f.agent.whenIdle()
    expect(f.agent.ctx.tools.get('premise_check', f.agent)).toBeUndefined()
    expect(JSON.stringify(f.adapter.requests[0]!.messages)).not.toContain('Before adopting a new premise')
  })

  it.each(['policy', 'steering', 'cancel', 'dispose'])('cancels and joins a pending consultation on %s without delivering stale advice', async (mode) => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), 'hang-slow', textResponse('Continue after cancellation.'), textResponse('New task.')])
    const started = reviewStarted(f)
    f.start(); await started
    if (mode === 'policy') f.agent.session.append('helper/policy', { enabled: true, mode: 'proactive', reviewMethod: 'combined' })
    if (mode === 'steering') f.agent.steer(createUserMessage({ content: [{ type: 'text', text: 'New task.' }], source: { kind: 'user' } }))
    if (mode === 'cancel') f.agent.cancel({ kind: 'user' })
    if (mode === 'dispose') await projectionFor(f).entry.fiber!.dispose()
    await f.agent.whenIdle()
    expect(calls(f)).toMatchObject([{ status: 'aborted' }])
    expect(responses(f).some(r => r.status === 'advice')).toBe(false)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it('rejects a concurrent submission while the first owns a pending consultation', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), 'hang-slow', textResponse('Stopped.')])
    const started = reviewStarted(f)
    f.start(); await started
    const duplicate = await executeToolFixture(f.agent.ctx, { name: 'premise_check', callId: ToolCallId('concurrent-submit'), arguments: submission(f), agent: f.agent, signal: new AbortController().signal })
    expect(JSON.parse(duplicate.content.filter(c => c.type === 'text').map(c => c.text).join('')).status).toBe('busy')
    f.agent.cancel({ kind: 'user' }); await f.agent.whenIdle()
    expect(calls(f)).toHaveLength(1)
    expect(f.ctx.agents.list()).toHaveLength(1)
  })

  it('contains provider failure, accounts unknown usage conservatively, and does not retry unchanged evidence', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), () => { throw new Error('provider unavailable') },
      () => toolCallResponse('repeat', 'premise_check', submission(f)), textResponse('Keep uncertainty.')])
    f.start(); await f.agent.whenIdle()
    expect(responses(f).map(r => r.status)).toEqual(['consultation-failed', 'duplicate'])
    const { definition } = projectionFor(f)
    const replay = f.agent.session.snapshotEvents().reduce((state, event) => definition.apply(state, event), definition.init())
    expect(replay.calls).toBe(1)
    expect(replay.unknownUsage).toBe(1)
    expect(replay.spentTokens).toBeGreaterThan(32768)
    expect(replay.reservations).toEqual({})
    expect(calls(f)).toMatchObject([{ status: 'error' }])
  })

  it('reserves both delivery attempts before starting and refuses insufficient budgets', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('No paid call.')],
      { recoveryEnabled: true, maxTokensPerTurn: 40000 })
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0]).toMatchObject({ status: 'budget-exhausted',
      budget: { remainingTokens: 40000, counted: 0, cacheReads: 0, handoffTokens: 0 } })
    expect(calls(f)).toEqual([])
    const { config } = projectionFor(f)
    expect(Review.reservation('{}', config)).toBeGreaterThan(32768 * 2 + 16384)
  })

  it('retains the reserve when recovery fails without usage after the initial request reported usage', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), maxTokensResponse('Initial fragment'),
      () => { throw new Error('delivery provider connection failed before usage') }, textResponse('Keep uncertainty.')], { recoveryEnabled: true })
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0].status).toBe('consultation-failed')
    expect(f.adapter.requests.filter(r => r.model === 'flash-review')).toHaveLength(2)
    expect(calls(f)).toMatchObject([{ status: 'error', usage: { inputTokens: 10, outputTokens: 'Initial fragment'.length } }])
    const { definition } = projectionFor(f)
    let state = definition.init()
    let reserved = 0
    for (const event of f.agent.session.snapshotEvents()) {
      state = definition.apply(state, event)
      if (event.type === 'helper/auto-start') reserved = Object.values(state.reservations)[0] as number
    }
    expect(reserved).toBeGreaterThan(32768 * 2 + 16384)
    expect(state).toMatchObject({ spentTokens: reserved, unknownUsage: 1, reservations: {} })
  })

  it('refuses an oversized selected packet without dropping evidence', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), textResponse('Read narrower evidence.')], { maxRequestBytes: 2000 })
    f.hooks.evaluation = 'x'.repeat(3000)
    f.start(); await f.agent.whenIdle()
    expect(responses(f)[0].status).toBe('check-required')
    expect(responses(f)[0].message).toContain('超过请求预算')
    expect(calls(f)).toEqual([])
  })

  it('delivers one bounded recovery of a truncated report and preserves the original limit event', async () => {
    let f: Fixture
    f = await setup([...baseSteps(), () => toolCallResponse('submit', 'premise_check', submission(f)), maxTokensResponse('Partial assessment'),
      textResponse('Complete assessment: population coverage is unknown.'), textResponse('Run a full scan.')], { recoveryEnabled: true })
    f.start(); await f.agent.whenIdle()
    const childRequests = f.adapter.requests.filter(r => r.model === 'flash-review')
    expect(childRequests.map(r => [r.reasoningEffort, r.maxTokens])).toEqual([['high', 32768], ['high', 16384]])
    expect(responses(f)[0]).toMatchObject({ status: 'advice', advice: 'Complete assessment: population coverage is unknown.' })
    expect(calls(f)).toMatchObject([{ status: 'completed' }])
    expect(f.ctx.agents.list()).toHaveLength(1)
  })
})
