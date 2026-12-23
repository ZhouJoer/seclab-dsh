/** Cppcheck adapter for selected C/C++ memory-safety validation leads. */

import { isAbsolute, relative, resolve, sep } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { XMLParser } from 'fast-xml-parser'
import { z } from 'zod'
import { containsPath } from './execution-runtime.ts'
import {
  analyzerArtifactSourceLocation, distinctAnalyzerCoverageDiagnostics, distinctAnalyzerLeads,
  isAbsoluteAnalyzerSourceRoot,
} from './analyzer-normalization.ts'
import { MiningError } from './error.ts'
import type {
  MiningAnalyzerAdapter, MiningAnalyzerContext, MiningAnalyzerCoverageDiagnostic, MiningAnalyzerId,
  MiningAnalyzerLead, MiningAnalyzerOutput, MiningSourceLocation,
} from './types.ts'

/** Stable identity of the built-in cppcheck adapter. */
export const CPPCHECK_ANALYZER_ID = brandString<MiningAnalyzerId>('cppcheck')

/** Process configuration for cppcheck lead collection. */
export interface CppcheckOptions {
  readonly cppcheckCommand: string
  readonly cppcheckLauncherArguments: readonly string[]
  readonly cppcheckArguments: readonly string[]
  readonly cppcheckTimeoutMs: number
  readonly cppcheckReportedSourceRoot: string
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

const leadKinds = new Map<string, MiningAnalyzerLead['kind']>([
  ['deallocuse', 'use-after-free'],
  ['arrayIndexOutOfBounds', 'out-of-bounds'],
  ['arrayIndexOutOfBoundsCond', 'out-of-bounds'],
  ['bufferAccessOutOfBounds', 'out-of-bounds'],
  ['containerOutOfBounds', 'out-of-bounds'],
  ['containerOutOfBoundsIndexExpression', 'out-of-bounds'],
  ['negativeIndex', 'out-of-bounds'],
  ['objectIndex', 'out-of-bounds'],
  ['pointerOutOfBounds', 'out-of-bounds'],
  ['pointerOutOfBoundsCond', 'out-of-bounds'],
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
export class CppcheckAnalyzer implements MiningAnalyzerAdapter {
  readonly id = CPPCHECK_ANALYZER_ID
  readonly title = 'Cppcheck'
  readonly languages = ['c', 'cpp'] as const

  /** @param options - Executable, prefix arguments and deadline. */
  constructor(private readonly options: CppcheckOptions) {
    const conflict = options.cppcheckArguments.find(argument =>
      argument === '--xml' || argument.startsWith('--xml-version') || argument.startsWith('--output-format')
      || argument.startsWith('--output-file') || argument.startsWith('--error-exitcode'))
    if (conflict !== undefined) {
      throw new MiningError('MINING_CONFIG_INVALID', `cppcheckArguments cannot override managed output option: ${conflict}.`)
    }
    if (options.cppcheckReportedSourceRoot.length > 0
      && !isAbsoluteAnalyzerSourceRoot(options.cppcheckReportedSourceRoot)) {
      throw new MiningError('MINING_CONFIG_INVALID', 'cppcheckReportedSourceRoot must be an absolute path without traversal segments.')
    }
  }

  /**
   * Inspect one verified source copy for selected UAF and out-of-bounds warnings.
   * @param context - Core-owned source copy and bounded command executor.
   * @returns tool version, major validation leads and coverage diagnostics.
   */
  async inspect(context: MiningAnalyzerContext): Promise<MiningAnalyzerOutput> {
    const version = await this.version(context)
    const sourcePaths = new Set(context.files.map(file => file.path))
    const hasProject = this.options.cppcheckArguments.some(argument =>
      argument === '--project' || argument.startsWith('--project='))
    validateProjectArguments(this.options.cppcheckArguments, context.directory, sourcePaths)
    const result = await context.execute({
      command: this.options.cppcheckCommand,
      arguments: [
        ...this.options.cppcheckLauncherArguments,
        ...this.options.cppcheckArguments,
        '--xml',
        '--xml-version=2',
        '--enable=warning,information,missingInclude',
        '--quiet',
        ...hasProject ? [] : ['.'],
      ],
      timeoutMs: this.options.cppcheckTimeoutMs,
    })
    if (result.exitCode !== 0) {
      throw new MiningError(
        'MINING_ANALYZER_FAILED',
        result.stderr.trim() || `Cppcheck exited with ${String(result.exitCode)}.`,
      )
    }
    const diagnostics = parseCppcheck(result.stderr)
    const leads = diagnostics.flatMap(diagnostic => toLead(
      diagnostic,
      context.directory,
      sourcePaths,
      this.options.cppcheckReportedSourceRoot,
    ))
    const coverageDiagnostics = diagnostics.flatMap(diagnostic =>
      toCoverageDiagnostic(diagnostic, context.directory, sourcePaths, this.options.cppcheckReportedSourceRoot))
    return {
      analyzerVersion: version,
      leads: distinctAnalyzerLeads(leads),
      coverageDiagnostics: distinctAnalyzerCoverageDiagnostics(coverageDiagnostics),
    }
  }

  private async version(context: MiningAnalyzerContext): Promise<string> {
    const result = await context.execute({
      command: this.options.cppcheckCommand,
      arguments: [...this.options.cppcheckLauncherArguments, '--version'],
      timeoutMs: this.options.cppcheckTimeoutMs,
    })
    const version = (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/, 1)[0] ?? ''
    if (result.exitCode !== 0 || version.length === 0) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'Cppcheck did not return a usable version.')
    }
    return version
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
  reportedSourceRoot: string,
): MiningAnalyzerLead[] {
  const kind = leadKinds.get(diagnostic.id)
  if (kind === undefined || diagnostic.severity !== 'error') return []
  const locations = diagnostic.locations.flatMap((location) => {
    const mapped = sourceLocation(location, root, sourcePaths, reportedSourceRoot)
    return mapped === undefined ? [] : [mapped]
  })
  if (locations.length === 0) return []
  return [{
    kind,
    severity: 'high',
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
  reportedSourceRoot: string,
): MiningAnalyzerCoverageDiagnostic[] {
  const mappedLocations = diagnostic.locations.flatMap((item) => {
    const mapped = sourceLocation(item, root, sourcePaths, reportedSourceRoot)
    return mapped === undefined ? [] : [mapped]
  })
  if (coverageIds.has(diagnostic.id)) {
    const location = mappedLocations[0]
    return [{ checkerId: diagnostic.id, message: diagnostic.message, ...location === undefined ? {} : { location } }]
  }
  if (diagnostic.severity !== 'error' || !leadKinds.has(diagnostic.id)
    || diagnostic.locations.length > 0 && mappedLocations.length === diagnostic.locations.length) return []
  const qualifier = diagnostic.locations.length === 0 ? 'missing'
    : mappedLocations.length === 0 ? 'unmapped' : 'partially-unmapped'
  return [{
    checkerId: `${diagnostic.id}-${qualifier}-location`,
    message: diagnostic.locations.length === 0
      ? 'Cppcheck reported a selected diagnostic without a source location.'
      : `Cppcheck reported ${mappedLocations.length === 0 ? 'a selected diagnostic' : 'part of a selected trace'} outside the verified source manifest.`,
  }]
}

function sourceLocation(
  location: z.infer<typeof locationSchema>,
  root: string,
  sourcePaths: ReadonlySet<string>,
  reportedSourceRoot: string,
): MiningSourceLocation | undefined {
  const line = location['@_line'] === undefined ? 1 : Number(location['@_line'])
  const column = location['@_column'] === undefined ? undefined : Number(location['@_column'])
  if (!Number.isSafeInteger(line) || line < 1 || (column !== undefined && (!Number.isSafeInteger(column) || column < 1))) {
    return undefined
  }
  return analyzerArtifactSourceLocation(
    root,
    { uri: location['@_file'] },
    line,
    column,
    sourcePaths,
    reportedSourceRoot,
  )
}

function validateProjectArguments(
  args: readonly string[],
  cwd: string,
  sourcePaths: ReadonlySet<string>,
): void {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === undefined || (argument !== '--project' && !argument.startsWith('--project='))) continue
    const value = argument === '--project' ? args[index + 1] : argument.slice('--project='.length)
    if (argument === '--project') index += 1
    const absolute = value === undefined ? undefined : resolve(cwd, value)
    const path = absolute === undefined ? undefined : relative(cwd, absolute).split(sep).join('/')
    if (value === undefined || value.length === 0 || isAbsolute(value) || absolute === undefined
      || !containsPath(cwd, absolute) || path === undefined || !sourcePaths.has(path)) {
      throw new MiningError(
        'MINING_CONFIG_INVALID',
        'Each cppcheck project file must name a regular manifest file by a relative path inside the verified source copy.',
      )
    }
  }
}
