/** Bounded execution for locked mining extension stage attempts. */

import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { MiningCommandExecutor, withVerifiedMiningCopy } from './execution-runtime.ts'
import { MiningError, type MiningErrorCode } from './error.ts'
import { assertMiningExtensionOutput, createMiningSnapshotReader } from './stage-run.ts'
import type {
  MiningExtensionAdapter,
  MiningExtensionOutput,
  MiningExtensionPlanEntry,
  MiningExtensionStageContext,
  MiningProject,
  MiningSnapshot,
  MiningStageCleanup,
  MiningStageRunId,
} from './types.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

interface MiningExtensionPipelineContext {
  readonly subprocess: SubprocessRuntime
}

/** Process limits inherited from the security-mining service configuration. */
export interface MiningExtensionPipelineOptions {
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

/** Settled implementation result plus observed cleanup. */
export type MiningExtensionExecutionResult =
  | { readonly kind: 'completed'; readonly output: MiningExtensionOutput; readonly cleanup: MiningStageCleanup }
  | { readonly kind: 'failed'; readonly code: MiningErrorCode; readonly message: string; readonly cleanup: MiningStageCleanup }

/** Executes fixed-slot extensions with per-extension concurrency limits. */
export class MiningExtensionPipeline {
  private readonly executor: MiningCommandExecutor
  private readonly limiters = new Map<string, ExtensionLimiter>()

  /**
   * @param ctx - Subprocess service used only for declared direct-process authority.
   * @param options - Shared bounded output and termination limits.
   */
  constructor(ctx: MiningExtensionPipelineContext, options: MiningExtensionPipelineOptions) {
    this.executor = new MiningCommandExecutor(ctx, options)
  }

  /**
   * Run one locked plan entry and always observe declared cleanup.
   * @param runId - Durable attempt identity.
   * @param adapter - Exact registered implementation matching the plan version.
   * @param entry - Immutable project plan entry and config.
   * @param project - Current project view.
   * @param snapshot - Project snapshot when already acquired.
   * @param input - Schema-validated JSON input.
   * @param signal - Caller and service-lifetime cancellation.
   * @returns implementation outcome and cleanup result.
   */
  async execute(
    runId: MiningStageRunId,
    adapter: MiningExtensionAdapter,
    entry: MiningExtensionPlanEntry,
    project: MiningProject,
    snapshot: MiningSnapshot | undefined,
    input: JsonValue,
    signal: AbortSignal,
  ): Promise<MiningExtensionExecutionResult> {
    const limiter = this.limiter(adapter)
    const release = await limiter.acquire(signal)
    try {
      const timeout = AbortSignal.timeout(entry.timeoutMs)
      const attemptSignal = AbortSignal.any([signal, timeout])
      const needsSnapshot = entry.authorities.includes('snapshot:read') || entry.authorities.includes('process:direct')
      if (needsSnapshot && snapshot === undefined) {
        return {
          kind: 'failed',
          code: 'MINING_EXTENSION_INPUT_INVALID',
          message: `Mining extension '${entry.id}' requires an acquired snapshot.`,
          cleanup: { kind: 'not-required' },
        }
      }
      if (entry.authorities.includes('process:direct')) {
        if (snapshot === undefined) {
          return {
            kind: 'failed',
            code: 'MINING_EXTENSION_INPUT_INVALID',
            message: `Mining extension '${entry.id}' requires an acquired snapshot.`,
            cleanup: { kind: 'not-required' },
          }
        }
        return await withVerifiedMiningCopy(
          snapshot,
          attemptSignal,
          'MINING_EXTENSION_STAGE_FAILED',
          entry.id,
          async copy => await this.runWithContext(
            runId,
            adapter,
            entry,
            project,
            snapshot,
            input,
            attemptSignal,
            copy.directory,
          ),
        )
      }
      return await this.runWithContext(runId, adapter, entry, project, snapshot, input, attemptSignal)
    } catch (cause) {
      if (signal.aborted) throw cause
      return failureResult(cause, 'MINING_EXTENSION_STAGE_FAILED', { kind: 'not-required' })
    } finally {
      release()
    }
  }

  private limiter(adapter: MiningExtensionAdapter): ExtensionLimiter {
    const key = `${adapter.id}\0${adapter.version}`
    let limiter = this.limiters.get(key)
    if (limiter === undefined) {
      limiter = new ExtensionLimiter(adapter.maxParallel)
      this.limiters.set(key, limiter)
    }
    return limiter
  }

