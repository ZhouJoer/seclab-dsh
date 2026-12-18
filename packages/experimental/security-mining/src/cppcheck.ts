/** Bounded cppcheck lead collection over a verified disposable source copy. */

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { XMLParser } from 'fast-xml-parser'
import { z } from 'zod'
import { MiningError } from './error.ts'
import type {
  MiningCcppCoverageDiagnostic, MiningCcppMemorySafetyInspection, MiningCcppMemorySafetyLead,
  MiningSnapshot, MiningSourceLocation,
} from './types.ts'

/** Process configuration for C/C++ memory-safety lead collection. */
export interface CppcheckOptions {
  readonly cppcheckCommand: string
  readonly cppcheckLauncherArguments: readonly string[]
  readonly cppcheckArguments: readonly string[]
  readonly cppcheckTimeoutMs: number
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

interface CppcheckContext {
  readonly subprocess: SubprocessRuntime
}

interface VerifiedCopy {
  readonly directory: string
  dispose(): Promise<void>
}

const locationSchema = z.object({
  '@_file': z.string(),
  '@_line': z.string().optional(),
  '@_column': z.string().optional(),
}).loose()
const errorSchema = z.object({
  '@_id': z.string(),
  '@_severity': z.string(),
  '@_msg': z.string().optional(),
  '@_verbose': z.string().optional(),
  location: z.union([locationSchema, z.array(locationSchema)]).optional(),
}).loose()

const leadKinds = new Map<string, MiningCcppMemorySafetyLead['kind']>([
  ['deallocuse', 'use-after-free'],
  ['arrayIndexOutOfBounds', 'out-of-bounds'],
  ['bufferAccessOutOfBounds', 'out-of-bounds'],
  ['containerOutOfBounds', 'out-of-bounds'],
  ['negativeIndex', 'out-of-bounds'],
  ['objectIndex', 'out-of-bounds'],
])

const coverageIds = new Set([
  'cppcheckError',
  'missingInclude',
  'missingIncludeSystem',
  'preprocessorErrorDirective',
  'purgedConfiguration',
  'syntaxError',
  'tooManyConfigs',
])

/** Runs cppcheck for major C/C++ leads without promoting warnings to report evidence. */
export class CppcheckInspector {
  /**
   * @param ctx - Subprocess provider used to run cppcheck.
   * @param options - Executable, prefix arguments, deadline and output limits.
   */
  constructor(private readonly ctx: CppcheckContext, private readonly options: CppcheckOptions) {
    const conflict = options.cppcheckArguments.find(argument =>
      argument === '--xml' || argument.startsWith('--xml-version') || argument.startsWith('--output-format')
      || argument.startsWith('--output-file') || argument.startsWith('--error-exitcode'))
    if (conflict !== undefined) {
      throw new MiningError('MINING_CONFIG_INVALID', `cppcheckArguments cannot override managed output option: ${conflict}.`)
    }
  }

  /**
   * Inspect one immutable snapshot for selected UAF and out-of-bounds warnings.
   * @param snapshot - Durable snapshot whose bytes are verified while copied.
   * @param signal - Optional caller cancellation.
   * @returns major validation leads and diagnostics that limit analyzer coverage.
   */
  async inspect(snapshot: MiningSnapshot, signal?: AbortSignal): Promise<MiningCcppMemorySafetyInspection> {
    const executable = await this.resolveExecutable(signal)
    const copy = await verifiedCopy(snapshot, signal)
    try {
      const xml = await this.run(executable, copy.directory, signal)
      const diagnostics = parseCppcheck(xml)
      const sourcePaths = new Set(snapshot.files.map(file => file.path))
      return {
        leads: diagnostics.flatMap(diagnostic => toLead(diagnostic, copy.directory, sourcePaths)),
        coverageDiagnostics: diagnostics.flatMap(diagnostic =>
          toCoverageDiagnostic(diagnostic, copy.directory, sourcePaths)),
        snapshotCoverageGaps: snapshot.coverageGaps,
      }
    } finally {
      await copy.dispose()
    }
  }

