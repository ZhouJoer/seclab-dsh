/** GCC `-fanalyzer` adapter for C use-after-free and out-of-bounds leads. */

import { fileURLToPath } from 'node:url'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { containsPath } from './analyzer.ts'
import { MiningError } from './error.ts'
import { parseSarif, type ParsedSarifDiagnostic, type ParsedSarifLocation } from './sarif.ts'
import type {
  MiningAnalyzerAdapter, MiningAnalyzerContext, MiningAnalyzerCoverageDiagnostic, MiningAnalyzerId,
  MiningAnalyzerLead, MiningAnalyzerOutput, MiningSourceLocation,
} from './types.ts'

/** Stable identity of the built-in GCC static-analyzer adapter. */
export const GCC_FANALYZER_ID = brandString<MiningAnalyzerId>('gcc-fanalyzer')

/** Process and source limits for GCC static analysis. */
export interface GccFanalyzerOptions {
  readonly gccCommand: string
  readonly gccLauncherArguments: readonly string[]
  readonly gccArguments: readonly string[]
  readonly gccTimeoutMs: number
  readonly gccMaxTranslationUnits: number
}

const leadKinds = new Map<string, MiningAnalyzerLead['kind']>([
  ['-Wanalyzer-use-after-free', 'use-after-free'],
  ['-Wanalyzer-out-of-bounds', 'out-of-bounds'],
])

const incompleteRuleIds = new Set([
  '-Wanalyzer-symbol-too-complex',
  '-Wanalyzer-too-complex',
])

/** Runs GCC's interprocedural C analyzer one translation unit at a time. */
export class GccFanalyzer implements MiningAnalyzerAdapter {
  readonly id = GCC_FANALYZER_ID
  readonly title = 'GCC static analyzer'
  readonly languages = ['c'] as const

  /** @param options - Executable, compiler arguments, per-file deadline and translation-unit limit. */
  constructor(private readonly options: GccFanalyzerOptions) {
    const conflict = options.gccArguments.find(isManagedArgument)
    if (conflict !== undefined) {
      throw new MiningError('MINING_CONFIG_INVALID', `gccArguments cannot override managed analysis option: ${conflict}.`)
    }
  }

  /**
   * Inspect C translation units without linking or executing project code.
   * @param context - Core-owned verified source copy and bounded command executor.
   * @returns GCC version, selected major leads and incomplete-analysis diagnostics.
   */
  async inspect(context: MiningAnalyzerContext): Promise<MiningAnalyzerOutput> {
    const analyzerVersion = await this.version(context)
    const sourcePaths = new Set(context.files.map(file => file.path))
    const translationUnits = context.files
      .map(file => file.path)
      .filter(path => path.endsWith('.c'))
      .sort((left, right) => left.localeCompare(right))
    const selected = translationUnits.slice(0, this.options.gccMaxTranslationUnits)
    const leads: MiningAnalyzerLead[] = []
    const coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[] = []
    if (translationUnits.length > selected.length) {
      const firstOmitted = translationUnits[selected.length]
      coverageDiagnostics.push({
        checkerId: 'translation-unit-limit',
        message: `GCC analysis stopped after ${selected.length} of ${translationUnits.length} C translation units.`,
        ...firstOmitted === undefined ? {} : { location: { path: firstOmitted, line: 1 } },
      })
    }
    for (const path of selected) {
      context.signal.throwIfAborted()
      const result = await context.execute({
        command: this.options.gccCommand,
        arguments: [
          ...this.options.gccLauncherArguments,
          ...this.options.gccArguments,
          '-fanalyzer',
          '-fsyntax-only',
          '-fdiagnostics-format=sarif-stderr',
          '--',
          path,
        ],
        timeoutMs: this.options.gccTimeoutMs,
      })
      const diagnostics = parseSarif(result.stderr, 'GCC')
      const normalized = normalizeDiagnostics(diagnostics, context.directory, sourcePaths)
      leads.push(...normalized.leads)
      coverageDiagnostics.push(...normalized.coverageDiagnostics)
      if (result.exitCode !== 0 && !normalized.hasCompilerError) {
        coverageDiagnostics.push({
          checkerId: `gcc-exit-${result.exitCode}`,
          message: `GCC exited with ${result.exitCode} while analyzing ${path}.`,
          location: { path, line: 1 },
        })
      }
    }
    return {
      analyzerVersion,
      leads: distinctLeads(leads),
      coverageDiagnostics: distinctCoverageDiagnostics(coverageDiagnostics),
    }
  }

