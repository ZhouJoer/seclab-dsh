/** Dedicated Mining-v2 model reviewer packet and response behavior. */
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ConsultationId, ConsultationQuestion, ApiConsultationOptions } from '@deepseek-ai/dsh-helper/types'
import type {
  MiningFinding,
  MiningFindingId,
  MiningMachineRunId,
  MiningProject,
  MiningProjectId,
  MiningReviewWorkerAdapter,
  MiningSnapshotId,
} from '@deepseek-ai/dsh-security-mining/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { installMiningReview, type MiningReviewConfig } from '../src/mining-review.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

it('supplies manifest-checked source excerpts and accepts only the strict review decision', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  const sessionId = brandString<SessionId>('mining-review-session')
  const projectId = brandString<MiningProjectId>('mining-review-project')
  const snapshotId = brandString<MiningSnapshotId>('mining-review-snapshot')
  const reviewerRunId = brandString<MiningMachineRunId>('mining-review-run')
  const findingId = brandString<MiningFindingId>('mining-review-finding')
  const project: MiningProject = {
    id: projectId,
    title: 'Parser review',
    source: { kind: 'local-directory', path: 'D:\\source' },
    mode: 'full',
    checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
    lifecycleVersion: 3,
    extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
    snapshotId,
    revision: 5,
    state: { kind: 'awaiting-machine-review', reportId: brandString('report'), enteredAt: 2 },
    createdAt: 1,
    updatedAt: 2,
  }
  const finding: MiningFinding = {
    id: findingId,
    projectId,
    kind: 'out-of-bounds',
    severity: 'high',
    title: 'Unchecked parser index',
    summary: 'An attacker-controlled index reaches the array access.',
    locations: [{ path: 'parser.c', line: 2 }],
    evidence: {
      kind: 'complete-static-proof',
      producerRunId: brandString<MiningMachineRunId>('producer-run'),
      entryPoint: { path: 'parser.c', line: 1 },
      dangerousOperation: { path: 'parser.c', line: 2 },
      trace: [{ location: { path: 'parser.c', line: 2 }, fact: 'index reaches the access' }],
      requiredPreconditions: ['input index is attacker controlled'],
      eliminatedAlternatives: ['no bounds check dominates the access'],
    },
    disposition: { kind: 'awaiting-machine-review' },
    createdAt: 1,
    updatedAt: 1,
  }
  const agent = {
    id: sessionId,
    ctx,
    session: { header: { origin: 'user', parentSession: undefined } },
    model: { current: () => ({ provider: 'fixture-provider', model: 'fixture-model' }) },
  } as Agent
  const consult = vi.fn(async (_question: ConsultationQuestion, _agent: Agent, _signal: AbortSignal,
    _id: ConsultationId, _options: ApiConsultationOptions) =>
    '{"decision":"accept","rationale":"The immutable source excerpt matches the complete trace."}')
  let adapter: MiningReviewWorkerAdapter | undefined
  ctx.provide('helper', {
    registerReviewer: (eligible: (candidate: Agent) => boolean) => {
      expect(eligible(agent)).toBe(true)
      return () => {}
    },
    consultForReview: consult,
  } as never)
  ctx.provide('securityMining', {
    registerReviewWorker: (value: MiningReviewWorkerAdapter) => { adapter = value; return () => {} },
  } as never)
  ctx.provide('securityMiningController', {
    bindingForProject: () => ({ sessionId }),
  } as never)
  ctx.provide('sessionController', {
    resolveAgent: () => Promise.resolve({ agent }),
  } as never)
  const config: MiningReviewConfig = {
    provider: '', model: '', reasoningEffort: 'high', recoveryEnabled: true,
    recoveryReasoningEffort: 'high', recoveryMaxTokens: 2048, timeoutMs: 30_000,
    miningReviewMaxRequestBytes: 32_768, miningReviewMaxTokens: 4096, miningReviewContextLines: 1,
  }
  await ctx.plugin((scope) => { installMiningReview(scope, config, () => true) })
  if (adapter === undefined) throw new Error('review adapter was not registered')
  const source = new TextEncoder().encode('int parse(int index) {\n  return table[index];\n}\n')
  const context = {
    reviewerRunId,
    project,
    snapshot: { id: snapshotId, source: project.source,
      files: [{ path: 'parser.c', bytes: source.byteLength, sha256: '1'.repeat(64), executable: false }],
      coverageGaps: [], totalBytes: source.byteLength, createdAt: 1 },
    snapshotReader: { id: snapshotId,
      files: [{ path: 'parser.c', bytes: source.byteLength, sha256: '1'.repeat(64), executable: false }],
      read: async () => source },
    finding,
    signal: new AbortController().signal,
  }

  await expect(adapter.review(context)).resolves.toEqual({
    decision: 'accept', rationale: 'The immutable source excerpt matches the complete trace.',
  })
  const question = consult.mock.calls[0]?.[0]
  expect(question?.context).toContain('2 |   return table[index];')
  expect(question?.context).toContain('complete-static-proof')
  expect(consult.mock.calls[0]?.[4]).toMatchObject({
    provider: 'fixture-provider', model: 'fixture-model', maxTokens: 4096, toolAccess: 'none',
  })

  consult.mockResolvedValueOnce('accepted without JSON')
  await expect(adapter.review({ ...context,
    reviewerRunId: brandString<MiningMachineRunId>('invalid-review-run') }))
    .rejects.toThrow('invalid JSON')
})