  private async resolveExecutable(signal?: AbortSignal): Promise<string> {
    try {
      return await this.ctx.subprocess.resolveExecutable(this.options.cppcheckCommand, undefined, signal)
    } catch (cause) {
      signal?.throwIfAborted()
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `The configured cppcheck executable could not be resolved: ${this.options.cppcheckCommand}.`,
        { cause },
      )
    }
  }

  private async run(executable: string, cwd: string, signal?: AbortSignal): Promise<string> {
    const deadline = AbortSignal.timeout(this.options.cppcheckTimeoutMs)
    const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
    const hasProject = this.options.cppcheckArguments.some(argument =>
      argument === '--project' || argument.startsWith('--project='))
    validateProjectArgument(this.options.cppcheckArguments, cwd)
    let handle: SubprocessHandle
    try {
      handle = this.ctx.subprocess.spawn({
        argv: [
          executable,
          ...this.options.cppcheckLauncherArguments,
          ...this.options.cppcheckArguments,
          '--xml',
          '--xml-version=2',
          '--enable=warning,information,missingInclude',
          '--quiet',
          ...hasProject ? [] : ['.'],
        ],
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: this.options.processOutputBytes },
          stderr: { maxBytes: this.options.processOutputBytes },
        },
        graceMs: this.options.processGraceMs,
        signal: combined,
      })
    } catch (cause) {
      signal?.throwIfAborted()
      throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck could not start.', { cause })
    }
    const settled = await handle.done.then(outcome => ({ outcome }), (error: unknown) => ({ error }))
    await handle.waitForExit()
    signal?.throwIfAborted()
    if (deadline.aborted) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        `Cppcheck exceeded ${this.options.cppcheckTimeoutMs}ms.`,
        'error' in settled ? { cause: settled.error } : undefined,
      )
    }
    if ('error' in settled) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck did not produce an exit status.', { cause: settled.error })
    }
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (stdout?.lossy || stderr?.lossy) {
      throw new MiningError('MINING_ANALYZER_FAILED', `Cppcheck output exceeded ${this.options.processOutputBytes} bytes.`)
    }
    if (settled.outcome.exitCode !== 0) {
      throw new MiningError('MINING_ANALYZER_FAILED', stderr?.text.trim() || `Cppcheck exited with ${String(settled.outcome.exitCode)}.`)
    }
    return stderr?.text ?? ''
  }
}

interface ParsedDiagnostic {
  readonly id: string
  readonly severity: string
  readonly message: string
  readonly locations: readonly z.infer<typeof locationSchema>[]
}

function parseCppcheck(output: string): ParsedDiagnostic[] {
  const start = output.indexOf('<?xml')
  const end = output.lastIndexOf('</results>')
  if (start < 0 || end < start) {
    throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck did not return a complete XML result document.')
  }
  let parsed: unknown
  try {
    parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      parseAttributeValue: false,
      processEntities: false,
    }).parse(output.slice(start, end + '</results>'.length))
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck returned malformed XML.', { cause })
  }
  let results: Record<string, unknown>
  try {
    results = z.object({ results: z.record(z.string(), z.unknown()) }).parse(parsed).results
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck XML has invalid result fields.', { cause })
  }
  const rawErrors = results.errors
  if (rawErrors === undefined || rawErrors === '') return []
  let entries: unknown
  try {
    entries = z.object({ error: z.unknown().optional() }).loose().parse(rawErrors).error
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck XML has invalid error fields.', { cause })
  }
  if (entries === undefined) return []
  let errors: z.infer<typeof errorSchema>[]
  try {
    errors = z.array(errorSchema).parse(Array.isArray(entries) ? entries : [entries])
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck XML has invalid diagnostic fields.', { cause })
  }
  return errors.map(error => ({
    id: error['@_id'],
    severity: error['@_severity'],
    message: error['@_verbose'] ?? error['@_msg'] ?? error['@_id'],
    locations: error.location === undefined ? [] : Array.isArray(error.location) ? error.location : [error.location],
  }))
}

