import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import SecurityMining, {
  CLANG_STATIC_ANALYZER_ID,
  GCC_FANALYZER_ID,
  MINING_CHECKS,
  type MiningAnalyzerAdapter,
  type MiningAnalyzerId,
  type MiningDynamicValidatorAdapter,
  type MiningDynamicValidatorId,
  type MiningFinding,
  type MiningHumanReviewerId,
  type MiningMachineReviewId,
  type MiningMachineRunId,
  type MiningOperationId,
  type MiningProjectId,
  type MiningReportId,
  type MiningReviewWorkerAdapter,
  type MiningReviewWorkerId,
  type MiningSnapshotId,
} from '../src/index.ts'
import { analyzerArtifactSourceLocation } from '../src/analyzer-normalization.ts'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const operationId = (value: string): MiningOperationId => brandString<MiningOperationId>(value)
const snapshotId = (value: string): MiningSnapshotId => brandString<MiningSnapshotId>(value)
const reportId = (value: string): MiningReportId => brandString<MiningReportId>(value)
const machineReviewId = (value: string): MiningMachineReviewId => brandString<MiningMachineReviewId>(value)
const reviewerId = (value: string): MiningHumanReviewerId => brandString<MiningHumanReviewerId>(value)
const machineRunId = (value: string): MiningMachineRunId => brandString<MiningMachineRunId>(value)
const dynamicValidatorId = (value: string): MiningDynamicValidatorId => brandString<MiningDynamicValidatorId>(value)
const reviewWorkerId = (value: string): MiningReviewWorkerId => brandString<MiningReviewWorkerId>(value)

/** Mount the real service over an in-memory storage backend. */
async function harness(
  pool = new MemoryMediaPool(),
  options: {
    snapshotRoot?: string
    maxFiles?: number
    maxTotalBytes?: number
    maxFileBytes?: number
    cppcheckArguments?: string[]
    cppcheckReportedSourceRoot?: string
    gccArguments?: string[]
    gccMaxTranslationUnits?: number
    clangArguments?: string[]
    clangMaxTranslationUnits?: number
    clangReportedSourceRoot?: string
    validationInputBytes?: number
    reviewConcurrency?: number
  } = {},
): Promise<{ ctx: Context; pool: MemoryMediaPool; snapshotRoot: string }> {
  const ctx = new Context()
  contexts.push(ctx)
  const snapshotRoot = options.snapshotRoot ?? await mkdtemp(join(tmpdir(), 'dsh-security-mining-snapshots-'))
  if (options.snapshotRoot === undefined) roots.push(snapshotRoot)
  await ctx.plugin(Storage)
  await ctx.plugin(LocalSubprocess)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const fiber = ctx.plugin(SecurityMining, {
    snapshotRoot,
    allowedGitHosts: ['github.com'],
    maxFiles: options.maxFiles ?? 100,
    maxTotalBytes: options.maxTotalBytes ?? 1_000_000,
    maxFileBytes: options.maxFileBytes ?? 100_000,
    gitCommand: 'git',
    gitTimeoutMs: 10_000,
    pythonCommand: 'python',
    analyzerTimeoutMs: 10_000,
    cppcheckCommand: 'python',
    cppcheckLauncherArguments: [fileURLToPath(new URL('./fixtures/fake-cppcheck.py', import.meta.url))],
    cppcheckArguments: options.cppcheckArguments ?? [],
    cppcheckTimeoutMs: 10_000,
    cppcheckReportedSourceRoot: options.cppcheckReportedSourceRoot ?? '/workspace',
    gccCommand: 'python',
    gccLauncherArguments: [fileURLToPath(new URL('./fixtures/fake-gcc.py', import.meta.url))],
    gccArguments: options.gccArguments ?? [],
    gccTimeoutMs: 10_000,
    gccMaxTranslationUnits: options.gccMaxTranslationUnits ?? 100,
    clangCommand: 'python',
    clangLauncherArguments: [fileURLToPath(new URL('./fixtures/fake-clang.py', import.meta.url))],
    clangArguments: options.clangArguments ?? [],
    clangTimeoutMs: 10_000,
    clangMaxTranslationUnits: options.clangMaxTranslationUnits ?? 100,
    clangReportedSourceRoot: options.clangReportedSourceRoot ?? '/workspace',
    processOutputBytes: 100_000,
    processGraceMs: 1_000,
    validationInputBytes: options.validationInputBytes ?? 100_000,
    reviewConcurrency: options.reviewConcurrency ?? 4,
  })
  await fiber.await()
  return { ctx, pool, snapshotRoot }
}

/** Create a project and advance it to the phase that accepts evidence-complete findings. */
async function validatingProject(ctx: Context, suffix: string) {
  const captured = await capturedSource(ctx, suffix)
  let project = await ctx.securityMining.createProject({
    operationId: operationId(`create-${suffix}`),
    title: `Validation ${suffix}`,
    source: captured.source,
  })
  for (const transition of [
    { kind: 'start-acquisition' } as const,
    { kind: 'source-ready', snapshotId: captured.snapshot.id } as const,
    { kind: 'review-complete' } as const,
  ]) {
    project = await ctx.securityMining.transitionProject({
      operationId: operationId(`${transition.kind}-${suffix}`),
      projectId: project.id,
      expectedRevision: project.revision,
      transition,
    })
  }
  return project
}

/** Capture a small local source tree for lifecycle tests that require a durable snapshot binding. */
async function capturedSource(ctx: Context, suffix: string) {
  const directory = await mkdtemp(join(tmpdir(), `dsh-security-mining-project-${suffix}-`))
  roots.push(directory)
  await writeFile(join(directory, 'audit.c'), 'int audit_fixture(void) { return 0; }\n')
  const source = { kind: 'local-directory', path: directory } as const
  const snapshot = await ctx.securityMining.captureSnapshot({ source })
  return { source, snapshot }
}

