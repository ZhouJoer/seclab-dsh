/** Clang Static Analyzer adapter for selected C/C++ memory-safety leads. */

import { brandString } from '@deepseek-ai/dsh-brand'
import {
  distinctAnalyzerCoverageDiagnostics, distinctAnalyzerLeads, isAbsoluteAnalyzerSourceRoot, sarifSourceLocation,
} from './analyzer-normalization.ts'
import { MiningError } from './error.ts'
import { parseSarif, type ParsedSarifDiagnostic } from './sarif.ts'
import type {
  MiningAnalyzerAdapter, MiningAnalyzerContext, MiningAnalyzerCoverageDiagnostic, MiningAnalyzerId,
  MiningAnalyzerLead, MiningAnalyzerOutput,
} from './types.ts'

/** Stable identity of the built-in Clang Static Analyzer adapter. */
export const CLANG_STATIC_ANALYZER_ID = brandString<MiningAnalyzerId>('clang-static-analyzer')

/** Process, path mapping and translation-unit limits for Clang static analysis. */
export interface ClangStaticAnalyzerOptions {
  readonly clangCommand: string
  readonly clangLauncherArguments: readonly string[]
  readonly clangArguments: readonly string[]
  readonly clangTimeoutMs: number
  readonly clangMaxTranslationUnits: number
  readonly clangReportedSourceRoot: string
}

const outOfBoundsRuleIds = new Set([
  'security.ArrayBound',
  'alpha.security.ArrayBoundV2',
])

const useAfterFreeRuleIds = new Set([
  'unix.Malloc',
  'cplusplus.NewDelete',
  'cplusplus.InnerPointer',
])

const sourceExtensions = ['.c', '.cc', '.cpp', '.cxx', '.c++'] as const
const managedCheckers = [
  'security.ArrayBound',
  'unix.Malloc',
  'cplusplus.NewDelete',
  'cplusplus.InnerPointer',
] as const

/** Runs Clang's path-sensitive analyzer one verified translation unit at a time. */
export class ClangStaticAnalyzer implements MiningAnalyzerAdapter {
  readonly id = CLANG_STATIC_ANALYZER_ID
  readonly title = 'Clang Static Analyzer'
  readonly languages = ['c', 'cpp'] as const

  /** @param options - Executable, compiler arguments, source-root mapping, deadline and file limit. */
  constructor(private readonly options: ClangStaticAnalyzerOptions) {
    const conflict = options.clangArguments.find(isManagedArgument)
    if (conflict !== undefined) {
      throw new MiningError('MINING_CONFIG_INVALID', `clangArguments cannot override managed analysis option: ${conflict}.`)
    }
    if (options.clangReportedSourceRoot.length > 0
      && !isAbsoluteAnalyzerSourceRoot(options.clangReportedSourceRoot)) {
      throw new MiningError('MINING_CONFIG_INVALID', 'clangReportedSourceRoot must be an absolute path without traversal segments.')
    }
  }

  /**
   * Inspect C and C++ translation units without linking or executing project code.
   * @param context - Core-owned verified source copy and bounded command executor.
   * @returns Clang version, selected major leads and incomplete-analysis diagnostics.
   */
  async inspect(context: MiningAnalyzerContext): Promise<MiningAnalyzerOutput> {
    const analyzerVersion = await this.version(context)
    const sourcePaths = new Set(context.files.map(file => file.path))
    const translationUnits = context.files.map(file => file.path)
      .filter(path => sourceExtensions.some(extension => path.toLowerCase().endsWith(extension)))
      .sort((left, right) => left.localeCompare(right))
    const selected = translationUnits.slice(0, this.options.clangMaxTranslationUnits)
    const leads: MiningAnalyzerLead[] = []
    const coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[] = []
    if (translationUnits.length > selected.length) {
      const firstOmitted = translationUnits[selected.length]
      coverageDiagnostics.push({
        checkerId: 'translation-unit-limit',
        message: `Clang analysis stopped after ${selected.length} of ${translationUnits.length} C/C++ translation units.`,
        ...firstOmitted === undefined ? {} : { location: { path: firstOmitted, line: 1 } },
      })
    }
    if (translationUnits.length === 0) {
      coverageDiagnostics.push({
        checkerId: 'no-translation-units',
        message: 'Clang found no C or C++ translation units in the verified source snapshot.',
      })
    }
    for (const path of selected) {
      context.signal.throwIfAborted()
      const result = await context.execute({
        command: this.options.clangCommand,
        arguments: [
          ...this.options.clangLauncherArguments,
          ...this.options.clangArguments,
          '--analyze',
          '-Xanalyzer',
          `-analyzer-checker=${managedCheckers.join(',')}`,
          '--analyzer-output',
          'sarif',
          '-o',
          '-',
          `./${path}`,
        ],
        timeoutMs: this.options.clangTimeoutMs,
      })
      if (result.stdout.trim().length === 0) {
        if (result.exitCode === 0) {
          throw new MiningError('MINING_ANALYZER_FAILED', `Clang returned no SARIF document while analyzing ${path}.`)
        }
        coverageDiagnostics.push({
          checkerId: `clang-exit-${result.exitCode}`,
          message: clangFailureMessage(path, result.exitCode, result.stderr),
          location: { path, line: 1 },
        })
        continue
      }
      const normalized = normalizeDiagnostics(
        parseSarif(result.stdout, 'Clang'),
        context.directory,
        sourcePaths,
        this.options.clangReportedSourceRoot,
      )
      leads.push(...normalized.leads)
      coverageDiagnostics.push(...normalized.coverageDiagnostics)
      if (result.exitCode !== 0 && !normalized.hasCompilerError) {
        coverageDiagnostics.push({
          checkerId: `clang-exit-${result.exitCode}`,
          message: clangFailureMessage(path, result.exitCode, result.stderr),
          location: { path, line: 1 },
        })
      }
    }
    return {
      analyzerVersion,
      leads: distinctAnalyzerLeads(leads),
      coverageDiagnostics: distinctAnalyzerCoverageDiagnostics(coverageDiagnostics),
    }
  }

