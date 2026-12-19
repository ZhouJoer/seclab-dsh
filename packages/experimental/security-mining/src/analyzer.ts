/** Shared analyzer registration, verified source copies and bounded subprocess execution. */

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { MiningError } from './error.ts'
import type {
  MiningAnalyzerAdapter, MiningAnalyzerCommand, MiningAnalyzerCommandResult, MiningAnalyzerContext,
  MiningAnalyzerDescriptor, MiningAnalyzerId, MiningAnalyzerOutput, MiningCcppMemorySafetyInspection,
  MiningSnapshot,
} from './types.ts'

/** Resource limits shared by every registered analyzer. */
export interface MiningAnalyzerRuntimeOptions {
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

interface MiningAnalyzerRuntimeContext {
  readonly subprocess: SubprocessRuntime
}

interface VerifiedCopy {
  readonly directory: string
  dispose(): Promise<void>
}

type AnalyzerAttempt =
  | { readonly ok: true; readonly output: MiningAnalyzerOutput }
  | { readonly ok: false; readonly error: unknown }

type CleanupAttempt =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: unknown }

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

  /**
   * @param ctx - Subprocess provider used for every adapter command.
   * @param options - Shared output and process-cleanup limits.
   */
  constructor(
    private readonly ctx: MiningAnalyzerRuntimeContext,
    private readonly options: MiningAnalyzerRuntimeOptions,
  ) {}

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
    const copy = await verifiedCopy(snapshot, signal)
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
    const attempt: AnalyzerAttempt = await adapter.inspect(context).then(
      output => ({ ok: true, output }),
      (error: unknown) => ({ ok: false, error }),
    )
    const cleanup: CleanupAttempt = await copy.dispose().then(
      () => ({ ok: true }),
      (error: unknown) => ({ ok: false, error }),
    )
    if (!cleanup.ok) {
      const cause = attempt.ok ? cleanup.error : new AggregateError([attempt.error, cleanup.error])
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${adapter.id}' did not clean up its verified source copy.`,
        { cause },
      )
    }
    if (!attempt.ok) throw attempt.error
    return {
      analyzer: adapter.id,
      analyzerVersion: attempt.output.analyzerVersion,
      configurationDigest: analyzerConfigurationDigest(commands, this.options),
      leads: attempt.output.leads.map(lead => ({
        ...lead,
        checker: adapter.id,
        locations: lead.locations.map(location => ({ ...location })),
      })),
      coverageDiagnostics: attempt.output.coverageDiagnostics.map(diagnostic => ({
        ...diagnostic,
        checker: adapter.id,
        ...diagnostic.location === undefined ? {} : { location: { ...diagnostic.location } },
      })),
      snapshotCoverageGaps: snapshot.coverageGaps.map(gap => ({ ...gap })),
    }
  }

  private async execute(
    analyzerId: MiningAnalyzerId,
    cwd: string,
    command: MiningAnalyzerCommand,
    callerSignal: AbortSignal,
    executableCache: Map<string, Promise<string>>,
  ): Promise<MiningAnalyzerCommandResult> {
    callerSignal.throwIfAborted()
    let executable = executableCache.get(command.command)
    if (executable === undefined) {
      executable = this.resolveExecutable(analyzerId, command.command, callerSignal)
      executableCache.set(command.command, executable)
    }
    const resolved = await executable
    const deadline = AbortSignal.timeout(command.timeoutMs)
    const signal = AbortSignal.any([callerSignal, deadline])
    let handle: SubprocessHandle
    try {
      handle = this.ctx.subprocess.spawn({
        argv: [resolved, ...command.arguments],
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: this.options.processOutputBytes },
          stderr: { maxBytes: this.options.processOutputBytes },
        },
        graceMs: this.options.processGraceMs,
        signal,
      })
    } catch (cause) {
      callerSignal.throwIfAborted()
      throw new MiningError('MINING_ANALYZER_FAILED', `Mining analyzer '${analyzerId}' could not start.`, { cause })
    }
    const settled = await handle.done.then(outcome => ({ outcome }), (error: unknown) => ({ error }))
    const waited = await handle.waitForExit().then(
      () => ({ ok: true } as const),
      (error: unknown) => ({ ok: false, error } as const),
    )
    callerSignal.throwIfAborted()
    if (deadline.aborted) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' exceeded ${command.timeoutMs}ms.`,
        'error' in settled ? { cause: settled.error } : undefined,
      )
    }
    if (!waited.ok) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' process cleanup could not be observed.`,
        { cause: waited.error },
      )
    }
    if ('error' in settled) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' did not produce an exit status.`,
        { cause: settled.error },
      )
    }
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (stdout?.lossy || stderr?.lossy) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' output exceeded ${this.options.processOutputBytes} bytes.`,
      )
    }
    if (settled.outcome.exitCode === null) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' terminated from ${settled.outcome.signal ?? 'an unknown signal'}.`,
      )
    }
    return {
      exitCode: settled.outcome.exitCode,
      stdout: stdout?.text ?? '',
      stderr: stderr?.text ?? '',
    }
  }

  private async resolveExecutable(
    analyzerId: MiningAnalyzerId,
    command: string,
    signal: AbortSignal,
  ): Promise<string> {
    try {
      return await this.ctx.subprocess.resolveExecutable(command, undefined, signal)
    } catch (cause) {
      signal.throwIfAborted()
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Mining analyzer '${analyzerId}' could not resolve its configured executable: ${command}.`,
        { cause },
      )
    }
  }
}

async function verifiedCopy(snapshot: MiningSnapshot, signal: AbortSignal): Promise<VerifiedCopy> {
  const storageRoot = dirname(snapshot.directory)
  const work = await mkdtemp(join(storageRoot, '.analysis-'))
  try {
    if (!contains(storageRoot, work) || work === storageRoot) {
      throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'Refusing to use an analysis directory outside the snapshot root.')
    }
    const sourceRoot = await realpath(join(snapshot.directory, 'content'))
    for (const file of snapshot.files) {
      signal.throwIfAborted()
      const segments = file.path.split('/')
      if (segments.length === 0 || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot manifest path is unsafe: ${file.path}.`)
      }
      const source = join(sourceRoot, ...segments)
      const target = join(work, ...segments)
      if (!contains(sourceRoot, source) || !contains(work, target)) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot manifest path escapes its root: ${file.path}.`)
      }
      const sourceParent = await realpath(dirname(source))
      if (!contains(sourceRoot, sourceParent)) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot file parent escapes its root: ${file.path}.`)
      }
      const sourceFile = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW)
      let data: Buffer
      try {
        const info = await sourceFile.stat()
        if (!info.isFile()) {
          throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot entry is not a regular file: ${file.path}.`)
        }
        data = await sourceFile.readFile()
      } finally {
        await sourceFile.close()
      }
      const digest = createHash('sha256').update(data).digest('hex')
      if (data.byteLength !== file.bytes || digest !== file.sha256) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot file no longer matches its manifest: ${file.path}.`)
      }
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, data, { flag: 'wx' })
    }
    return {
      directory: work,
      dispose: async () => { await removeCopy(storageRoot, work) },
    }
  } catch (cause) {
    const cleanup = await removeCopy(storageRoot, work).then(
      () => ({ ok: true } as const),
      (error: unknown) => ({ ok: false, error } as const),
    )
    if (!cleanup.ok) {
      throw new MiningError(
        'MINING_SNAPSHOT_INTEGRITY_FAILED',
        'The snapshot copy failed and its analysis directory could not be removed.',
        { cause: new AggregateError([cause, cleanup.error]) },
      )
    }
    if (cause instanceof MiningError) throw cause
    signal.throwIfAborted()
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'The snapshot could not be copied for analyzer inspection.', { cause })
  }
}

async function removeCopy(storageRoot: string, work: string): Promise<void> {
  if (!contains(storageRoot, work) || work === storageRoot) {
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'Refusing to remove an analysis directory outside the snapshot root.')
  }
  await rm(work, { recursive: true, force: true })
}

/**
 * Return whether one resolved path remains inside another.
 * @param parent - Containing absolute path.
 * @param child - Candidate absolute path.
 * @returns `true` when the candidate is equal to or below the parent.
 */
export function containsPath(parent: string, child: string): boolean {
  return contains(parent, child)
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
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