  private async runWithContext(
    runId: MiningStageRunId,
    adapter: MiningExtensionAdapter,
    entry: MiningExtensionPlanEntry,
    project: MiningProject,
    snapshot: MiningSnapshot | undefined,
    input: JsonValue,
    signal: AbortSignal,
    processDirectory?: string,
  ): Promise<MiningExtensionExecutionResult> {
    const reader = snapshot === undefined || !entry.authorities.includes('snapshot:read')
      ? undefined
      : await createMiningSnapshotReader(snapshot, processDirectory)
    const executableCache = new Map<string, Promise<string>>()
    const context: MiningExtensionStageContext = {
      runId,
      project,
      slot: entry.slot,
      config: entry.config,
      signal,
      ...reader === undefined ? {} : { snapshot: reader },
      ...processDirectory === undefined ? {} : {
        execute: async command => await this.executor.execute(
          entry.id,
          'MINING_EXTENSION_STAGE_FAILED',
          processDirectory,
          command,
          signal,
          executableCache,
        ),
      },
    }
    let output: MiningExtensionOutput | undefined
    let failure: unknown
    try {
      signal.throwIfAborted()
      output = await adapter.run(context, input)
      signal.throwIfAborted()
      assertMiningExtensionOutput(entry.slot, output)
    } catch (cause) {
      failure = cause
    }
    const cleanup = await runCleanup(adapter, context)
    if (failure !== undefined) return failureResult(failure, 'MINING_EXTENSION_STAGE_FAILED', cleanup)
    if (cleanup.kind === 'failed') {
      return {
        kind: 'failed',
        code: 'MINING_EXTENSION_STAGE_FAILED',
        message: cleanup.message,
        cleanup,
      }
    }
    if (output === undefined) {
      return {
        kind: 'failed',
        code: 'MINING_EXTENSION_OUTPUT_INVALID',
        message: `Mining extension '${entry.id}' returned no output.`,
        cleanup,
      }
    }
    return { kind: 'completed', output, cleanup }
  }
}

class ExtensionLimiter {
  private active = 0
  private readonly waiters: {
    readonly signal: AbortSignal
    readonly resolve: (release: () => void) => void
    readonly reject: (cause: unknown) => void
  }[] = []

  /** @param maximum - Most implementation calls active at once. */
  constructor(private readonly maximum: number) {}

  /** Acquire one execution permit or reject on cancellation. */
  acquire(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted()
    if (this.active < this.maximum) {
      this.active += 1
      return Promise.resolve(this.releaseHandle())
    }
    return new Promise((resolve, reject) => {
      const waiter = { signal, resolve, reject }
      this.waiters.push(waiter)
      signal.addEventListener('abort', () => {
        const index = this.waiters.indexOf(waiter)
        if (index >= 0) this.waiters.splice(index, 1)
        reject(signal.reason instanceof Error
          ? signal.reason
          : new Error('Mining extension execution was cancelled.', { cause: signal.reason }))
      }, { once: true })
    })
  }

  private releaseHandle(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      while (this.waiters.length > 0) {
        const next = this.waiters.shift()
        if (next === undefined) break
        if (next.signal.aborted) continue
        next.resolve(this.releaseHandle())
        return
      }
      this.active -= 1
    }
  }
}

async function runCleanup(
  adapter: MiningExtensionAdapter,
  context: MiningExtensionStageContext,
): Promise<MiningStageCleanup> {
  if (adapter.cleanup === undefined) return { kind: 'not-required' }
  try {
    await adapter.cleanup(context)
    return { kind: 'completed', completedAt: Date.now() }
  } catch (cause) {
    return {
      kind: 'failed',
      failedAt: Date.now(),
      message: cause instanceof Error ? cause.message : `Mining extension '${adapter.id}' cleanup failed.`,
    }
  }
}

function failureResult(
  cause: unknown,
  fallbackCode: MiningErrorCode,
  cleanup: MiningStageCleanup,
): MiningExtensionExecutionResult {
  return {
    kind: 'failed',
    code: cause instanceof MiningError ? cause.code : fallbackCode,
    message: cause instanceof Error ? cause.message : 'The mining extension stage failed unexpectedly.',
    cleanup,
  }
}
