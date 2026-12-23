/** Model tools remain scoped to the caller's dedicated Mining Session and immutable snapshot. */

import { describe, expect, it, vi } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { apply, type Config } from '../src/index.ts'

const signal = new AbortController().signal
const encoder = new TextEncoder()

const baseConfig: Config = {
  maxResultBytes: 262_144,
  snapshotMaxCoverageGaps: 1,
  readDefaultLimit: 2,
  readLimit: 4,
  readMaxLineLength: 8,
  readMaxBytes: 1_024,
  globMaxResults: 2,
  patternMaxChars: 64,
  searchMaxResults: 2,
  searchMaxFiles: 10,
  searchMaxBytes: 40,
  searchMaxDiagnostics: 1,
}

function setup(options: { readonly maxResultBytes?: number; readonly acquired?: boolean } = {}) {
  const definitions = new Map<string, ToolDefinition>()
  const snapshotId = 'sha256-fixture'
  const files = [
    { path: 'binary.bin', bytes: 3, sha256: '1'.repeat(64), executable: false },
    { path: 'large.txt', bytes: 51, sha256: '2'.repeat(64), executable: false },
    { path: 'src/main.c', bytes: 36, sha256: '3'.repeat(64), executable: false },
    { path: 'src/other.c', bytes: 16, sha256: '4'.repeat(64), executable: false },
  ]
  const content = new Map([
    ['binary.bin', new Uint8Array([0, 1, 2])],
    ['large.txt', encoder.encode('content omitted by the configured search byte limit')],
    ['src/main.c', encoder.encode('first line\nneedle in main\nlast line\n')],
    ['src/other.c', encoder.encode('needle in other\n')],
    ['workspace-only.c', encoder.encode('needle outside the snapshot\n')],
  ])
  const snapshot = {
    id: snapshotId,
    source: { kind: 'local-directory' as const, path: '/home/user/project' },
    directory: '/home/user/.dsh/snapshots/sha256-fixture',
    files,
    coverageGaps: [
      { kind: 'symbolic-link' as const, path: 'linked.c', detail: 'symbolic link omitted' },
      { kind: 'special-file' as const, path: 'pipe', detail: 'special file omitted' },
    ],
    totalBytes: 106,
    git: { commit: 'a'.repeat(40), dirty: false },
    createdAt: 1,
  }
  const controller = {
    viewForSession: vi.fn(() => {
      if (options.acquired === false) return { project: { id: 'project-1' } }
      return { project: { id: 'project-1', snapshotId } }
    }),
    run: vi.fn(() => Promise.resolve({ project: { id: 'project-1' } })),
  }
  const securityMining = {
    snapshot: vi.fn((id: string) => id === snapshotId ? snapshot : undefined),
    snapshotReader: vi.fn(async (id: string) => {
      if (id !== snapshotId) return undefined
      return {
        id: snapshotId,
        files,
        read: async (path: string) => {
          const data = content.get(path)
          if (data === undefined) throw new Error(`unexpected fixture read: ${path}`)
          return data
        },
      }
    }),
  }
  let maxResultBytes = baseConfig.maxResultBytes
  if (options.maxResultBytes !== undefined) maxResultBytes = options.maxResultBytes
  const config: Config = {
    maxResultBytes,
    snapshotMaxCoverageGaps: baseConfig.snapshotMaxCoverageGaps,
    readDefaultLimit: baseConfig.readDefaultLimit,
    readLimit: baseConfig.readLimit,
    readMaxLineLength: baseConfig.readMaxLineLength,
    readMaxBytes: baseConfig.readMaxBytes,
    globMaxResults: baseConfig.globMaxResults,
    patternMaxChars: baseConfig.patternMaxChars,
    searchMaxResults: baseConfig.searchMaxResults,
    searchMaxFiles: baseConfig.searchMaxFiles,
    searchMaxBytes: baseConfig.searchMaxBytes,
    searchMaxDiagnostics: baseConfig.searchMaxDiagnostics,
  }
  apply({
    securityMining,
    securityMiningController: controller,
    tools: {
      register(definition: ToolDefinition) {
        definitions.set(definition.name, definition)
        return () => { definitions.delete(definition.name) }
      },
    },
  } as never, config)
  return { content, controller, definitions, securityMining, snapshot }
}

function execution(sessionId: string, callId: string) {
  return {
    agent: { id: sessionId },
    callId,
    signal,
  } as never
}

