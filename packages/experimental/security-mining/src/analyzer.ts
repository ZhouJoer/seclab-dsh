/** Shared analyzer registration, verified source copies and bounded subprocess execution. */

import { createHash } from 'node:crypto'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { MiningError } from './error.ts'
import {
  MiningCommandExecutor,
  type MiningExecutionRuntimeOptions,
  withVerifiedMiningCopy,
} from './execution-runtime.ts'
import type {
  MiningAnalyzerAdapter, MiningAnalyzerCommand, MiningAnalyzerCommandResult, MiningAnalyzerContext,
  MiningAnalyzerDescriptor, MiningAnalyzerId, MiningCcppMemorySafetyInspection,
  MiningSnapshot,
} from './types.ts'

/** Resource limits shared by every registered analyzer. */
export type MiningAnalyzerRuntimeOptions = MiningExecutionRuntimeOptions

interface MiningAnalyzerRuntimeContext {
  readonly subprocess: SubprocessRuntime
}

/** Reversible analyzer catalog that rejects ambiguous identities. */
export class MiningAnalyzerRegistry {
  private readonly adapters = new Map<MiningAnalyzerId, MiningAnalyzerAdapter>()

  /**
   * Register one analyzer for the calling plugin's activation.
   * @param adapter - Unique analyzer implementation.
   * @returns disposer removing exactly this contribution.
   */
  register(adapter: MiningAnalyzerAdapter): () => void {
    if (this.adapters.has(adapter.id)) {
      throw new MiningError('MINING_ANALYZER_DUPLICATE', `Mining analyzer '${adapter.id}' is already registered.`)
    }
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) === adapter) this.adapters.delete(adapter.id)
    }
  }

  /**
   * List registered analyzer metadata in stable identity order.
   * @returns detached analyzer descriptors.
   */
  descriptors(): MiningAnalyzerDescriptor[] {
    return [...this.adapters.values()]
      .map(adapter => ({ id: adapter.id, title: adapter.title, languages: [...adapter.languages] }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  /**
   * Require one registered analyzer.
   * @param id - Exact analyzer identity.
   * @returns the active adapter.
   */
  get(id: MiningAnalyzerId): MiningAnalyzerAdapter {
    const adapter = this.adapters.get(id)
    if (adapter === undefined) {
      throw new MiningError('MINING_ANALYZER_NOT_FOUND', `Mining analyzer '${id}' is not registered.`)
    }
    return adapter
  }
}

/** Runs registered analyzers over core-owned verified source copies. */
export class MiningAnalyzerRunner {
  /** Reversible catalog used by the owning Cordis service. */
  readonly registry = new MiningAnalyzerRegistry()
  private readonly executor: MiningCommandExecutor

  /**
   * @param ctx - Subprocess provider used for every adapter command.
   * @param options - Shared output and process-cleanup limits.
   */
  constructor(
    ctx: MiningAnalyzerRuntimeContext,
    private readonly options: MiningAnalyzerRuntimeOptions,
  ) {
    this.executor = new MiningCommandExecutor(ctx, options)
  }

  /**
   * Inspect one immutable snapshot with one registered analyzer.
   * @param analyzerId - Registered analyzer identity.
   * @param snapshot - Durable manifest whose bytes are verified during copying.
   * @param callerSignal - Optional caller cancellation.
   * @returns analyzer-stamped validation leads and explicit coverage diagnostics.
   */
  async inspect(
    analyzerId: MiningAnalyzerId,
    snapshot: MiningSnapshot,
    callerSignal?: AbortSignal,
  ): Promise<MiningCcppMemorySafetyInspection> {
    const adapter = this.registry.get(analyzerId)
    const signal = callerSignal ?? new AbortController().signal
    signal.throwIfAborted()
    return await withVerifiedMiningCopy(snapshot, signal, 'MINING_ANALYZER_FAILED', adapter.id, async (copy) => {
      const executableCache = new Map<string, Promise<string>>()
      const commands: MiningAnalyzerCommand[] = []
      const context: MiningAnalyzerContext = {
        snapshotId: snapshot.id,
        files: snapshot.files.map(file => ({ ...file })),
        directory: copy.directory,
        signal,
        execute: (command) => {
          commands.push({
            command: command.command,
            arguments: [...command.arguments],
            timeoutMs: command.timeoutMs,
          })
          return this.execute(adapter.id, copy.directory, command, signal, executableCache)
        },
      }
      const output = await adapter.inspect(context)
      return {
        analyzer: adapter.id,
        analyzerVersion: output.analyzerVersion,
        configurationDigest: analyzerConfigurationDigest(commands, this.options),
        leads: output.leads.map(lead => ({
          ...lead,
          checker: adapter.id,
          locations: lead.locations.map(location => ({ ...location })),
        })),
        coverageDiagnostics: output.coverageDiagnostics.map(diagnostic => ({
          ...diagnostic,
          checker: adapter.id,
          ...diagnostic.location === undefined ? {} : { location: { ...diagnostic.location } },
        })),
        snapshotCoverageGaps: snapshot.coverageGaps.map(gap => ({ ...gap })),
      }
    })
  }

  private async execute(
    analyzerId: MiningAnalyzerId,
    cwd: string,
    command: MiningAnalyzerCommand,
    callerSignal: AbortSignal,
    executableCache: Map<string, Promise<string>>,
  ): Promise<MiningAnalyzerCommandResult> {
    const result = await this.executor.execute(
      analyzerId,
      'MINING_ANALYZER_FAILED',
      cwd,
      command,
      callerSignal,
      executableCache,
    )
    if (result.timedOut) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' exceeded ${command.timeoutMs}ms.`,
      )
    }
    if (result.exitCode === null) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' terminated from ${result.signal ?? 'an unknown signal'}.`,
      )
    }
    return {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    }
  }
}

function analyzerConfigurationDigest(
  commands: readonly MiningAnalyzerCommand[],
  options: MiningAnalyzerRuntimeOptions,
): string {
  return createHash('sha256').update(JSON.stringify([
    'security-mining-analyzer-configuration-v1',
    options.processOutputBytes,
    options.processGraceMs,
    commands,
  ])).digest('hex')
}