/** Run one Git command when preparing a local-source fixture. */
async function git(ctx: Context, cwd: string, args: readonly string[]): Promise<string> {
  const executable = await ctx.subprocess.resolveExecutable('git')
  const env = Object.fromEntries(
    Object.keys(process.env).filter(name => name.toUpperCase().startsWith('GIT_')).map(name => [name, undefined]),
  )
  const handle = ctx.subprocess.spawn({
    argv: [executable, ...args],
    cwd,
    stdio: { stdin: 'ignore', stdout: { maxBytes: 100_000 }, stderr: { maxBytes: 100_000 } },
    graceMs: 1_000,
    env,
  })
  const outcome = await handle.done
  await handle.waitForExit()
  if (outcome.exitCode !== 0) throw new Error(handle.collected.stderr?.readFrom(0).text ?? 'git fixture failed')
  return handle.collected.stdout?.readFrom(0).text.trim() ?? ''
}

describe('SecurityMining project journal', () => {
  it('creates the fixed major-only scope and replays an identical operation', async () => {
    const { ctx } = await harness()
    const request = {
      operationId: operationId('create-local'),
      title: 'Parser review',
      source: { kind: 'local-directory', path: 'C:\\src\\parser' } as const,
    }

    const first = await ctx.securityMining.createProject(request)
    const retried = await ctx.securityMining.createProject(request)

    expect(retried).toEqual(first)
    expect(first).toMatchObject({ revision: 1, mode: 'full', state: { kind: 'draft' } })
    expect(first.checks).toEqual(MINING_CHECKS)
    expect(ctx.securityMining.projects()).toEqual([first])
  })

  it('rejects an operation id reused with different input', async () => {
    const { ctx } = await harness()
    const operation = operationId('create-conflict')
    await ctx.securityMining.createProject({
      operationId: operation,
      title: 'First',
      source: { kind: 'git', url: 'https://example.test/repo.git', revision: 'abc123' },
    })

    await expect(ctx.securityMining.createProject({
      operationId: operation,
      title: 'Second',
      source: { kind: 'git', url: 'https://example.test/repo.git', revision: 'abc123' },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_OPERATION_REUSED' })
  })

  it('guards revisions, transitions, and concurrent writers', async () => {
    const { ctx } = await harness()
    const captured = await capturedSource(ctx, 'state')
    const created = await ctx.securityMining.createProject({
      operationId: operationId('create-state'),
      title: 'State machine',
      source: captured.source,
    })
    const acquiring = await ctx.securityMining.transitionProject({
      operationId: operationId('start'),
      projectId: created.id,
      expectedRevision: created.revision,
      transition: { kind: 'start-acquisition' },
    })
    const attempts = await Promise.allSettled([
      ctx.securityMining.transitionProject({
        operationId: operationId('source-ready'),
        projectId: created.id,
        expectedRevision: acquiring.revision,
        transition: { kind: 'source-ready', snapshotId: captured.snapshot.id },
      }),
      ctx.securityMining.transitionProject({
        operationId: operationId('cancel-race'),
        projectId: created.id,
        expectedRevision: acquiring.revision,
        transition: { kind: 'cancel' },
      }),
    ])

    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = attempts.find(result => result.status === 'rejected')
    expect(rejected).toMatchObject({ reason: { name: 'MiningError', code: 'MINING_STALE_REVISION' } })
    const current = ctx.securityMining.project(created.id)
    expect(current?.revision).toBe(3)

    await expect(ctx.securityMining.transitionProject({
      operationId: operationId('skip-review'),
      projectId: created.id,
      expectedRevision: current!.revision,
      transition: { kind: 'signoff-complete', reviewerId: reviewerId('reviewer-skip') },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_INVALID_TRANSITION' })
  })

  it('binds source-ready only to an existing snapshot of the selected source', async () => {
    const { ctx } = await harness()
    const selected = await capturedSource(ctx, 'selected-source')
    const other = await capturedSource(ctx, 'other-source')
    const created = await ctx.securityMining.createProject({
      operationId: operationId('create-snapshot-binding'),
      title: 'Snapshot binding',
      source: selected.source,
    })
    const acquiring = await ctx.securityMining.transitionProject({
      operationId: operationId('start-snapshot-binding'),
      projectId: created.id,
      expectedRevision: created.revision,
      transition: { kind: 'start-acquisition' },
    })

    await expect(ctx.securityMining.transitionProject({
      operationId: operationId('missing-snapshot-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      transition: { kind: 'source-ready', snapshotId: snapshotId('missing-binding') },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_NOT_FOUND' })
    await expect(ctx.securityMining.transitionProject({
      operationId: operationId('wrong-source-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      transition: { kind: 'source-ready', snapshotId: other.snapshot.id },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SOURCE_INVALID' })

    await expect(ctx.securityMining.transitionProject({
      operationId: operationId('valid-snapshot-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      transition: { kind: 'source-ready', snapshotId: selected.snapshot.id },
    })).resolves.toMatchObject({ snapshotId: selected.snapshot.id, state: { kind: 'reviewing' } })
  })

  it('returns the original mutation result when an operation is retried after later changes', async () => {
    const { ctx } = await harness()
    const captured = await capturedSource(ctx, 'replay')
    const created = await ctx.securityMining.createProject({
      operationId: operationId('create-replay'),
      title: 'Replay',
      source: captured.source,
    })
    const startRequest = {
      operationId: operationId('start-replay'),
      projectId: created.id,
      expectedRevision: created.revision,
      transition: { kind: 'start-acquisition' } as const,
    }
    const started = await ctx.securityMining.transitionProject(startRequest)
    await ctx.securityMining.transitionProject({
      operationId: operationId('ready-replay'),
      projectId: created.id,
      expectedRevision: started.revision,
      transition: { kind: 'source-ready', snapshotId: captured.snapshot.id },
    })

    expect(await ctx.securityMining.transitionProject(startRequest)).toEqual(started)
    expect(ctx.securityMining.project(created.id)?.revision).toBe(3)
  })

  it('marks active work interrupted on restart and resumes only through an explicit operation', async () => {
    const first = await harness()
    const created = await first.ctx.securityMining.createProject({
      operationId: operationId('create-restart'),
      title: 'Restart',
      source: { kind: 'git', url: 'https://example.test/repo.git', revision: 'deadbeef' },
    })
    const active = await first.ctx.securityMining.transitionProject({
      operationId: operationId('start-restart'),
      projectId: created.id,
      expectedRevision: created.revision,
      transition: { kind: 'start-acquisition' },
    })
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)

    const second = await harness(first.pool)
    const interrupted = second.ctx.securityMining.project(created.id)
    expect(interrupted).toMatchObject({
      revision: active.revision + 1,
      state: { kind: 'interrupted', previous: { kind: 'acquiring' } },
    })
    const resumed = await second.ctx.securityMining.transitionProject({
      operationId: operationId('resume-restart'),
      projectId: created.id,
      expectedRevision: interrupted!.revision,
      transition: { kind: 'resume' },
    })
    expect(resumed.state).toMatchObject({ kind: 'acquiring' })
  })

  it('requires machine lifecycle completion before a report can be signed off', async () => {
    const { ctx } = await harness()
    const captured = await capturedSource(ctx, 'complete')
    let project = await ctx.securityMining.createProject({
      operationId: operationId('create-complete'),
      title: 'Complete path',
      source: captured.source,
    })
    const transitions = [
      { operationId: operationId('complete-1'), transition: { kind: 'start-acquisition' } as const },
      { operationId: operationId('complete-2'), transition: { kind: 'source-ready', snapshotId: captured.snapshot.id } as const },
      { operationId: operationId('complete-3'), transition: { kind: 'review-complete' } as const },
      { operationId: operationId('complete-4'), transition: { kind: 'validation-complete', reportId: reportId('report-complete') } as const },
      {
        operationId: operationId('complete-5'),
        transition: { kind: 'machine-review-complete', reviewId: machineReviewId('machine-review-complete') } as const,
      },
      {
        operationId: operationId('complete-6'),
        transition: { kind: 'signoff-complete', reviewerId: reviewerId('reviewer-alice') } as const,
      },
    ]
    for (const entry of transitions) {
      project = await ctx.securityMining.transitionProject({
        ...entry,
        projectId: project.id,
        expectedRevision: project.revision,
      })
    }
    expect(project.state).toMatchObject({
      kind: 'completed',
      reportId: 'report-complete',
      machineReviewId: 'machine-review-complete',
      signedBy: 'reviewer-alice',
    })
    expect(project.snapshotId).toBe(captured.snapshot.id)
  })

  it('admits only evidence-complete candidates and keeps them out of the report before both reviews', async () => {
    const { ctx, pool } = await harness()
    const project = await validatingProject(ctx, 'dynamic')
    const producer = machineRunId('validation-run')

    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('finding-incomplete'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Unquoted command argument',
      summary: 'A request field reaches a shell command.',
      locations: [{ path: 'server.py', line: 40 }],
      evidence: {
        kind: 'dynamic-confirmation',
        producerRunId: producer,
        environment: 'isolated fixture',
        reproduction: [],
        observedImpact: 'created marker file',
        artifactRefs: ['artifact://trace'],
      },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_EVIDENCE_INCOMPLETE' })

    const finding = await ctx.securityMining.proposeFinding({
      operationId: operationId('finding-dynamic'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Unquoted command argument',
      summary: 'A request field reaches a shell command and executes an injected separator.',
      locations: [{ path: 'server.py', line: 40, symbol: 'run_job' }],
      evidence: {
        kind: 'dynamic-confirmation',
        producerRunId: producer,
        environment: 'isolated Linux fixture',
        reproduction: ['send the crafted job name', 'observe the marker file'],
        observedImpact: 'the injected command created the marker file',
        artifactRefs: ['artifact://request', 'artifact://process-trace'],
      },
    })
    expect(ctx.securityMining.report(project.id)).toMatchObject({ findings: [], omittedFindings: 1 })

    await expect(ctx.securityMining.reviewFinding({
      operationId: operationId('self-review'),
      findingId: finding.id,
      reviewerRunId: producer,
      decision: 'accept',
      rationale: 'same run',
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_REVIEW_NOT_INDEPENDENT' })

    const reviewed = await ctx.securityMining.reviewFinding({
      operationId: operationId('independent-review'),
      findingId: finding.id,
      reviewerRunId: machineRunId('review-run'),
      decision: 'accept',
      rationale: 'reproduction artifacts match the source path',
    })
    expect(reviewed.disposition.kind).toBe('awaiting-human-signoff')
    expect(ctx.securityMining.report(project.id).findings).toEqual([])

    const confirmed = await ctx.securityMining.signoffFinding({
      operationId: operationId('human-signoff'),
      findingId: finding.id,
      reviewerId: reviewerId('reviewer-bob'),
      decision: 'accept',
      rationale: 'impact and reproduction are suitable for the main report',
    })
    expect(confirmed.disposition.kind).toBe('confirmed')
    const report = ctx.securityMining.report(project.id)
    expect(report).toMatchObject({
      snapshot: { id: project.snapshotId },
      findings: [{ id: finding.id, kind: 'command-injection' }],
      omittedFindings: 0,
    })
    const markdown = ctx.securityMining.renderReport(project.id)
    for (const fragment of [
      '# Security review: Validation dynamic',
      `- Snapshot: ${project.snapshotId}`,
      '## Snapshot coverage',
      '### [CRITICAL] Unquoted command argument',
      '- Evidence: dynamic confirmation',
      '- Evidence producer: validation-run',
      '- Independent machine reviewer: review-run',
      '- Human reviewer: reviewer-bob',
    ]) expect(markdown).toContain(fragment)
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    const restarted = await harness(pool)
    expect(restarted.ctx.securityMining.report(project.id)).toMatchObject({
      findings: [{ id: finding.id, disposition: { kind: 'confirmed' } }],
      omittedFindings: 0,
    })
  })

  it('accepts a complete static proof but omits a human-rejected finding', async () => {
    const { ctx } = await harness()
    const project = await validatingProject(ctx, 'static')
    const finding = await ctx.securityMining.proposeFinding({
      operationId: operationId('finding-static'),
      projectId: project.id,
      kind: 'out-of-bounds',
      severity: 'high',
      title: 'Unchecked frame length indexes a fixed buffer',
      summary: 'A remote frame length reaches a fixed-size buffer read without a dominating upper-bound check.',
      locations: [{ path: 'src/frame.c', line: 88, symbol: 'parse_frame' }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('static-run'),
        entryPoint: { path: 'src/socket.c', line: 21, symbol: 'receive_frame' },
        dangerousOperation: { path: 'src/frame.c', line: 88, symbol: 'parse_frame' },
        trace: [
          { location: { path: 'src/socket.c', line: 21 }, fact: 'length is read from the remote frame' },
          { location: { path: 'src/frame.c', line: 88 }, fact: 'length indexes a 256-byte buffer' },
        ],
        requiredPreconditions: ['an unauthenticated peer can send a frame longer than 256 bytes'],
        eliminatedAlternatives: ['no upper-bound check dominates the indexed read'],
      },
    })
    await ctx.securityMining.reviewFinding({
      operationId: operationId('static-machine-review'),
      findingId: finding.id,
      reviewerRunId: machineRunId('static-review-run'),
      decision: 'accept',
      rationale: 'the trace covers reachability and the missing bound',
    })
    await ctx.securityMining.signoffFinding({
      operationId: operationId('static-human-reject'),
      findingId: finding.id,
      reviewerId: reviewerId('reviewer-carol'),
      decision: 'reject',
      rationale: 'the affected build disables the remote parser',
    })

    expect(ctx.securityMining.report(project.id)).toMatchObject({ findings: [], omittedFindings: 1 })
  })

  it('returns undefined for an unknown project without manufacturing state', async () => {
    const { ctx } = await harness()
    expect(ctx.securityMining.project(brandString<MiningProjectId>('missing'))).toBeUndefined()
  })

  it('captures a non-Git local directory immutably and persists its coverage manifest', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-source-'))
    roots.push(source)
    await mkdir(join(source, '.git'))
    await writeFile(join(source, 'main.c'), 'int main(void) { return 0; }\n')
    await writeFile(join(source, 'asset.bin'), 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 3\n')
    const run = await harness()

    const snapshot = await run.ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    expect(snapshot.files.map(file => file.path)).toEqual(['asset.bin', 'main.c'])
    expect(snapshot.coverageGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'non-atomic-local-copy' }),
      expect.objectContaining({ kind: 'vcs-metadata', path: '.git' }),
      expect.objectContaining({ kind: 'git-lfs-pointer', path: 'asset.bin' }),
    ]))
    await writeFile(join(source, 'main.c'), 'changed\n')
    expect(await readFile(join(snapshot.directory, 'content', 'main.c'), 'utf8')).toBe('int main(void) { return 0; }\n')

    await run.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(run.ctx), 1)
    const restarted = await harness(run.pool, { snapshotRoot: run.snapshotRoot })
    expect(restarted.ctx.securityMining.snapshot(snapshot.id)).toMatchObject({ id: snapshot.id, totalBytes: snapshot.totalBytes })
  })

  it('records resource-limit gaps instead of claiming full source coverage', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-limited-'))
    roots.push(source)
    await writeFile(join(source, 'a.c'), 'a')
    await writeFile(join(source, 'b.c'), 'bb')
    const { ctx } = await harness(new MemoryMediaPool(), { maxFiles: 1 })

    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    expect(snapshot.files).toHaveLength(1)
    expect(snapshot.coverageGaps).toContainEqual(expect.objectContaining({ kind: 'file-count-limit', path: 'b.c' }))
  })

  it('produces a complete static trace for a direct Python source-to-shell flow', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-python-'))
    roots.push(source)
    await writeFile(join(source, 'server.py'), [
      'import os',
      'name = input()',
      'command = f"echo {name}"',
      'os.system(command)',
      '',
    ].join('\n'))
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const inspection = await ctx.securityMining.inspectPythonCommandInjection({
      snapshotId: snapshot.id,
      producerRunId: machineRunId('python-static-analysis'),
    })

    expect(inspection.skippedFiles).toEqual([])
    expect(inspection.candidates).toHaveLength(1)
    expect(inspection.candidates[0]).toMatchObject({
      kind: 'command-injection',
      severity: 'critical',
      locations: [{ path: 'server.py', line: 2 }, { path: 'server.py', line: 4 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: 'python-static-analysis',
        entryPoint: { path: 'server.py', line: 2 },
        dangerousOperation: { path: 'server.py', line: 4 },
      },
    })
    expect(inspection.candidates[0]?.evidence.trace.map(step => step.fact)).toEqual([
      'external input enters the command value',
      'tainted value is assigned to name',
      'tainted input is interpolated into a command string',
      'tainted value is assigned to command',
      'tainted command reaches a shell-executing API',
    ])
  })

  it('does not report quoted input or paths whose control flow it cannot establish', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-python-safe-'))
    roots.push(source)
    await writeFile(join(source, 'quoted.py'), [
      'import shlex',
      'import subprocess',
      'name = input()',
      'command = "echo " + shlex.quote(name)',
      'subprocess.run(command, shell=True)',
      '',
    ].join('\n'))
    await writeFile(join(source, 'guarded.py'), [
      'import os',
      'name = input()',
      'if name.isalnum():',
      '    command = "echo " + name',
      'os.system(command)',
      '',
    ].join('\n'))
    await writeFile(join(source, 'argument-list.py'), [
      'import subprocess',
      'name = input()',
      'subprocess.run(["echo", name], shell=True)',
      '',
    ].join('\n'))
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const inspection = await ctx.securityMining.inspectPythonCommandInjection({
      snapshotId: snapshot.id,
      producerRunId: machineRunId('python-conservative-analysis'),
    })

    expect(inspection.candidates).toEqual([])
    expect(inspection.skippedFiles).toEqual([])
  })

  it('records Python parser gaps and rejects unknown snapshots', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-python-invalid-'))
    roots.push(source)
    await writeFile(join(source, 'invalid.py'), 'def broken(:\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    await expect(ctx.securityMining.inspectPythonCommandInjection({
      snapshotId: snapshotId('missing'),
      producerRunId: machineRunId('missing-snapshot-analysis'),
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_NOT_FOUND' })
    await expect(ctx.securityMining.inspectPythonCommandInjection({
      snapshotId: snapshot.id,
      producerRunId: machineRunId('python-parser-gap-analysis'),
    })).resolves.toMatchObject({
      candidates: [],
      skippedFiles: [{ path: 'invalid.py', reason: 'SyntaxError' }],
    })
  })

  it('rejects snapshot content that no longer matches the durable manifest', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-python-tampered-'))
    roots.push(source)
    await writeFile(join(source, 'server.py'), 'import os\nos.system(input())\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    await writeFile(join(snapshot.directory, 'content', 'server.py'), 'print("replaced")\n')

    await expect(ctx.securityMining.inspectPythonCommandInjection({
      snapshotId: snapshot.id,
      producerRunId: machineRunId('python-tampered-analysis'),
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_INTEGRITY_FAILED' })
  })

  it('keeps selected cppcheck UAF and out-of-bounds warnings as validation-only leads', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-cppcheck-'))
    roots.push(source)
    await writeFile(join(source, 'uaf.c'), 'void example(void) {}\n')
    await writeFile(join(source, 'bounds.c'), 'void example(void) {}\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const inspection = await ctx.securityMining.inspectCcppMemorySafety({ snapshotId: snapshot.id })

    expect(inspection.leads).toEqual([
      expect.objectContaining({
        kind: 'use-after-free',
        severity: 'high',
        checker: 'cppcheck',
        checkerId: 'deallocuse',
        locations: [
          { path: 'uaf.c', line: 8, column: 3 },
          { path: 'uaf.c', line: 7, column: 3 },
        ],
        validationRequired: 'dynamic-confirmation-or-complete-static-proof',
      }),
      expect.objectContaining({
        kind: 'out-of-bounds',
        checkerId: 'arrayIndexOutOfBounds',
        locations: [{ path: 'bounds.c', line: 4, column: 10 }],
      }),
      expect.objectContaining({
        kind: 'out-of-bounds',
        checkerId: 'pointerOutOfBounds',
        locations: [{ path: 'bounds.c', line: 12, column: 5 }],
      }),
    ])
    expect(inspection.coverageDiagnostics).toEqual([
      expect.objectContaining({ checkerId: 'missingInclude', location: { path: 'uaf.c', line: 1, column: 1 } }),
      expect.objectContaining({ checkerId: 'deallocuse-unmapped-location', message: 'Cppcheck reported a selected diagnostic outside the verified source manifest.' }),
      expect.objectContaining({ checkerId: 'deallocuse-missing-location', message: 'Cppcheck reported a selected diagnostic without a source location.' }),
    ])
    expect(inspection.snapshotCoverageGaps).toContainEqual(expect.objectContaining({ kind: 'non-atomic-local-copy' }))
  })

  it('registers built-in analyzers with explicit language coverage', async () => {
    const { ctx } = await harness()

    expect(ctx.securityMining.analyzers()).toEqual([
      { id: 'clang-static-analyzer', title: 'Clang Static Analyzer', languages: ['c', 'cpp'] },
      { id: 'cppcheck', title: 'Cppcheck', languages: ['c', 'cpp'] },
      { id: 'gcc-fanalyzer', title: 'GCC static analyzer', languages: ['c'] },
    ])
  })

  it('registers and disposes extension analyzers without ambiguous ownership', async () => {
    const { ctx } = await harness()
    const id = brandString<MiningAnalyzerId>('fixture-c-analyzer')
    const adapter: MiningAnalyzerAdapter = {
      id,
      title: 'Fixture C analyzer',
      languages: ['c'],
      inspect: async () => ({ analyzerVersion: 'fixture 1', leads: [], coverageDiagnostics: [] }),
    }
    const dispose = ctx.effect(() => ctx.securityMining.registerAnalyzer(adapter), 'fixture analyzer')

    expect(ctx.securityMining.analyzers()).toContainEqual({ id, title: 'Fixture C analyzer', languages: ['c'] })
    expect(() => ctx.securityMining.registerAnalyzer(adapter))
      .toThrow(expect.objectContaining({ code: 'MINING_ANALYZER_DUPLICATE' }))

    await dispose()
    expect(ctx.securityMining.analyzers()).not.toContainEqual(expect.objectContaining({ id }))
  })

  it('runs registered dynamic validation in a verified disposable copy and returns proposal-ready evidence', async () => {
    const { ctx, snapshotRoot } = await harness(new MemoryMediaPool(), { validationInputBytes: 32 })
    const project = await validatingProject(ctx, 'dynamic-validator')
    if (project.snapshotId === undefined) throw new Error('expected a bound validation snapshot')
    const id = dynamicValidatorId('fixture-dynamic-validator')
    const adapter: MiningDynamicValidatorAdapter = {
      id,
      title: 'Fixture dynamic validator',
      findingKinds: ['command-injection'],
      validate: async (context) => {
        expect(await readFile(join(context.directory, 'audit.c'), 'utf8'))
          .toBe('int audit_fixture(void) { return 0; }\n')
        const process = await context.execute({
          command: 'python',
          arguments: ['-c', 'import sys; sys.stdout.write(sys.stdin.read().upper())'],
          timeoutMs: 10_000,
          input: 'confirmed',
        })
        expect(process).toMatchObject({ exitCode: 0, signal: null, timedOut: false, stdout: 'CONFIRMED' })
        await writeFile(join(context.directory, 'validator-output.txt'), process.stdout)
        return {
          kind: 'confirmed',
          environment: 'fixture subprocess world',
          reproduction: ['run the isolated fixture'],
          observedImpact: 'the fixture process accepted the crafted input',
          artifactRefs: ['artifact://fixture/dynamic-validation'],
        }
      },
    }
    const dispose = ctx.effect(() => ctx.securityMining.registerDynamicValidator(adapter), 'fixture dynamic validator')

    expect(ctx.securityMining.dynamicValidators()).toEqual([{
      id,
      title: 'Fixture dynamic validator',
      findingKinds: ['command-injection'],
    }])
    const result = await ctx.securityMining.runDynamicValidation({
      snapshotId: project.snapshotId,
      validatorId: id,
      subject: {
        findingKind: 'command-injection',
        hypothesis: 'A crafted value reaches a shell command.',
        locations: [{ path: 'audit.c', line: 1 }],
      },
    })

    expect(result).toMatchObject({
      kind: 'confirmed',
      validatorId: id,
      snapshotId: project.snapshotId,
      evidence: {
        kind: 'dynamic-confirmation',
        environment: 'fixture subprocess world',
        reproduction: ['run the isolated fixture'],
        artifactRefs: ['artifact://fixture/dynamic-validation'],
      },
    })
    if (result.kind !== 'confirmed') throw new Error('expected confirmed dynamic validation')
    expect(result.evidence.producerRunId).toBe(result.runId)
    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('dynamic-validator-finding'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Fixture command injection',
      summary: 'The registered validator reproduced the hypothesized command flow.',
      locations: [{ path: 'audit.c', line: 1 }],
      evidence: result.evidence,
    })).resolves.toMatchObject({ disposition: { kind: 'awaiting-machine-review' } })
    expect((await readdir(snapshotRoot)).filter(name => name.startsWith('.analysis-'))).toEqual([])

    await dispose()
    expect(ctx.securityMining.dynamicValidators()).toEqual([])
    await expect(ctx.securityMining.runDynamicValidation({
      snapshotId: project.snapshotId,
      validatorId: id,
      subject: { findingKind: 'command-injection', hypothesis: 'retry', locations: [] },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_VALIDATOR_NOT_FOUND' })
  })

  it('bounds dynamic-validation standard input and removes the verified copy after refusal', async () => {
    const { ctx, snapshotRoot } = await harness(new MemoryMediaPool(), { validationInputBytes: 4 })
    const captured = await capturedSource(ctx, 'dynamic-input-limit')
    const id = dynamicValidatorId('input-limit-validator')
    const dispose = ctx.effect(() => ctx.securityMining.registerDynamicValidator({
      id,
      title: 'Input limit validator',
      findingKinds: ['remote-denial-of-service'],
      validate: async (context) => {
        await context.execute({ command: 'python', arguments: ['-c', 'pass'], timeoutMs: 10_000, input: '12345' })
        return {
          kind: 'not-confirmed',
          environment: 'fixture subprocess world',
          reproduction: [],
          reason: 'not reached',
          artifactRefs: [],
        }
      },
    }), 'input limit validator')

    await expect(ctx.securityMining.runDynamicValidation({
      snapshotId: captured.snapshot.id,
      validatorId: id,
      subject: { findingKind: 'remote-denial-of-service', hypothesis: 'large input', locations: [] },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_VALIDATION_INPUT_LIMIT' })
    expect((await readdir(snapshotRoot)).filter(name => name.startsWith('.analysis-'))).toEqual([])
    await dispose()
  })

  it('reviews findings concurrently within the configured limit and contains per-finding worker failures', async () => {
    const { ctx } = await harness(new MemoryMediaPool(), { reviewConcurrency: 4 })
    const project = await validatingProject(ctx, 'parallel-review')
    const findings: MiningFinding[] = []
    for (const index of [0, 1, 2, 3, 4, 5]) {
      findings.push(await ctx.securityMining.proposeFinding({
        operationId: operationId(`parallel-review-finding-${index}`),
        projectId: project.id,
        kind: 'out-of-bounds',
        severity: 'high',
        title: `Parallel finding ${index}`,
        summary: `Fixture finding ${index} has reproducible evidence.`,
        locations: [{ path: 'audit.c', line: index + 1 }],
        evidence: {
          kind: 'dynamic-confirmation',
          producerRunId: machineRunId(`parallel-review-producer-${index}`),
          environment: 'fixture',
          reproduction: ['run fixture'],
          observedImpact: 'fixture impact',
          artifactRefs: [`artifact://parallel-review/${index}`],
        },
      }))
    }
    const id = reviewWorkerId('fixture-review-worker')
    const fourStarted = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let active = 0
    let maximumActive = 0
    let started = 0
    const adapter: MiningReviewWorkerAdapter = {
      id,
      title: 'Fixture review worker',
      review: async ({ finding, snapshot }) => {
        expect(snapshot).not.toHaveProperty('directory')
        active += 1
        maximumActive = Math.max(maximumActive, active)
        started += 1
        if (started === 4) fourStarted.resolve(undefined)
        await release.promise
        active -= 1
        if (finding.id === findings[1]?.id) throw new Error('fixture reviewer failed')
        return { decision: 'accept', rationale: `independently reviewed ${finding.title}` }
      },
    }
    const dispose = ctx.effect(() => ctx.securityMining.registerReviewWorker(adapter), 'fixture review worker')

    expect(ctx.securityMining.reviewWorkerCatalog()).toEqual([{ id, title: 'Fixture review worker' }])
    const pending = ctx.securityMining.reviewFindings({
      projectId: project.id,
      workerId: id,
      findingIds: findings.map(finding => finding.id),
    })
    await fourStarted.promise
    expect(maximumActive).toBe(4)
    release.resolve(undefined)
    const batch = await pending

    expect(batch.results.map(result => result.kind)).toEqual([
      'reviewed', 'failed', 'reviewed', 'reviewed', 'reviewed', 'reviewed',
    ])
    expect(batch.results[1]).toMatchObject({
      kind: 'failed',
      findingId: findings[1]?.id,
      code: 'MINING_REVIEW_WORKER_FAILED',
      message: 'fixture reviewer failed',
    })
    expect(maximumActive).toBe(4)
    const dispositions = new Map(ctx.securityMining.findings(project.id)
      .map(finding => [finding.id, finding.disposition.kind]))
    expect(findings.map(finding => dispositions.get(finding.id)))
      .toEqual([
        'awaiting-human-signoff',
        'awaiting-machine-review',
        'awaiting-human-signoff',
        'awaiting-human-signoff',
        'awaiting-human-signoff',
        'awaiting-human-signoff',
      ])
    for (const result of batch.results) {
      if (result.kind !== 'reviewed') continue
      const source = findings.find(finding => finding.id === result.findingId)
      expect(result.reviewerRunId).not.toBe(source?.evidence.producerRunId)
    }

    await dispose()
    expect(ctx.securityMining.reviewWorkerCatalog()).toEqual([])
  })

  it('records GCC C-only SARIF leads and coverage failures as one durable run', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-gcc-'))
    roots.push(source)
    await writeFile(join(source, 'uaf.c'), 'void uaf(void) {}\n')
    await writeFile(join(source, 'bounds.c'), 'void bounds(void) {}\n')
    await writeFile(join(source, 'broken.c'), 'broken\n')
    await writeFile(join(source, 'complex.c'), 'void complex(void) {}\n')
    await writeFile(join(source, 'unmapped.c'), 'void unmapped(void) {}\n')
    await writeFile(join(source, 'ignored.cpp'), 'void ignored() {}\n')
    const first = await harness()
    const { ctx } = first
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    const request = {
      operationId: operationId('gcc-major-leads'),
      snapshotId: snapshot.id,
      analyzerId: GCC_FANALYZER_ID,
    }

    const run = await ctx.securityMining.runAnalyzer(request)
    const replay = await ctx.securityMining.runAnalyzer(request)

    expect(replay).toEqual(run)
    expect(ctx.securityMining.analyzerRun(run.id)).toEqual(run)
    expect(ctx.securityMining.analyzerRuns(snapshot.id)).toEqual([run])
    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed GCC fixture run')
    expect(run.state.inspection).toMatchObject({
      analyzer: 'gcc-fanalyzer',
      analyzerVersion: 'gcc (fixture) 15.1.0',
    })
    expect(run.state.inspection.configurationDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(run.state.inspection.leads).toEqual([
      expect.objectContaining({
        kind: 'out-of-bounds',
        checker: 'gcc-fanalyzer',
        checkerId: '-Wanalyzer-out-of-bounds',
        locations: [{ path: 'bounds.c', line: 4, column: 10 }],
      }),
      expect.objectContaining({
        kind: 'use-after-free',
        checker: 'gcc-fanalyzer',
        checkerId: '-Wanalyzer-use-after-free',
        locations: [
          { path: 'uaf.c', line: 7, column: 3 },
          { path: 'uaf.c', line: 8, column: 3 },
        ],
      }),
    ])
    expect(run.state.inspection.coverageDiagnostics).toEqual([
      expect.objectContaining({
        checker: 'gcc-fanalyzer',
        checkerId: 'gcc-parse-error',
        location: { path: 'broken.c', line: 1, column: 1 },
      }),
      expect.objectContaining({
        checker: 'gcc-fanalyzer',
        checkerId: '-Wanalyzer-too-complex',
        location: { path: 'complex.c', line: 2, column: 1 },
      }),
      expect.objectContaining({ checkerId: '-Wanalyzer-use-after-free-partially-unmapped-location' }),
      expect.objectContaining({ checkerId: '-Wanalyzer-use-after-free-unmapped-location' }),
    ])
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    const restarted = await harness(first.pool, { snapshotRoot: first.snapshotRoot })
    expect(restarted.ctx.securityMining.analyzerRun(run.id)).toEqual(run)
  })

  it('records only Clang UAF and array-bound diagnostics while retaining compiler coverage failures', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-clang-'))
    roots.push(source)
    await writeFile(join(source, 'clang-uaf.c'), 'void uaf(void) {}\n')
    await writeFile(join(source, 'clang-bounds.cpp'), 'void bounds() {}\n')
    await writeFile(join(source, 'clang-leak.c'), 'void leak(void) {}\n')
    await writeFile(join(source, 'clang-broken.c'), 'broken\n')
    await writeFile(join(source, 'ignored.m'), 'void ignored(void) {}\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-major-leads'),
      snapshotId: snapshot.id,
      analyzerId: CLANG_STATIC_ANALYZER_ID,
    })

    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed Clang fixture run')
    expect(run.state.inspection).toMatchObject({
      analyzer: 'clang-static-analyzer',
      analyzerVersion: 'clang version fixture 21.1.8',
    })
    expect(run.state.inspection.leads).toEqual([
      expect.objectContaining({
        kind: 'out-of-bounds',
        checkerId: 'security.ArrayBound',
        locations: [{ path: 'clang-bounds.cpp', line: 4, column: 10 }],
      }),
      expect.objectContaining({
        kind: 'use-after-free',
        checkerId: 'unix.Malloc',
        locations: [
          { path: 'clang-uaf.c', line: 4, column: 16 },
          { path: 'clang-uaf.c', line: 5, column: 3 },
          { path: 'clang-uaf.c', line: 6, column: 3 },
        ],
      }),
    ])
    expect(run.state.inspection.coverageDiagnostics).toEqual([
      expect.objectContaining({
        checkerId: 'clang-diagnostic-error',
        location: { path: 'clang-broken.c', line: 1, column: 1 },
      }),
    ])
  })

  it('records unavailable analyzers as failures instead of empty successful results', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-analyzer-missing-'))
    roots.push(source)
    await writeFile(join(source, 'main.c'), 'int main(void) { return 0; }\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('missing-analyzer'),
      snapshotId: snapshot.id,
      analyzerId: brandString<MiningAnalyzerId>('missing-analyzer'),
    })

    expect(run.state).toMatchObject({ kind: 'failed', code: 'MINING_ANALYZER_NOT_FOUND' })
    expect(ctx.securityMining.analyzerRuns(snapshot.id)).toEqual([run])
    await expect(ctx.securityMining.runAnalyzer({
      operationId: operationId('missing-analyzer'),
      snapshotId: snapshot.id,
      analyzerId: GCC_FANALYZER_ID,
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_OPERATION_REUSED' })
  })

  it('makes a GCC translation-unit limit an explicit coverage diagnostic', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-gcc-limit-'))
    roots.push(source)
    await writeFile(join(source, 'a.c'), 'int a(void) { return 0; }\n')
    await writeFile(join(source, 'b.c'), 'int b(void) { return 0; }\n')
    const { ctx } = await harness(new MemoryMediaPool(), { gccMaxTranslationUnits: 1 })
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('gcc-limit'),
      snapshotId: snapshot.id,
      analyzerId: GCC_FANALYZER_ID,
    })

    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed GCC fixture run')
    expect(run.state.inspection.coverageDiagnostics).toContainEqual(expect.objectContaining({
      checkerId: 'translation-unit-limit',
      location: { path: 'b.c', line: 1 },
    }))
  })

  it('makes Clang translation-unit selection and limits explicit', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-clang-limit-'))
    roots.push(source)
    await writeFile(join(source, 'a.C'), 'int a() { return 0; }\n')
    await writeFile(join(source, 'b.CPP'), 'int b() { return 0; }\n')
    const { ctx } = await harness(new MemoryMediaPool(), { clangMaxTranslationUnits: 1 })
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-limit'),
      snapshotId: snapshot.id,
      analyzerId: CLANG_STATIC_ANALYZER_ID,
    })

    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed Clang fixture run')
    expect(run.state.inspection.coverageDiagnostics).toContainEqual(expect.objectContaining({
      checkerId: 'translation-unit-limit',
      location: { path: 'b.CPP', line: 1 },
    }))
  })

  it('records an explicit Clang coverage diagnostic when no translation unit is eligible', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-clang-empty-'))
    roots.push(source)
    await writeFile(join(source, 'README.md'), '# fixture\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-no-translation-units'),
      snapshotId: snapshot.id,
      analyzerId: CLANG_STATIC_ANALYZER_ID,
    })

    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed Clang fixture run')
    expect(run.state.inspection.coverageDiagnostics).toEqual([
      expect.objectContaining({ checkerId: 'no-translation-units' }),
    ])
  })

  it('records an explicit GCC coverage diagnostic when no C translation unit is eligible', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-gcc-empty-'))
    roots.push(source)
    await writeFile(join(source, 'README.md'), '# fixture\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('gcc-no-translation-units'),
      snapshotId: snapshot.id,
      analyzerId: GCC_FANALYZER_ID,
    })

    expect(run.state.kind).toBe('completed')
    if (run.state.kind !== 'completed') throw new Error('expected completed GCC fixture run')
    expect(run.state.inspection.coverageDiagnostics).toEqual([
      expect.objectContaining({ checkerId: 'no-translation-units' }),
    ])
  })

  it('maps configured Windows roots without accepting a foreign file URI authority', () => {
    const files = new Set(['uaf.c'])
    expect(analyzerArtifactSourceLocation('/host-copy', { uri: 'file:///c:/workspace/uaf.c' }, 3, 2,
      files, 'C:/workspace')).toEqual({ path: 'uaf.c', line: 3, column: 2 })
    expect(analyzerArtifactSourceLocation('/host-copy', { uri: 'file://other-host/workspace/uaf.c' }, 3, 2,
      files, '/workspace')).toBeUndefined()
  })

  it('rejects tampered snapshots before starting C/C++ analysis', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-cppcheck-tampered-'))
    roots.push(source)
    await writeFile(join(source, 'uaf.c'), 'void example(void) {}\n')
    const { ctx } = await harness()
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    await writeFile(join(snapshot.directory, 'content', 'uaf.c'), 'void replaced(void) {}\n')

    await expect(ctx.securityMining.inspectCcppMemorySafety({ snapshotId: snapshot.id }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_INTEGRITY_FAILED' })
  })

  it('rejects cppcheck arguments that replace managed evidence output', async () => {
    await expect(harness(new MemoryMediaPool(), { cppcheckArguments: ['--output-format=sarif'] }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
  })

  it('rejects GCC arguments that replace managed SARIF analysis options', async () => {
    await expect(harness(new MemoryMediaPool(), { gccArguments: ['-fdiagnostics-format=text'] }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
  })

  it('rejects Clang arguments that replace managed SARIF analysis options', async () => {
    await expect(harness(new MemoryMediaPool(), { clangArguments: ['--analyzer-output=text'] }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
  })

  it('rejects relative analyzer-reported source roots', async () => {
    const pool = new MemoryMediaPool()
    await expect(harness(pool, { clangReportedSourceRoot: '../workspace' }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
    await expect(harness(pool, { cppcheckReportedSourceRoot: '../workspace' }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
  })

  it('rejects a cppcheck project file outside the verified source copy', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-cppcheck-project-'))
    roots.push(source)
    await writeFile(join(source, 'main.c'), 'int main(void) { return 0; }\n')
    const { ctx } = await harness(new MemoryMediaPool(), { cppcheckArguments: ['--project=../outside.json'] })
    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })

    await expect(ctx.securityMining.inspectCcppMemorySafety({ snapshotId: snapshot.id }))
      .rejects.toMatchObject({ name: 'MiningError', code: 'MINING_CONFIG_INVALID' })
  })

  it('captures a dirty local Git worktree and records its fixed commit', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-dirty-'))
    roots.push(source)
    const { ctx } = await harness()
    await git(ctx, source, ['init'])
    await git(ctx, source, ['config', 'user.email', 'fixture@example.test'])
    await git(ctx, source, ['config', 'user.name', 'Fixture'])
    await writeFile(join(source, 'main.c'), 'int value = 1;\n')
    await git(ctx, source, ['add', 'main.c'])
    await git(ctx, source, ['commit', '-m', 'fixture'])
    const commit = await git(ctx, source, ['rev-parse', 'HEAD'])
    await writeFile(join(source, 'main.c'), 'int value = 2;\n')

    const snapshot = await ctx.securityMining.captureSnapshot({ source: { kind: 'local-directory', path: source } })
    expect(snapshot.git).toEqual({ commit, dirty: true })
    expect(await readFile(join(snapshot.directory, 'content', 'main.c'), 'utf8')).toBe('int value = 2;\n')
  })

  it('rejects a snapshot root nested inside the selected local source', async () => {
    const source = await mkdtemp(join(tmpdir(), 'dsh-security-mining-overlap-'))
    roots.push(source)
    const nestedRoot = join(source, 'snapshots')
    const { ctx } = await harness(new MemoryMediaPool(), { snapshotRoot: nestedRoot })
    await expect(ctx.securityMining.captureSnapshot({
      source: { kind: 'local-directory', path: source },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_ROOT_OVERLAP' })
  })

  it('rejects remote Git sources outside the explicit HTTPS host allowlist before starting Git', async () => {
    const { ctx } = await harness()
    await expect(ctx.securityMining.captureSnapshot({
      source: { kind: 'git', url: 'https://git.example.test/project/repo.git', revision: 'v1.0.0' },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SOURCE_INVALID' })
  })
})