function toLead(
  diagnostic: ParsedDiagnostic,
  root: string,
  sourcePaths: ReadonlySet<string>,
): MiningCcppMemorySafetyLead[] {
  const kind = leadKinds.get(diagnostic.id)
  if (kind === undefined || diagnostic.severity !== 'error') return []
  const locations = diagnostic.locations.flatMap((location) => {
    const mapped = sourceLocation(location, root, sourcePaths)
    return mapped === undefined ? [] : [mapped]
  })
  if (locations.length === 0) return []
  return [{
    kind,
    severity: 'high',
    checker: 'cppcheck',
    checkerId: diagnostic.id,
    message: diagnostic.message,
    locations,
    validationRequired: 'dynamic-confirmation-or-complete-static-proof',
  }]
}

function toCoverageDiagnostic(
  diagnostic: ParsedDiagnostic,
  root: string,
  sourcePaths: ReadonlySet<string>,
): MiningCcppCoverageDiagnostic[] {
  if (!coverageIds.has(diagnostic.id)) return []
  const location = diagnostic.locations.map(item => sourceLocation(item, root, sourcePaths)).find(item => item !== undefined)
  return [{ checkerId: diagnostic.id, message: diagnostic.message, ...location === undefined ? {} : { location } }]
}

function sourceLocation(
  location: z.infer<typeof locationSchema>,
  root: string,
  sourcePaths: ReadonlySet<string>,
): MiningSourceLocation | undefined {
  const absolute = resolve(root, location['@_file'])
  if (!contains(root, absolute)) return undefined
  const line = location['@_line'] === undefined ? 1 : Number(location['@_line'])
  const column = location['@_column'] === undefined ? undefined : Number(location['@_column'])
  if (!Number.isSafeInteger(line) || line < 1 || (column !== undefined && (!Number.isSafeInteger(column) || column < 1))) {
    return undefined
  }
  const path = relative(root, absolute).split(sep).join('/')
  if (!sourcePaths.has(path)) return undefined
  return { path, line, ...column === undefined ? {} : { column } }
}

async function verifiedCopy(snapshot: MiningSnapshot, signal?: AbortSignal): Promise<VerifiedCopy> {
  const storageRoot = dirname(snapshot.directory)
  const work = await mkdtemp(join(storageRoot, '.analysis-'))
  if (!contains(storageRoot, work) || work === storageRoot) {
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'Refusing to use an analysis directory outside the snapshot root.')
  }
  try {
    const sourceRoot = await realpath(join(snapshot.directory, 'content'))
    for (const file of snapshot.files) {
      signal?.throwIfAborted()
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
    await removeCopy(storageRoot, work)
    if (cause instanceof MiningError) throw cause
    signal?.throwIfAborted()
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'The snapshot could not be copied for C/C++ inspection.', { cause })
  }
}

async function removeCopy(storageRoot: string, work: string): Promise<void> {
  if (!contains(storageRoot, work) || work === storageRoot) {
    throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', 'Refusing to remove an analysis directory outside the snapshot root.')
  }
  await rm(work, { recursive: true, force: true })
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

function validateProjectArgument(args: readonly string[], cwd: string): void {
  const index = args.findIndex(argument => argument === '--project' || argument.startsWith('--project='))
  if (index < 0) return
  const argument = args[index]
  if (argument === undefined) return
  const value = argument === '--project' ? args[index + 1] : argument.slice('--project='.length)
  if (value === undefined || value.length === 0 || !contains(cwd, resolve(cwd, value))) {
    throw new MiningError('MINING_CONFIG_INVALID', 'The cppcheck project file must be a relative path inside the verified source copy.')
  }
}
