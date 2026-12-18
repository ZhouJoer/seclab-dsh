/** Conservative Python AST source-to-shell inspection over an immutable snapshot. */

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { z } from 'zod'
import { MiningError } from './error.ts'
import type {
  MiningMachineRunId, MiningPythonCommandInjectionInspection, MiningSnapshot,
} from './types.ts'

/** Process configuration for the Python AST inspector. */
export interface PythonCommandInjectionOptions {
  readonly pythonCommand: string
  readonly analyzerTimeoutMs: number
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

interface PythonCommandInjectionContext {
  readonly subprocess: SubprocessRuntime
}

const locationSchema = z.object({ path: z.string(), line: z.number().int().positive(), column: z.number().int().positive() }).strict()
const tracedLocationSchema = locationSchema.extend({ fact: z.string() }).strict()
const outputSchema = z.object({
  findings: z.array(z.object({
    path: z.string(),
    line: z.number().int().positive(),
    entryPoint: tracedLocationSchema,
    dangerousOperation: locationSchema,
    trace: z.array(tracedLocationSchema).min(2),
  }).strict()),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() }).strict()),
}).strict()

/** Runs the packaged AST inspector without importing or executing project modules. */
export class PythonCommandInjectionInspector {
  /**
   * @param ctx - Subprocess provider used to run the packaged parser.
   * @param options - Python executable and bounded process settings.
   */
  constructor(private readonly ctx: PythonCommandInjectionContext, private readonly options: PythonCommandInjectionOptions) {}

  /**
   * Inspect Python files in one snapshot for direct source-to-shell flows.
   * @param snapshot - Immutable source snapshot.
   * @param producerRunId - Machine run credited with the static evidence.
   * @param signal - Optional caller cancellation.
   * @returns evidence-complete candidates and files skipped by Python parsing.
   */
  async inspect(
    snapshot: MiningSnapshot,
    producerRunId: MiningMachineRunId,
    signal?: AbortSignal,
  ): Promise<MiningPythonCommandInjectionInspection> {
    let executable: string
    try {
      executable = await this.ctx.subprocess.resolveExecutable(this.options.pythonCommand, undefined, signal)
    } catch (cause) {
      signal?.throwIfAborted()
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `The configured Python analyzer executable could not be resolved: ${this.options.pythonCommand}.`,
        { cause },
      )
    }
    const script = fileURLToPath(new URL('../resources/python-command-injection.py', import.meta.url))
    const deadline = AbortSignal.timeout(this.options.analyzerTimeoutMs)
    const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
    let handle: SubprocessHandle
    try {
      handle = this.ctx.subprocess.spawn({
        argv: [executable, '-I', '-B', script, join(snapshot.directory, 'content')],
        cwd: snapshot.directory,
        stdio: {
          stdin: 'pipe',
          stdout: { maxBytes: this.options.processOutputBytes },
          stderr: { maxBytes: this.options.processOutputBytes },
        },
        graceMs: this.options.processGraceMs,
        signal: combined,
        env: { PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONSAFEPATH: '1' },
      })
    } catch (cause) {
      signal?.throwIfAborted()
      throw new MiningError('MINING_ANALYZER_FAILED', 'The Python command-injection inspector could not start.', { cause })
    }
    const stdin = handle.stdin
    if (stdin === undefined) {
      handle.terminate()
      await handle.waitForExit()
      throw new MiningError('MINING_ANALYZER_FAILED', 'The subprocess provider did not expose the analyzer input pipe.')
    }
    const manifest = JSON.stringify({
      files: snapshot.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })),
    })
    const feeding = new Promise<void>((resolve) => {
      let settled = false
      const finish = (): void => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      stdin.once('error', finish)
      stdin.once('close', finish)
      stdin.end(manifest, finish)
    })
    const settled = await handle.done.then(outcome => ({ outcome }), (error: unknown) => ({ error }))
    await handle.waitForExit()
    stdin.destroy()
    await feeding
    signal?.throwIfAborted()
    if (deadline.aborted) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `The Python command-injection inspector exceeded ${this.options.analyzerTimeoutMs}ms.`,
        'error' in settled ? { cause: settled.error } : undefined,
      )
    }
    if ('error' in settled) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        'The Python command-injection inspector did not produce an exit status.',
        { cause: settled.error },
      )
    }
    const { outcome } = settled
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (outcome.exitCode === 2 && stderr?.text.startsWith('snapshot integrity verification failed:')) {
      throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', stderr.text.trim())
    }
    if (outcome.exitCode !== 0 || stdout?.lossy || stderr?.lossy) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        stderr?.text.trim() || 'The Python command-injection inspector failed or exceeded its output limit.',
      )
    }
    let raw: unknown
    try {
      raw = JSON.parse(stdout?.text ?? '')
    } catch (error) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'The Python command-injection inspector returned invalid JSON.', { cause: error })
    }
    let output: z.infer<typeof outputSchema>
    try {
      output = outputSchema.parse(raw)
    } catch (error) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'The Python command-injection inspector returned invalid fields.', { cause: error })
    }
    return {
      candidates: output.findings.map(finding => ({
        kind: 'command-injection',
        severity: 'critical',
        title: `Shell command injection at ${finding.path}:${finding.line}`,
        summary: 'External input reaches a shell-executing Python API through a direct, unsanitized data-flow path.',
        locations: [
          { path: finding.entryPoint.path, line: finding.entryPoint.line, column: finding.entryPoint.column },
          finding.dangerousOperation,
        ],
        evidence: {
          kind: 'complete-static-proof',
          producerRunId,
          entryPoint: {
            path: finding.entryPoint.path,
            line: finding.entryPoint.line,
            column: finding.entryPoint.column,
          },
          dangerousOperation: finding.dangerousOperation,
          trace: finding.trace.map(step => ({
            location: { path: step.path, line: step.line, column: step.column },
            fact: step.fact,
          })),
          requiredPreconditions: ['An attacker can control the recorded external input source and reach the shell call.'],
          eliminatedAlternatives: [
            'The traced straight-line path contains no shlex.quote call or unknown function transformation.',
            'The sink is os.system or a subprocess API with shell=True.',
          ],
        },
      })),
      skippedFiles: output.skipped,
      snapshotCoverageGaps: snapshot.coverageGaps,
    }
  }
}