  private async version(context: MiningAnalyzerContext): Promise<string> {
    const result = await context.execute({
      command: this.options.clangCommand,
      arguments: [...this.options.clangLauncherArguments, '--version'],
      timeoutMs: this.options.clangTimeoutMs,
    })
    const version = (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/, 1)[0] ?? ''
    if (result.exitCode !== 0 || version.length === 0) {
      throw new MiningError('MINING_ANALYZER_FAILED', 'Clang did not return a usable version.')
    }
    return version
  }
}

function isManagedArgument(argument: string): boolean {
  return argument === '--analyze'
    || argument === '-analyze'
    || argument === '--analyzer-output'
    || argument.startsWith('--analyzer-output=')
    || argument === '-Xanalyzer'
    || argument === '-Xclang'
    || argument === '-cc1'
    || argument === '-fsyntax-only'
    || argument === '-c'
    || argument === '-S'
    || argument === '-E'
    || argument === '-o'
    || argument.startsWith('-o')
    || argument === '-x'
    || argument.startsWith('-x')
    || argument.startsWith('-fdiagnostics-format=')
    || argument === '--'
    || argument === '--help'
    || argument === '--version'
    || argument.startsWith('@')
}

function normalizeDiagnostics(
  diagnostics: readonly ParsedSarifDiagnostic[],
  root: string,
  sourcePaths: ReadonlySet<string>,
  reportedSourceRoot: string,
): {
  readonly leads: MiningAnalyzerLead[]
  readonly coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[]
  readonly hasCompilerError: boolean
} {
  const leads: MiningAnalyzerLead[] = []
  const coverageDiagnostics: MiningAnalyzerCoverageDiagnostic[] = []
  let hasCompilerError = false
  for (const diagnostic of diagnostics) {
    const checkerId = diagnostic.ruleId.startsWith('clang-analyzer-')
      ? diagnostic.ruleId.slice('clang-analyzer-'.length)
      : diagnostic.ruleId
    const locations = diagnostic.locations.flatMap((location) => {
      const mapped = sarifSourceLocation(root, location, sourcePaths, reportedSourceRoot)
      return mapped === undefined ? [] : [mapped]
    })
    const kind = leadKind(checkerId, diagnostic.message)
    if (kind !== undefined && (diagnostic.level === 'warning' || diagnostic.level === 'error')) {
      if (locations.length > 0) {
        leads.push({
          kind,
          severity: 'high',
          checkerId,
          message: diagnostic.message,
          locations,
          validationRequired: 'dynamic-confirmation-or-complete-static-proof',
        })
      } else {
        coverageDiagnostics.push({
          checkerId: `${checkerId}-unmapped-location`,
          message: `Clang reported a selected ${checkerId} diagnostic outside the verified source manifest.`,
        })
      }
      if (locations.length > 0 && locations.length < diagnostic.locations.length) {
        coverageDiagnostics.push({
          checkerId: `${checkerId}-partially-unmapped-location`,
          message: `Clang reported part of a selected ${checkerId} trace outside the verified source manifest.`,
        })
      }
    }
    if (diagnostic.level === 'error' && kind === undefined) {
      hasCompilerError = true
      const location = locations[0]
      coverageDiagnostics.push({
        checkerId,
        message: diagnostic.message,
        ...location === undefined ? {} : { location },
      })
    }
  }
  return { leads, coverageDiagnostics, hasCompilerError }
}

function leadKind(checkerId: string, message: string): MiningAnalyzerLead['kind'] | undefined {
  if (outOfBoundsRuleIds.has(checkerId)) return 'out-of-bounds'
  if (!useAfterFreeRuleIds.has(checkerId)) return undefined
  return /(?:use|used|dereferenc\w*)[^\n]{0,80}after[^\n]{0,40}(?:freed|released|re\/deallocation|lifetime)/iu.test(message)
    ? 'use-after-free'
    : undefined
}

function clangFailureMessage(path: string, exitCode: number, stderr: string): string {
  const detail = stderr.split(/\r?\n/u).map(line => line.trim()).find(line => line.length > 0)
  const suffix = detail === undefined ? '' : `: ${detail.slice(0, 512)}`
  return `Clang exited with ${exitCode} while analyzing ${path}${suffix}`
}
