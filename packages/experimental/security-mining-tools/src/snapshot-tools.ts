/** Model tools that expose only the immutable source snapshot bound to one Mining Session. */

import type { Context } from '@deepseek-ai/cordis'
import {
  MiningError,
  type MiningExtensionSnapshotReader,
  type MiningSnapshot,
  type MiningSnapshotFile,
} from '@deepseek-ai/dsh-security-mining'
import {
  defineTool,
  ToolArgsError,
  ToolContextUnavailableError,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import picomatch from 'picomatch'
import type { Config } from './index.ts'

interface BoundSnapshot {
  readonly snapshot: MiningSnapshot
}

interface BoundSnapshotAccess extends BoundSnapshot {
  readonly reader: MiningExtensionSnapshotReader
}

interface ReadRequest {
  readonly path: string
  readonly offset: number
  readonly limit: number
}

interface SearchRequest {
  readonly query: string
  readonly include?: string
  readonly caseSensitive: boolean
}

interface SkippedSearchFile {
  readonly path: string
  readonly reason: 'file-too-large' | 'not-utf8-text'
}

const output = {
  schema: { type: 'json' } as const,
  render: (_args: unknown, value: JsonValue) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}

/**
 * Register bounded source-inspection tools for the current immutable Mining snapshot.
 * @param ctx - Mining services and Agent-scoped tool registry.
 * @param config - Read, listing, search and result limits.
 * @param json - Complete-result size validator.
 */
export function registerSnapshotTools(
  ctx: Context,
  config: Config,
  json: (value: unknown) => JsonValue,
): void {
  ctx.tools.register(defineTool({
    name: 'security_mining_snapshot',
    description: 'Read identity and coverage of the immutable source snapshot bound to this Mining Session. Returns the declared source, manifest counts, Git state, and a bounded list of coverage gaps without exposing the Workspace directory.',
    parameters: {},
    output,
    execute: (_args: Record<string, never>, exec) => {
      const snapshot = boundSnapshot(ctx, exec)
      const coverageGaps = snapshot.snapshot.coverageGaps.slice(0, config.snapshotMaxCoverageGaps)
      return Promise.resolve(json({
        id: snapshot.snapshot.id,
        source: snapshot.snapshot.source,
        fileCount: snapshot.snapshot.files.length,
        totalBytes: snapshot.snapshot.totalBytes,
        coverageGapCount: snapshot.snapshot.coverageGaps.length,
        coverageGaps,
        coverageGapsTruncated: coverageGaps.length < snapshot.snapshot.coverageGaps.length,
        git: snapshot.snapshot.git ?? null,
        createdAt: snapshot.snapshot.createdAt,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'security_mining_read',
    description: 'Read a bounded line window from one UTF-8 text file in the immutable source snapshot bound to this Mining Session. The path must exactly match a portable manifest path.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: 'Exact slash-separated path from security_mining_glob or security_mining_search.',
      },
      offset: {
        type: 'integer',
        description: 'One-based first line. Defaults to 1.',
      },
      limit: {
        type: 'integer',
        description: `Number of lines, from 1 to ${config.readLimit}. Defaults to ${config.readDefaultLimit}.`,
      },
    },
    output,
    execute: async (args, exec) => {
      const request = resolveReadRequest(args, config)
      const { snapshot, reader } = await boundSnapshotAccess(ctx, exec)
      const file = requireManifestFile(snapshot, request.path)
      if (file.bytes > config.readMaxBytes) {
        throw new ToolArgsError([
          `path '${request.path}' has ${file.bytes} bytes; security_mining_read accepts at most ${config.readMaxBytes}`,
        ])
      }
      exec.signal.throwIfAborted()
      const text = requireUtf8Text(await reader.read(request.path), request.path)
      const lines = splitLines(text)
      const selected = lines.slice(request.offset - 1, request.offset - 1 + request.limit)
      const rendered = selected.map((line, index) => ({
        line: request.offset + index,
        text: line.slice(0, config.readMaxLineLength),
        truncated: line.length > config.readMaxLineLength,
      }))
      let nextOffset: number | null = null
      if (request.offset - 1 + selected.length < lines.length) nextOffset = request.offset + selected.length
      return json({
        snapshotId: snapshot.id,
        path: request.path,
        offset: request.offset,
        totalLines: lines.length,
        lines: rendered,
        nextOffset,
        complete: nextOffset === null && rendered.every(line => !line.truncated),
      })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'security_mining_glob',
    description: 'List portable file paths from the immutable source snapshot manifest that match one glob pattern. The result reports its total match count and whether the returned list is truncated.',
    parameters: {
      pattern: {
        type: 'string',
        required: true,
        description: `Slash-separated manifest glob, up to ${config.patternMaxChars} characters; absolute paths, backslashes, and '..' segments are rejected.`,
      },
    },
    output,
    execute: (args, exec) => {
      const matches = compilePattern(args.pattern, config)
      const { snapshot } = boundSnapshot(ctx, exec)
      const paths = snapshot.files.map(file => file.path).filter(path => matches(path)).sort()
      return Promise.resolve(json({
        snapshotId: snapshot.id,
        pattern: args.pattern,
        totalMatches: paths.length,
        paths: paths.slice(0, config.globMaxResults),
        truncated: paths.length > config.globMaxResults,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'security_mining_search',
    description: 'Search for literal text only inside UTF-8 files in the immutable source snapshot manifest. Returns matching lines plus explicit file, byte, result, and diagnostic omissions so an incomplete search cannot look complete.',
    parameters: {
      query: {
        type: 'string',
        required: true,
        description: `Non-empty literal text, up to ${config.patternMaxChars} characters. Regular expressions are not accepted.`,
      },
      include: {
        type: 'string',
        description: `Optional slash-separated manifest glob, up to ${config.patternMaxChars} characters. Omit to search every manifest file.`,
      },
      caseSensitive: {
        type: 'boolean',
        description: 'Whether letter case must match. Defaults to true.',
      },
    },
    output,
    execute: async (args, exec) => {
      const request = resolveSearchRequest(args, config)
      const include = request.include === undefined ? undefined : compilePattern(request.include, config)
      const { snapshot, reader } = await boundSnapshotAccess(ctx, exec)
      const candidates = snapshot.files.filter(file => include === undefined || include(file.path))
        .sort((left, right) => left.path.localeCompare(right.path))
      const selected = candidates.slice(0, config.searchMaxFiles)
      const matches: Array<{ path: string; line: number; text: string; truncated: boolean }> = []
      const skipped: SkippedSearchFile[] = []
      let skippedCount = 0
      let resultLimitReached = false
      let visitedFileCount = 0
      let searchedFileCount = 0
      const needle = request.caseSensitive ? request.query : request.query.toLowerCase()

      searchFiles: for (const file of selected) {
        exec.signal.throwIfAborted()
        visitedFileCount += 1
        if (file.bytes > config.searchMaxBytes) {
          skippedCount += 1
          pushSkipped(skipped, { path: file.path, reason: 'file-too-large' }, config)
          continue
        }
        const text = decodeUtf8Text(await reader.read(file.path))
        if (text === undefined) {
          skippedCount += 1
          pushSkipped(skipped, { path: file.path, reason: 'not-utf8-text' }, config)
          continue
        }
        searchedFileCount += 1
        for (const [index, line] of splitLines(text).entries()) {
          const haystack = request.caseSensitive ? line : line.toLowerCase()
          if (!haystack.includes(needle)) continue
          matches.push({
            path: file.path,
            line: index + 1,
            text: line.slice(0, config.readMaxLineLength),
            truncated: line.length > config.readMaxLineLength,
          })
          if (matches.length >= config.searchMaxResults) {
            resultLimitReached = true
            break searchFiles
          }
        }
      }

      const unscannedFileCount = candidates.length - visitedFileCount
      return json({
        snapshotId: snapshot.id,
        query: request.query,
        include: request.include ?? null,
        caseSensitive: request.caseSensitive,
        candidateFileCount: candidates.length,
        visitedFileCount,
        searchedFileCount,
        unscannedFileCount,
        skippedFileCount: skippedCount,
        skippedFiles: skipped,
        skippedDiagnosticsTruncated: skipped.length < skippedCount,
        matches,
        resultLimitReached,
        complete: !resultLimitReached && unscannedFileCount === 0 && skippedCount === 0
          && matches.every(match => !match.truncated),
      })
    },
  }))
}

function boundSnapshot(ctx: Context, exec: ToolRunContext): BoundSnapshot {
  if (exec.agent === undefined) {
    throw new ToolContextUnavailableError('Mining snapshot tools require a calling Agent Session')
  }
  const view = ctx.securityMiningController.viewForSession(exec.agent.id)
  const snapshotId = view.project.snapshotId
  if (snapshotId === undefined) {
    throw new MiningError('MINING_NOT_READY', 'Acquire the project source before reading its immutable snapshot.')
  }
  const snapshot = ctx.securityMining.snapshot(snapshotId)
  if (snapshot === undefined) {
    throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${snapshotId}' does not exist.`)
  }
  return { snapshot }
}

async function boundSnapshotAccess(ctx: Context, exec: ToolRunContext): Promise<BoundSnapshotAccess> {
  const { snapshot } = boundSnapshot(ctx, exec)
  const snapshotId = snapshot.id
  const reader = await ctx.securityMining.snapshotReader(snapshotId)
  if (reader === undefined) {
    throw new MiningError('MINING_SNAPSHOT_NOT_FOUND', `Mining snapshot '${snapshotId}' does not exist.`)
  }
  return { snapshot, reader }
}

function resolveReadRequest(
  args: { readonly path: string; readonly offset?: number; readonly limit?: number },
  config: Config,
): ReadRequest {
  const path = requirePortablePath(args.path, 'path', config)
  const offset = args.offset === undefined ? 1 : positiveInteger(args.offset, 'offset')
  const limit = args.limit === undefined ? config.readDefaultLimit : positiveInteger(args.limit, 'limit')
  if (limit > config.readLimit) {
    throw new ToolArgsError([`limit must be at most ${config.readLimit}`])
  }
  return { path, offset, limit }
}

function resolveSearchRequest(
  args: { readonly query: string; readonly include?: string; readonly caseSensitive?: boolean },
  config: Config,
): SearchRequest {
  if (args.query.length === 0 || args.query.length > config.patternMaxChars) {
    throw new ToolArgsError([`query must contain from 1 to ${config.patternMaxChars} characters`])
  }
  const resolved: SearchRequest = {
    query: args.query,
    caseSensitive: args.caseSensitive ?? true,
  }
  if (args.include === undefined) return resolved
  return { ...resolved, include: requirePortablePattern(args.include, 'include', config) }
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) throw new ToolArgsError([`${name} must be a positive integer`])
  return value
}

function requireManifestFile(snapshot: MiningSnapshot, path: string): MiningSnapshotFile {
  const file = snapshot.files.find(candidate => candidate.path === path)
  if (file === undefined) throw new ToolArgsError([`path '${path}' is not in snapshot '${snapshot.id}'`])
  return file
}

function requirePortablePath(value: string, name: string, config: Config): string {
  if (value.length === 0 || value.length > config.patternMaxChars) {
    throw new ToolArgsError([`${name} must contain from 1 to ${config.patternMaxChars} characters`])
  }
  if (value.startsWith('/') || /^[A-Za-z]:/u.test(value) || value.includes('\\')) {
    throw new ToolArgsError([`${name} must be a portable snapshot path, not an absolute or platform path`])
  }
  const segments = value.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new ToolArgsError([`${name} must not contain empty, '.' or '..' segments`])
  }
  return value
}

function requirePortablePattern(value: string, name: string, config: Config): string {
  if (value.length === 0 || value.length > config.patternMaxChars) {
    throw new ToolArgsError([`${name} must contain from 1 to ${config.patternMaxChars} characters`])
  }
  if (value.startsWith('/') || /^[A-Za-z]:/u.test(value) || value.includes('\\')) {
    throw new ToolArgsError([`${name} must be a portable manifest glob, not an absolute or platform path`])
  }
  if (value.split('/').some(segment => segment === '..')) {
    throw new ToolArgsError([`${name} must not contain '..' segments`])
  }
  return value
}

function compilePattern(pattern: string, config: Config): (path: string) => boolean {
  const portable = requirePortablePattern(pattern, 'pattern', config)
  try {
    return picomatch(portable, { dot: true })
  } catch (cause) {
    throw new ToolArgsError([`pattern is not a valid manifest glob: ${String(cause)}`])
  }
}

function requireUtf8Text(data: Uint8Array, path: string): string {
  const text = decodeUtf8Text(data)
  if (text === undefined) throw new ToolArgsError([`path '${path}' is not UTF-8 text`])
  return text
}

function decodeUtf8Text(data: Uint8Array): string | undefined {
  if (data.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch (_invalidUtf8) {
    return undefined
  }
}

function splitLines(text: string): string[] {
  if (text.length === 0) return []
  const lines = text.split(/\r\n|\n|\r/u)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function pushSkipped(skipped: SkippedSearchFile[], entry: SkippedSearchFile, config: Config): void {
  if (skipped.length < config.searchMaxDiagnostics) skipped.push(entry)
}
