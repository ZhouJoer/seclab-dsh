/** Shared source-location and duplicate normalization for structured analyzer results. */

import { fileURLToPath } from 'node:url'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { containsPath } from './execution-runtime.ts'
import type { ParsedSarifLocation } from './sarif.ts'
import type {
  MiningAnalyzerCoverageDiagnostic, MiningAnalyzerLead, MiningSourceLocation,
} from './types.ts'

/**
 * Map one SARIF location to an exact file in the verified source copy.
 * @param root - Host path of the verified disposable source copy.
 * @param location - Analyzer-reported SARIF artifact and region.
 * @param sourcePaths - Manifest paths admitted to the verified copy.
 * @param reportedSourceRoot - Optional absolute source root visible inside a launcher such as Docker.
 * @returns verified relative source location, or `undefined` for foreign and malformed paths.
 */
export function sarifSourceLocation(
  root: string,
  location: ParsedSarifLocation,
  sourcePaths: ReadonlySet<string>,
  reportedSourceRoot = '',
): MiningSourceLocation | undefined {
  return analyzerArtifactSourceLocation(
    root,
    location,
    location.line,
    location.column,
    sourcePaths,
    reportedSourceRoot,
  )
}

/**
 * Map one analyzer artifact to an exact file in the verified source copy.
 * @param root - Host path of the verified disposable source copy.
 * @param artifact - Tool-reported URI or native path and optional SARIF base id.
 * @param line - Positive one-based source line.
 * @param column - Optional positive one-based source column.
 * @param sourcePaths - Manifest paths admitted to the verified copy.
 * @param reportedSourceRoot - Optional absolute source root visible inside a launcher such as Docker.
 * @returns verified relative source location, or `undefined` for foreign and malformed paths.
 */
export function analyzerArtifactSourceLocation(
  root: string,
  artifact: { readonly uri: string; readonly uriBaseId?: string },
  line: number,
  column: number | undefined,
  sourcePaths: ReadonlySet<string>,
  reportedSourceRoot = '',
): MiningSourceLocation | undefined {
  const hostPath = resolveHostArtifact(root, artifact)
  if (hostPath !== undefined && containsPath(root, hostPath)) {
    const path = relative(root, hostPath).split(sep).join('/')
    if (sourcePaths.has(path)) return withRegion(path, line, column)
  }
  const reportedPath = resolveReportedArtifact(artifact.uri, reportedSourceRoot)
  if (reportedPath === undefined || !sourcePaths.has(reportedPath)) return undefined
  return withRegion(reportedPath, line, column)
}

/**
 * Test whether a configured launcher source root is an absolute portable path without traversal segments.
 * @param root - Operator-configured path visible to the launched analyzer.
 * @returns `true` for absolute POSIX, UNC, or drive-letter paths.
 */
export function isAbsoluteAnalyzerSourceRoot(root: string): boolean {
  const normalized = normalizePortablePath(root)
  if (!(normalized.startsWith('/') || /^[A-Za-z]:\//u.test(normalized))) return false
  const path = /^[A-Za-z]:\//u.test(normalized) ? normalized.slice(3) : normalized.slice(1)
  return path.split('/').every(segment => segment !== '.' && segment !== '..')
}

/**
 * Remove byte-identical normalized analyzer leads while retaining first-seen order.
 * @param leads - Analyzer leads in tool order.
 * @returns first occurrence of each complete lead identity.
 */
export function distinctAnalyzerLeads(leads: readonly MiningAnalyzerLead[]): MiningAnalyzerLead[] {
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

/**
 * Remove byte-identical analyzer coverage diagnostics while retaining first-seen order.
 * @param diagnostics - Coverage diagnostics in tool order.
 * @returns first occurrence of each complete diagnostic identity.
 */
export function distinctAnalyzerCoverageDiagnostics(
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

function withRegion(path: string, line: number, column: number | undefined): MiningSourceLocation {
  return { path, line, ...column === undefined ? {} : { column } }
}

function resolveHostArtifact(
  root: string,
  artifact: { readonly uri: string; readonly uriBaseId?: string },
): string | undefined {
  const { uri, uriBaseId } = artifact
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

function resolveReportedArtifact(uri: string, reportedSourceRoot: string): string | undefined {
  if (reportedSourceRoot.length === 0) return undefined
  const candidate = portableArtifactPath(uri)
  if (candidate === undefined) return undefined
  const root = normalizePortablePath(reportedSourceRoot)
  const prefix = root.endsWith('/') ? root : root + '/'
  for (const variant of [candidate, candidate.replace(/^\/([A-Za-z]:\/)/, '$1')]) {
    const normalized = normalizePortablePath(variant)
    const caseInsensitive = /^[A-Za-z]:\//u.test(root) || root.startsWith('//')
    const comparable = caseInsensitive ? normalized.toLowerCase() : normalized
    const comparablePrefix = caseInsensitive ? prefix.toLowerCase() : prefix
    if (!comparable.startsWith(comparablePrefix)) continue
    const path = normalized.slice(prefix.length)
    if (path.length > 0 && path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')) {
      return path
    }
  }
  return undefined
}

function portableArtifactPath(uri: string): string | undefined {
  try {
    if (uri.startsWith('file:')) {
      const url = new URL(uri)
      const path = decodeURIComponent(url.pathname)
      return url.hostname.length === 0 || url.hostname.toLowerCase() === 'localhost'
        ? path
        : `//${url.hostname}${path}`
    }
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(uri)) return undefined
    return decodeURIComponent(uri)
  } catch {
    return undefined
  }
}

function normalizePortablePath(path: string): string {
  let normalized = path.replace(/\\/g, '/')
  while (normalized.length > 1 && normalized.endsWith('/') && !/^[A-Za-z]:\/$/u.test(normalized)) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}