  private async version(context: MiningAnalyzerContext): Promise<string> {
    const result = await context.execute({
      command: this.options.gccCommand,
      arguments: [...this.options.gccLauncherArguments, '--version'],
      timeoutMs: this.options.gccTimeoutMs,
    })
    const version = (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/, 1)[0] ?? ''
    if (result.exitCode !== 0 || version.length === 0) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'GCC did not return a usable version.')
    }
    return version
  }
}

function isManagedArgument(argument: string): boolean {
  return argument === '-fanalyzer'
    || argument === '--'
    || argument === '-fno-analyzer'
    || argument === '-fsyntax-only'
    || argument === '-c'
    || argument === '-S'
    || argument === '-E'
    || argument === '-o'
    || argument.startsWith('-o')
    || argument === '-x'
    || argument.startsWith('-x')
    || argument.startsWith('-fdiagnostics-format=')
    || argument.startsWith('-fdiagnostics-add-output=')
    || argument.startsWith('-fdiagnostics-set-output=')
    || argument === '--help'
    || argument === '--version'
    || argument.startsWith('@')
}

function normalizeDiagnostics(
  diagnostics: readonly ParsedSarifDiagnostic[],
  root: string,
  sourcePaths: ReadonlySet<string>,
): {
  readonly leads: MiningAnalyzerLead[]
  readonly coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[]
  readonly hasCompilerError: boolean
} {
  const leads: MiningAnalyzerLead[] = []
  const coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[] = []
  let hasCompilerError = false
  for (const diagnostic of diagnostics) {
    const locations = diagnostic.locations.flatMap((location) => {
      const mapped = sourceLocation(location, root, sourcePaths)
      return mapped === undefined ? [] : [mapped]
    })
    const kind = leadKinds.get(diagnostic.ruleId)
    if (kind !== undefined && locations.length > 0 && (diagnostic.level === 'warning' || diagnostic.level === 'error')) {
      leads.push({
        kind,
        severity: 'high',
        checkerId: diagnostic.ruleId,
        message: diagnostic.message,
        locations,
        validationRequired: 'dynamic-confirmation-or-complete-static-proof',
      })
    }
    if (diagnostic.level === 'error' && kind === undefined) hasCompilerError = true
    if (incompleteRuleIds.has(diagnostic.ruleId) || (diagnostic.level === 'error' && kind === undefined)) {
      const location = locations[0]
      coverageDiagnostics.push({
        checkerId: diagnostic.ruleId,
        message: diagnostic.message,
        ...location === undefined ? {} : { location },
      })
    }
  }
  return { leads, coverageDiagnostics, hasCompilerError }
}

function sourceLocation(
  location: ParsedSarifLocation,
  root: string,
  sourcePaths: ReadonlySet<string>,
): MiningSourceLocation | undefined {
  const absolute = resolveArtifact(root, location)
  if (absolute === undefined || !containsPath(root, absolute)) return undefined
  const path = relative(root, absolute).split(sep).join('/')
  if (!sourcePaths.has(path)) return undefined
  return { path, line: location.line, ...location.column === undefined ? {} : { column: location.column } }
}

function resolveArtifact(root: string, location: ParsedSarifLocation): string | undefined {
  const { uri, uriBaseId } = location
  if (uriBaseId !== undefined && uriBaseId !== 'PWD') return undefined
  if (uri.startsWith('file:')) {
    try {
      return fileURLToPath(uri)
    } catch {
      return undefined
    }
  }
  if (isAbsolute(uri)) return resolve(uri)
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(uri)) return undefined
  try {
    return resolve(root, decodeURIComponent(uri))
  } catch {
    return undefined
  }
}

function distinctLeads(leads: readonly MiningAnalyzerLead[]): MiningAnalyzerLead[] {
  const seen = new Set<string>()
  return leads.filter((lead) => {
    const key = JSON.stringify([
      lead.kind,
      lead.checkerId,
      lead.message,
      lead.locations.map(location => [location.path, location.line, location.column ?? null]),
    ])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function distinctCoverageDiagnostics(
  diagnostics: readonly MiningAnalyzerCoverageDiagnostic[],
): MiningAnalyzerCoverageDiagnostic[] {
  const seen = new Set<string>()
  return diagnostics.filter((diagnostic) => {
    const key = JSON.stringify([
      diagnostic.checkerId,
      diagnostic.message,
      diagnostic.location?.path ?? null,
      diagnostic.location?.line ?? null,
      diagnostic.location?.column ?? null,
    ])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