describe('security mining model tools', () => {
  it('reads and changes only the project bound to the calling Session', async () => {
    const { controller, definitions } = setup()
    expect([...definitions.keys()]).toEqual([
      'security_mining_scope',
      'security_mining_run',
      'security_mining_snapshot',
      'security_mining_read',
      'security_mining_glob',
      'security_mining_search',
    ])
    const sessionId = 'mining-session'
    const callId = 'tool-call'

    await expect(definitions.get('security_mining_scope')!.execute({}, execution(sessionId, callId)))
      .resolves.toEqual({ project: { id: 'project-1', snapshotId: 'sha256-fixture' } })
    expect(controller.viewForSession).toHaveBeenCalledWith(sessionId)

    await definitions.get('security_mining_run')!.execute(
      { action: { kind: 'acquire' } },
      execution(sessionId, callId),
    )
    expect(controller.run).toHaveBeenCalledWith({
      sessionId,
      operationId: JSON.stringify(['security-mining-tool', sessionId, callId]),
      action: { kind: 'acquire' },
    }, signal)
  })

  it('does not expose project selection, Workspace storage, or human signoff', async () => {
    const { definitions } = setup()
    const definition = definitions.get('security_mining_run')!
    expect(JSON.stringify(definition.parameters)).not.toContain('projectId')
    expect(JSON.stringify(definition.parameters)).not.toContain('signoff')
    await expect(definition.execute(
      { action: { kind: 'signoff' } },
      execution('mining-session', 'tool-call'),
    )).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })

    const summary = await definitions.get('security_mining_snapshot')!.execute(
      {},
      execution('mining-session', 'snapshot-summary'),
    )
    expect(summary).toMatchObject({
      id: 'sha256-fixture',
      source: { path: '/home/user/project' },
      fileCount: 4,
      coverageGapCount: 2,
      coverageGapsTruncated: true,
    })
    expect(JSON.stringify(summary)).not.toContain('snapshots/sha256-fixture')
    expect(JSON.stringify(summary)).not.toContain('workspace')
  })

  it('reads exact manifest paths with bounded line windows', async () => {
    const { definitions, securityMining } = setup()
    const read = definitions.get('security_mining_read')!

    await expect(read.execute(
      { path: 'src/main.c', offset: 2, limit: 2 },
      execution('mining-session', 'read-source'),
    )).resolves.toEqual({
      snapshotId: 'sha256-fixture',
      path: 'src/main.c',
      offset: 2,
      totalLines: 3,
      lines: [
        { line: 2, text: 'needle i', truncated: true },
        { line: 3, text: 'last lin', truncated: true },
      ],
      nextOffset: null,
      complete: false,
    })
    expect(securityMining.snapshotReader).toHaveBeenCalledWith('sha256-fixture')
    await expect(read.execute(
      { path: 'workspace-only.c' },
      execution('mining-session', 'read-workspace'),
    )).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    await expect(read.execute(
      { path: '../src/main.c' },
      execution('mining-session', 'read-parent'),
    )).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
  })

  it('globs and searches only paths declared by the snapshot manifest', async () => {
    const { content, definitions } = setup()
    const glob = definitions.get('security_mining_glob')!
    const search = definitions.get('security_mining_search')!

    await expect(glob.execute(
      { pattern: 'src/*.c' },
      execution('mining-session', 'glob-source'),
    )).resolves.toEqual({
      snapshotId: 'sha256-fixture',
      pattern: 'src/*.c',
      totalMatches: 2,
      paths: ['src/main.c', 'src/other.c'],
      truncated: false,
    })
    await expect(glob.execute(
      { pattern: 'C:\\workspace\\**' },
      execution('mining-session', 'glob-workspace'),
    )).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })

    const result = await search.execute(
      { query: 'needle', include: 'src/*.c' },
      execution('mining-session', 'search-source'),
    )
    expect(result).toMatchObject({
      snapshotId: 'sha256-fixture',
      candidateFileCount: 2,
      matches: [
        { path: 'src/main.c', line: 2 },
        { path: 'src/other.c', line: 1 },
      ],
      resultLimitReached: true,
      complete: false,
    })
    expect(JSON.stringify(result)).not.toContain('workspace-only.c')
    expect(content.has('workspace-only.c')).toBe(true)
  })

  it('reports every reason a search is incomplete', async () => {
    const { definitions } = setup()
    const result = await definitions.get('security_mining_search')!.execute(
      { query: 'absent' },
      execution('mining-session', 'search-omissions'),
    )
    expect(result).toMatchObject({
      candidateFileCount: 4,
      visitedFileCount: 4,
      searchedFileCount: 2,
      unscannedFileCount: 0,
      skippedFileCount: 2,
      skippedFiles: [{ path: 'binary.bin', reason: 'not-utf8-text' }],
      skippedDiagnosticsTruncated: true,
      matches: [],
      resultLimitReached: false,
      complete: false,
    })
  })

  it('requires acquisition before exposing snapshot content', async () => {
    const { definitions, securityMining } = setup({ acquired: false })
    await expect(definitions.get('security_mining_glob')!.execute(
      { pattern: '**/*.c' },
      execution('mining-session', 'glob-before-acquire'),
    )).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_NOT_READY' })
    expect(securityMining.snapshot).not.toHaveBeenCalled()
  })

  it('rejects results beyond the configured byte limit', async () => {
    const { definitions } = setup({ maxResultBytes: 1 })
    await expect(definitions.get('security_mining_scope')!.execute(
      {},
      execution('mining-session', 'tool-call'),
    )).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
  })
})
