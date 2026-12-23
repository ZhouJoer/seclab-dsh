/** Verified snapshot copies and bounded subprocess execution shared by mining adapters. */

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { MiningError, type MiningErrorCode } from './error.ts'
import type { MiningSnapshot } from './types.ts'

/** Process limits shared by analyzers and dynamic validators. */
export interface MiningExecutionRuntimeOptions {
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

interface MiningExecutionRuntimeContext {
  readonly subprocess: SubprocessRuntime
}

/** Direct command accepted by the shared mining process runtime. */
export interface MiningExecutionCommand {
  readonly command: string
  readonly arguments: readonly string[]
  readonly timeoutMs: number
  readonly input?: string
}

/** Orthogonal process outcomes retained for a dynamic validator. */
export interface MiningExecutionCommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: string
  readonly stderr: string
}

/** One verified writable copy whose lifetime is owned by a single adapter call. */
export interface MiningVerifiedCopy {
  readonly directory: string
  dispose(): Promise<void>
}

type AdapterAttempt<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown }

type CleanupAttempt =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: unknown }

/** Resolve and execute direct commands with bounded output and observed process cleanup. */
export class MiningCommandExecutor {
  /**
   * @param ctx - Subprocess provider defining the execution world.
   * @param options - Shared output and termination limits.
   */
  constructor(
    private readonly ctx: MiningExecutionRuntimeContext,
    private readonly options: MiningExecutionRuntimeOptions,
  ) {}

  /**
   * Execute one command without a shell.
   * @param owner - Adapter identity used in diagnostics.
   * @param failureCode - Stable failure class owned by the calling adapter family.
   * @param cwd - Verified disposable source copy.
   * @param command - Direct executable, arguments, deadline and optional standard input.
   * @param callerSignal - Caller and service-lifetime cancellation.
   * @param executableCache - Operation-local executable resolution cache.
   * @returns independent exit, signal, timeout and retained stream facts.
   */
  async execute(
    owner: string,
    failureCode: MiningErrorCode,
    cwd: string,
    command: MiningExecutionCommand,
    callerSignal: AbortSignal,
    executableCache: Map<string, Promise<string>>,
  ): Promise<MiningExecutionCommandResult> {
    callerSignal.throwIfAborted()
    let executable = executableCache.get(command.command)
    if (executable === undefined) {
      executable = this.resolveExecutable(owner, failureCode, command.command, callerSignal)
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
          stdin: command.input === undefined ? 'ignore' : { data: command.input },
          stdout: { maxBytes: this.options.processOutputBytes },
          stderr: { maxBytes: this.options.processOutputBytes },
        },
        graceMs: this.options.processGraceMs,
        signal,
      })
    } catch (cause) {
      callerSignal.throwIfAborted()
      throw new MiningError(failureCode, `Mining adapter '${owner}' could not start its command.`, { cause })
    }
    const settled = await handle.done.then(outcome => ({ outcome }), (error: unknown) => ({ error }))
    const waited = await handle.waitForExit().then(
      () => ({ ok: true } as const),
      (error: unknown) => ({ ok: false, error } as const),
    )
    callerSignal.throwIfAborted()
    if (!waited.ok) {
      throw new MiningError(
        failureCode,
        `Mining adapter '${owner}' process cleanup could not be observed.`,
        { cause: waited.error },
      )
    }
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (stdout?.lossy || stderr?.lossy) {
      throw new MiningError(
        failureCode,
        `Mining adapter '${owner}' output exceeded ${this.options.processOutputBytes} bytes.`,
      )
    }
    if ('error' in settled) {
      if (!deadline.aborted) {
        throw new MiningError(
          failureCode,
          `Mining adapter '${owner}' did not produce an exit status.`,
          { cause: settled.error },
        )
      }
      return {
        exitCode: null,
        signal: null,
        timedOut: true,
        stdout: stdout?.text ?? '',
        stderr: stderr?.text ?? '',
      }
    }
    return {
      exitCode: settled.outcome.exitCode,
      signal: settled.outcome.signal,
      timedOut: deadline.aborted,
      stdout: stdout?.text ?? '',
      stderr: stderr?.text ?? '',
    }
  }

  private async resolveExecutable(
    owner: string,
    failureCode: MiningErrorCode,
    command: string,
    signal: AbortSignal,
  ): Promise<string> {
    try {
      return await this.ctx.subprocess.resolveExecutable(command, undefined, signal)
    } catch (cause) {
      signal.throwIfAborted()
      throw new MiningError(
        failureCode,
        `Mining adapter '${owner}' could not resolve its configured executable: ${command}.`,
        { cause },
      )
    }
  }
}

/**
 * Run one adapter over a verified disposable snapshot copy and require cleanup.
 * @param snapshot - Durable manifest verified while copying.
 * @param signal - Caller and service-lifetime cancellation.
 * @param failureCode - Failure class used when cleanup cannot be confirmed.
 * @param owner - Adapter identity used in diagnostics.
 * @param run - Adapter operation that owns the copy until it settles.
 * @returns the adapter result after the copy has been removed.
 */
export async function withVerifiedMiningCopy<T>(
  snapshot: MiningSnapshot,
  signal: AbortSignal,
  failureCode: MiningErrorCode,
  owner: string,
  run: (copy: MiningVerifiedCopy) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted()
  const copy = await verifiedCopy(snapshot, signal)
  const attempt: AdapterAttempt<T> = await run(copy).then(
    value => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  )
  const cleanup: CleanupAttempt = await copy.dispose().then(
    () => ({ ok: true }),
    (error: unknown) => ({ ok: false, error }),
  )
  if (!cleanup.ok) {
    const cause = attempt.ok
      ? cleanup.error
      : /* plain-error: retains both causes inside the typed mining failure. */ new AggregateError([
        attempt.error,
        cleanup.error,
      ])
    throw new MiningError(
      failureCode,
      `Mining adapter '${owner}' did not clean up its verified source copy.`,
      { cause },
    )
  }
  if (!attempt.ok) throw attempt.error
  return attempt.value
}

async function verifiedCopy(snapshot: MiningSnapshot, signal: AbortSignal): Promise<MiningVerifiedCopy> {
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
        {
          cause: /* plain-error: retains both causes inside the typed mining failure. */ new AggregateError([
            cause,
            cleanup.error,
          ]),
        },
      )
    }
    if (cause instanceof MiningError) throw cause
    signal.throwIfAborted()
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'The snapshot could not be copied for adapter execution.', { cause })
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
