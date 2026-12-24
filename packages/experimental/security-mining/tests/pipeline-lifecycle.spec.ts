/** Exercise extension permits and cleanup with resources owned by synthetic attempts. */
import { getEventListeners, once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import fc from 'fast-check'
import { describe, expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { defineMiningExtension, digestJson } from '../src/extension-registry.ts'
import { MiningExtensionPipeline } from '../src/pipeline.ts'
import type {
  MiningExtensionDefinition,
  MiningExtensionDescriptor,
  MiningExtensionId,
  MiningExtensionPlanEntry,
  MiningProject,
  MiningProjectId,
  MiningSnapshotId,
  MiningStageRunId,
} from '../src/types.ts'

const artifact = {
  kind: 'supplemental-artifact',
  name: 'fixture.json',
  mediaType: 'application/json',
  reference: 'fixture:artifact',
  contentDigest: 'a'.repeat(64),
} as const

type LifecycleHooks = Required<Pick<MiningExtensionDefinition<'after-analysis', number>, 'run' | 'cleanup'>>

function runId(sequence: number): MiningStageRunId {
  return brandString<MiningStageRunId>(`fixture-run-${sequence}`)
}

async function subprocessContext(): Promise<Context> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(LocalSubprocess)
  return ctx
}

function lifecycleFixture(ctx: Context, maxParallel: number, hooks: LifecycleHooks) {
  const descriptor = {
    id: brandString<MiningExtensionId>('fixture.lifecycle'),
    version: '1.0.0',
    title: 'Lifecycle fixture',
    slot: 'after-analysis',
    dependencies: [],
    mode: 'advisory',
    retry: 'new-operation',
    recovery: 'retry',
    authorities: [],
    maxParallel,
    timeoutMs: 60_000,
    configSchemaId: 'fixture.lifecycle.config.v1',
    inputSchemaId: 'fixture.lifecycle.input.v1',
    outputSchemaId: 'fixture.lifecycle.output.v1',
  } satisfies MiningExtensionDescriptor
  const config = {}
  const entry: MiningExtensionPlanEntry = { ...descriptor, order: 0, config, configDigest: digestJson(config) }
  const adapter = defineMiningExtension({
    ...descriptor,
    configSchema: z.strictObject({}),
    inputSchema: z.number().int().nonnegative(),
    outputSchema: z.strictObject({
      kind: z.literal(artifact.kind),
      name: z.string(),
      mediaType: z.string(),
      reference: z.string(),
      contentDigest: z.string(),
    }),
    ...hooks,
  })
  const snapshotId = brandString<MiningSnapshotId>('fixture-snapshot')
  const project: MiningProject = {
    id: brandString<MiningProjectId>('fixture-project'),
    title: 'Lifecycle fixture',
    source: { kind: 'local-directory', path: '/fixture' },
    mode: 'full',
    checks: [],
    snapshotId,
    revision: 1,
    state: { kind: 'reviewing', snapshotId, startedAt: 0 },
    createdAt: 0,
    updatedAt: 0,
  }
  const pipeline = new MiningExtensionPipeline(ctx, { processGraceMs: 1_000, processOutputBytes: 1_024 })
  return (sequence: number, signal: AbortSignal) => pipeline.execute(runId(sequence), adapter, entry, project, undefined, sequence, signal)
}

describe('Mining extension lifecycle', () => {
  it('holds the permit through worker exit and removes abort listeners from settled waiters', async () => {
    const ctx = await subprocessContext()
    const cleanupStarted = Promise.withResolvers<undefined>()
    const releaseCleanup = Promise.withResolvers<undefined>()
    const exitBeforeAdmission = Promise.withResolvers<boolean>()
    const first = new AbortController()
    const queued = new AbortController()
    const cancelled = new AbortController()
    const started: number[] = []
    const pending: Promise<unknown>[] = []
    const worker = new Worker(new URL('./fixtures/lifecycle-worker.mjs', import.meta.url))
    const ready = once(worker, 'message')
    let workerExited = false
    worker.once('exit', () => { workerExited = true })
    onTestFinished(async () => {
      first.abort()
      queued.abort()
      cancelled.abort()
      releaseCleanup.resolve(undefined)
      if (!workerExited) await worker.terminate()
      await Promise.allSettled(pending)
    })

    const execute = lifecycleFixture(ctx, 1, {
      async run(_context, sequence) {
        started.push(sequence)
        if (sequence === 0) await ready
        if (sequence === 1) exitBeforeAdmission.resolve(workerExited)
        return artifact
      },
      async cleanup(context) {
        if (context.runId !== runId(0)) return
        cleanupStarted.resolve(undefined)
        await releaseCleanup.promise
        await worker.terminate()
      },
    })
    const owner = execute(0, first.signal)
    pending.push(owner)
    await cleanupStarted.promise

    const next = execute(1, queued.signal)
    const skipped = execute(2, cancelled.signal)
    const settled = Promise.allSettled([owner, next, skipped])
    pending.push(settled)
    expect(getEventListeners(queued.signal, 'abort')).toHaveLength(1)
    expect(getEventListeners(cancelled.signal, 'abort')).toHaveLength(1)

    const reason = 'fixture queued cancellation'
    cancelled.abort(reason)
    await expect(skipped).rejects.toBe(reason)
    expect(getEventListeners(cancelled.signal, 'abort')).toHaveLength(0)
    expect(started).toEqual([0])
    expect(workerExited).toBe(false)

    releaseCleanup.resolve(undefined)
    expect(await exitBeforeAdmission.promise).toBe(true)
    expect(getEventListeners(queued.signal, 'abort')).toHaveLength(0)
    expect(await settled).toMatchObject([
      { status: 'fulfilled', value: { kind: 'completed', cleanup: { kind: 'completed' } } },
      { status: 'fulfilled', value: { kind: 'completed', cleanup: { kind: 'completed' } } },
      { status: 'rejected', reason },
    ])
    expect(started).toEqual([0, 1])
  })

  it('cleans up seeded interleavings of successful, failed, and cancelled attempts', async () => {
    const ctx = await subprocessContext()
    const scenarios = fc.constantFrom('success', 'run-error', 'cleanup-error', 'cancel-in-run', 'cancel-before-start')
    const reason = new Error('fixture cancellation')
    await fc.assert(fc.asyncProperty(
      fc.scheduler(),
      fc.integer({ min: 1, max: 3 }),
      fc.array(scenarios, { minLength: 4, maxLength: 8 }),
      async (scheduler, maxParallel, kinds) => {
        const jobs = kinds.map((kind, sequence) => ({ kind, sequence, controller: new AbortController() }))
        const active = new Map<MiningStageRunId, (typeof jobs)[number]>()
        const cleaned: MiningStageRunId[] = []
        let peak = 0
        const execute = lifecycleFixture(ctx, maxParallel, {
          async run(context, sequence) {
            const job = jobs[sequence]
            if (job === undefined) throw new Error(`Unknown fixture sequence ${sequence}`)
            active.set(context.runId, job)
            peak = Math.max(peak, active.size)
            await scheduler.schedule(Promise.resolve(), `run ${sequence}`)
            if (job.kind === 'cancel-in-run') job.controller.abort(reason)
            if (job.kind === 'run-error') throw new Error('fixture run failure')
            return artifact
          },
          async cleanup(context) {
            const job = active.get(context.runId)
            if (job === undefined) throw new Error('Cleanup requires an active fixture resource')
            await scheduler.schedule(Promise.resolve(), `cleanup ${job.sequence}`)
            active.delete(context.runId)
            cleaned.push(context.runId)
            if (job.kind === 'cleanup-error') throw new Error('fixture cleanup failure')
          },
        })
        const pending = jobs.map(({ kind, controller }, sequence) => {
          if (kind === 'cancel-before-start') controller.abort(reason)
          return execute(sequence, controller.signal)
        })
        const settled = await scheduler.waitFor(Promise.allSettled(pending))

        const admittedIds: MiningStageRunId[] = []
        for (const [sequence, { kind, controller }] of jobs.entries()) {
          expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
          if (kind === 'cancel-before-start') {
            expect(settled[sequence]).toEqual({ status: 'rejected', reason })
            continue
          }
          admittedIds.push(runId(sequence))
          expect(settled[sequence]).toMatchObject({
            status: 'fulfilled',
            value: {
              kind: kind === 'success' ? 'completed' : 'failed',
              cleanup: { kind: kind === 'cleanup-error' ? 'failed' : 'completed' },
            },
          })
        }
        expect(peak).toBe(Math.min(maxParallel, admittedIds.length))
        expect(active.size).toBe(0)
        expect(cleaned.sort()).toEqual(admittedIds.sort())
      },
    ), { seed: 20261223, numRuns: 32 })
  })
})
