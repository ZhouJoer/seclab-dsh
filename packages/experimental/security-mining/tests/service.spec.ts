import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import SecurityMining, {
  CLANG_STATIC_ANALYZER_ID,
  GCC_FANALYZER_ID,
  MINING_CHECKS,
  defineMiningExtension,
  type MiningAnalyzerAdapter,
  type MiningAnalyzerId,
  type MiningDynamicValidatorAdapter,
  type MiningDynamicValidatorId,
  type MiningExtensionId,
  type MiningFinding,
  type MiningHumanReviewerId,
  type MiningMachineRunId,
  type MiningOperationId,
  type MiningProject,
  type MiningProjectId,
  type MiningReviewBatchId,
  type MiningReviewWorkerAdapter,
  type MiningReviewWorkerId,
  type MiningSnapshot,
  type MiningSnapshotId,
  type MiningStageRunId,
  type MiningSource,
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
const reviewerId = (value: string): MiningHumanReviewerId => brandString<MiningHumanReviewerId>(value)
const machineRunId = (value: string): MiningMachineRunId => brandString<MiningMachineRunId>(value)
const reviewBatchId = (value: string): MiningReviewBatchId => brandString<MiningReviewBatchId>(value)
const dynamicValidatorId = (value: string): MiningDynamicValidatorId => brandString<MiningDynamicValidatorId>(value)
const reviewWorkerId = (value: string): MiningReviewWorkerId => brandString<MiningReviewWorkerId>(value)
const extensionId = (value: string): MiningExtensionId => brandString<MiningExtensionId>(value)
const stageRunId = (value: string): MiningStageRunId => brandString<MiningStageRunId>(value)
const reviewBatchIdForOperation = (id: MiningOperationId): MiningReviewBatchId => {
  const digest = createHash('sha256').update(id).digest('hex').slice(0, 24)
  return reviewBatchId(`review_${digest}`)
}
const reviewRunIdForFinding = (batchId: MiningReviewBatchId, findingId: MiningFinding['id']): MiningMachineRunId => {
  const digest = createHash('sha256').update(`${batchId}\0${findingId}`).digest('hex').slice(0, 24)
  return machineRunId(`review-run_${digest}`)
}

/** Memory media that can reject one selected mutation after earlier writes commit. */
class FailSelectedWriteMediaPool extends MemoryMediaPool {
  writeCount = 0
  failAt = Number.POSITIVE_INFINITY

  override consumeInjectedFailure(): void {
    this.writeCount += 1
    if (this.writeCount === this.failAt) throw new Error('injected selected write failure')
    super.consumeInjectedFailure()
  }
}

/** Seed one released version-one project row without upgrading its envelope. */
function seedVersionOneProject(pool: MemoryMediaPool): MiningProject {
  const id = brandString<MiningProjectId>('mining_released_v1')
  const createOperation = operationId('released-v1-create')
  const project: MiningProject = {
    id,
    title: 'Released v1 project',
    source: { kind: 'git', url: 'https://example.test/released.git', revision: 'v1' },
    mode: 'full',
    checks: MINING_CHECKS,
    revision: 1,
    state: { kind: 'draft' },
    createdAt: 1,
    updatedAt: 1,
  }
  pool.media.set('security_mining_v2', {
    global: null,
    tables: new Map<string, Map<string, unknown>>([
      ['projects', new Map<string, unknown>([[id, {
        ...project,
        operations: { [createOperation]: { fingerprint: 'released-v1', result: project } },
      }]])],
      ['findings', new Map<string, unknown>()],
      ['snapshots', new Map<string, unknown>()],
      ['analyzer_runs', new Map<string, unknown>()],
    ]),
  })
  pool.versions.set('security_mining_v2', 1)
  return project
}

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
  project = await ctx.securityMining.startAcquisition({
    operationId: operationId(`start-acquisition-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
  })
  project = await ctx.securityMining.completeAcquisition({
    operationId: operationId(`complete-acquisition-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
    snapshotId: captured.snapshot.id,
  })
  project = await ctx.securityMining.completeAnalysis({
    operationId: operationId(`complete-analysis-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
  })
  return project
}

/** Bind an existing captured source to a project for analyzer tests. */
async function projectForSnapshot(
  ctx: Context,
  suffix: string,
  captured: { readonly source: MiningSource; readonly snapshot: MiningSnapshot },
) {
  let project = await ctx.securityMining.createProject({
    operationId: operationId(`create-analyzer-${suffix}`),
    title: `Analyzer ${suffix}`,
    source: captured.source,
  })
  project = await ctx.securityMining.startAcquisition({
    operationId: operationId(`start-analyzer-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
  })
  return await ctx.securityMining.completeAcquisition({
    operationId: operationId(`bind-analyzer-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
    snapshotId: captured.snapshot.id,
  })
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

  it('locks extension versions and blocks instead of replacing an unavailable implementation', async () => {
    const { ctx } = await harness()
    const baseId = extensionId('fixture.base')
    const dependentId = extensionId('fixture.dependent')
    const artifactSchema = z.object({
      kind: z.literal('supplemental-artifact'),
      name: z.string(),
      mediaType: z.string(),
      reference: z.string(),
      contentDigest: z.string(),
    }).strict()
    const base = defineMiningExtension({
      id: baseId,
      version: '1.0.0',
      title: 'Base fixture',
      slot: 'before-analysis',
      dependencies: [],
      mode: 'blocking',
      retry: 'new-operation',
      recovery: 'retry',
      authorities: [],
      maxParallel: 1,
      timeoutMs: 1_000,
      configSchemaId: 'fixture.base.config.v1',
      inputSchemaId: 'fixture.base.input.v1',
      outputSchemaId: 'fixture.artifact.v1',
      configSchema: z.object({ enabled: z.boolean() }).strict(),
      inputSchema: z.object({ objective: z.string() }).strict(),
      outputSchema: artifactSchema,
      async run() {
        return {
          kind: 'supplemental-artifact',
          name: 'base.json',
          mediaType: 'application/json',
          reference: 'artifact:base',
          contentDigest: 'a'.repeat(64),
        }
      },
    })
    const dependent = defineMiningExtension({
      ...base,
      id: dependentId,
      title: 'Dependent fixture',
      slot: 'after-analysis',
      dependencies: [{ id: baseId, version: '1.0.0' }],
      configSchemaId: 'fixture.dependent.config.v1',
      inputSchemaId: 'fixture.dependent.input.v1',
      async run() {
        return {
          kind: 'supplemental-artifact',
          name: 'dependent.json',
          mediaType: 'application/json',
          reference: 'artifact:dependent',
          contentDigest: 'b'.repeat(64),
        }
      },
    })

    expect(() => ctx.securityMining.registerExtension(dependent))
      .toThrow(expect.objectContaining({ code: 'MINING_EXTENSION_DEPENDENCY_MISSING' }))
    const disposeBase = ctx.securityMining.registerExtension(base)
    expect(() => ctx.securityMining.registerExtension(base))
      .toThrow(expect.objectContaining({ code: 'MINING_EXTENSION_DUPLICATE' }))
    const disposeDependent = ctx.securityMining.registerExtension(dependent)
    const captured = await capturedSource(ctx, 'extension-plan')
    let project = await ctx.securityMining.createProject({
      operationId: operationId('extension-plan-create'),
      title: 'Extension plan',
      source: captured.source,
      extensions: [
        { id: dependentId, config: { enabled: true } },
        { id: baseId, config: { enabled: true } },
      ],
    })
    expect(project.extensionPlan?.entries.map(entry => [entry.id, entry.version, entry.order])).toEqual([
      [baseId, '1.0.0', 0],
      [dependentId, '1.0.0', 1],
    ])
    project = await ctx.securityMining.startAcquisition({
      operationId: operationId('extension-plan-start'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    project = await ctx.securityMining.completeAcquisition({
      operationId: operationId('extension-plan-bind'),
      projectId: project.id,
      expectedRevision: project.revision,
      snapshotId: captured.snapshot.id,
    })

    disposeDependent()
    const blocked = await ctx.securityMining.runExtensionStage({
      operationId: operationId('extension-blocked'),
      projectId: project.id,
      extensionId: dependentId,
      slot: 'after-analysis',
      input: { objective: 'inspect' },
    })
    expect(blocked.state).toMatchObject({ kind: 'blocked', code: 'MINING_EXTENSION_UNAVAILABLE' })

    const restoreDependent = ctx.securityMining.registerExtension(dependent)
    const retried = await ctx.securityMining.runExtensionStage({
      operationId: operationId('extension-retry'),
      projectId: project.id,
      extensionId: dependentId,
      slot: 'after-analysis',
      input: { objective: 'inspect' },
      retryOf: blocked.id,
    })
    expect(retried.state).toMatchObject({
      kind: 'completed',
      output: { kind: 'supplemental-artifact', reference: 'artifact:dependent' },
    })
    expect(ctx.securityMining.stageRuns(project.id)).toEqual([blocked, retried])
    restoreDependent()
    disposeBase()
  })

  it('limits extension concurrency and records cancellation before a queued implementation starts', async () => {
    const { ctx } = await harness()
    const id = extensionId('fixture.serial')
    let active = 0
    let maximum = 0
    let releaseFirst: (() => void) | undefined
    let markEntered: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { markEntered = resolve })
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const extension = defineMiningExtension({
      id,
      version: '1.0.0',
      title: 'Serial fixture',
      slot: 'after-analysis',
      dependencies: [],
      mode: 'advisory',
      retry: 'new-operation',
      recovery: 'retry',
      authorities: [],
      maxParallel: 1,
      timeoutMs: 5_000,
      configSchemaId: 'fixture.serial.config.v1',
      inputSchemaId: 'fixture.serial.input.v1',
      outputSchemaId: 'fixture.serial.output.v1',
      configSchema: z.object({}).strict(),
      inputSchema: z.object({ sequence: z.number() }).strict(),
      outputSchema: z.object({
        kind: z.literal('supplemental-artifact'),
        name: z.string(),
        mediaType: z.string(),
        reference: z.string(),
        contentDigest: z.string(),
      }).strict(),
      async run(_context, input) {
        active += 1
        maximum = Math.max(maximum, active)
        markEntered?.()
        if (input.sequence === 1) await firstGate
        active -= 1
        return {
          kind: 'supplemental-artifact',
          name: `${input.sequence}.json`,
          mediaType: 'application/json',
          reference: `artifact:${input.sequence}`,
          contentDigest: 'c'.repeat(64),
        }
      },
    })
    ctx.securityMining.registerExtension(extension)
    const captured = await capturedSource(ctx, 'serial-extension')
    let project = await ctx.securityMining.createProject({
      operationId: operationId('serial-create'),
      title: 'Serial stages',
      source: captured.source,
      extensions: [{ id, config: {} }],
    })
    project = await ctx.securityMining.startAcquisition({
      operationId: operationId('serial-start'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    project = await ctx.securityMining.completeAcquisition({
      operationId: operationId('serial-bind'),
      projectId: project.id,
      expectedRevision: project.revision,
      snapshotId: captured.snapshot.id,
    })
    const first = ctx.securityMining.runExtensionStage({
      operationId: operationId('serial-first'),
      projectId: project.id,
      extensionId: id,
      slot: 'after-analysis',
      input: { sequence: 1 },
    })
    await entered
    const cancellation = new AbortController()
    const second = ctx.securityMining.runExtensionStage({
      operationId: operationId('serial-second'),
      projectId: project.id,
      extensionId: id,
      slot: 'after-analysis',
      input: { sequence: 2 },
      signal: cancellation.signal,
    })
    cancellation.abort(new Error('fixture cancellation'))
    if (releaseFirst === undefined) throw new Error('first extension attempt did not start')
    releaseFirst()
    const [firstRun, secondRun] = await Promise.all([first, second])

    expect(firstRun.state.kind).toBe('completed')
    expect(secondRun.state.kind).toBe('cancelled')
    expect(maximum).toBe(1)
  })

  it('gives declared extensions verified snapshot reads and rejects a slot-incompatible output', async () => {
    const { ctx } = await harness()
    const readerId = extensionId('fixture.reader')
    const reader = defineMiningExtension({
      id: readerId,
      version: '1.0.0',
      title: 'Snapshot reader fixture',
      slot: 'analysis',
      dependencies: [],
      mode: 'blocking',
      retry: 'new-operation',
      recovery: 'retry',
      authorities: ['snapshot:read'],
      maxParallel: 1,
      timeoutMs: 2_000,
      configSchemaId: 'fixture.reader.config.v1',
      inputSchemaId: 'fixture.reader.input.v1',
      outputSchemaId: 'fixture.reader.output.v1',
      configSchema: z.object({}).strict(),
      inputSchema: z.null(),
      outputSchema: z.object({
        kind: z.literal('analysis-lead'),
        findingKind: z.literal('out-of-bounds'),
        severity: z.literal('high'),
        summary: z.string(),
        locations: z.array(z.object({ path: z.string(), line: z.number() }).strict()).readonly(),
      }).strict(),
      async run(context) {
        const source = await context.snapshot?.read('audit.c')
        if (source === undefined) throw new Error('snapshot reader was not supplied')
        return {
          kind: 'analysis-lead',
          findingKind: 'out-of-bounds',
          severity: 'high',
          summary: Buffer.from(source).toString('utf8'),
          locations: [{ path: 'audit.c', line: 1 }],
        }
      },
    })
    ctx.securityMining.registerExtension(reader)
    const captured = await capturedSource(ctx, 'extension-reader')
    let project = await ctx.securityMining.createProject({
      operationId: operationId('extension-reader-create'),
      title: 'Snapshot extension',
      source: captured.source,
      extensions: [{ id: readerId, config: {} }],
    })
    project = await ctx.securityMining.startAcquisition({
      operationId: operationId('extension-reader-start'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    project = await ctx.securityMining.completeAcquisition({
      operationId: operationId('extension-reader-bind'),
      projectId: project.id,
      expectedRevision: project.revision,
      snapshotId: captured.snapshot.id,
    })
    const run = await ctx.securityMining.runExtensionStage({
      operationId: operationId('extension-reader-run'),
      projectId: project.id,
      extensionId: readerId,
      slot: 'analysis',
      input: null,
    })
    expect(run.state).toMatchObject({
      kind: 'completed',
      output: { kind: 'analysis-lead', summary: 'int audit_fixture(void) { return 0; }\n' },
    })

    const invalidId = extensionId('fixture.invalid-output')
    const invalid = {
      ...reader,
      id: invalidId,
      title: 'Invalid output fixture',
      authorities: [],
      async run() {
        return {
          kind: 'supplemental-artifact' as const,
          name: 'invalid.json',
          mediaType: 'application/json',
          reference: 'artifact:invalid',
          contentDigest: 'd'.repeat(64),
        }
      },
    }
    ctx.securityMining.registerExtension(invalid)
    let invalidProject = await ctx.securityMining.createProject({
      operationId: operationId('invalid-output-create'),
      title: 'Invalid output',
      source: captured.source,
      extensions: [{ id: invalidId, config: {} }],
    })
    invalidProject = await ctx.securityMining.startAcquisition({
      operationId: operationId('invalid-output-start'),
      projectId: invalidProject.id,
      expectedRevision: invalidProject.revision,
    })
    invalidProject = await ctx.securityMining.completeAcquisition({
      operationId: operationId('invalid-output-bind'),
      projectId: invalidProject.id,
      expectedRevision: invalidProject.revision,
      snapshotId: captured.snapshot.id,
    })
    const failed = await ctx.securityMining.runExtensionStage({
      operationId: operationId('invalid-output-run'),
      projectId: invalidProject.id,
      extensionId: invalidId,
      slot: 'analysis',
      input: null,
    })
    expect(failed.state).toMatchObject({ kind: 'failed', code: 'MINING_EXTENSION_OUTPUT_INVALID' })
  })

  it('marks a running durable extension attempt interrupted on restart', async () => {
    const first = await harness()
    const project = await first.ctx.securityMining.createProject({
      operationId: operationId('stage-restart-project'),
      title: 'Stage restart',
      source: { kind: 'local-directory', path: 'C:\\fixture' },
    })
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)
    const medium = first.pool.media.get('security_mining_v2')
    if (medium === undefined) throw new Error('expected mining medium')
    const id = stageRunId('stage_restart_fixture')
    let stageRuns = medium.tables.get('stage_runs')
    if (stageRuns === undefined) {
      stageRuns = new Map<string, unknown>()
      medium.tables.set('stage_runs', stageRuns)
    }
    stageRuns.set(id, {
      id,
      operationId: operationId('stage-restart-operation'),
      projectId: project.id,
      extensionId: extensionId('fixture.restart'),
      extensionVersion: '1.0.0',
      slot: 'analysis',
      inputDigest: 'e'.repeat(64),
      state: { kind: 'running', startedAt: 10 },
      fingerprint: 'restart-fixture',
    })

    const second = await harness(first.pool, { snapshotRoot: first.snapshotRoot })
    expect(second.ctx.securityMining.stageRun(id)?.state).toMatchObject({
      kind: 'interrupted',
      startedAt: 10,
    })
  })

  it('reads a released version-two medium before stamping version three', async () => {
    const pool = new MemoryMediaPool()
    const released = seedVersionOneProject(pool)
    pool.versions.set('security_mining_v2', 2)
    const { ctx } = await harness(pool)

    expect(ctx.securityMining.project(released.id)).toEqual(released)
    expect(pool.versions.get('security_mining_v2')).toBe(2)
    await ctx.securityMining.createProject({
      operationId: operationId('version-two-to-three'),
      title: 'Version three project',
      source: { kind: 'git', url: 'https://example.test/current.git', revision: 'v3' },
    })
    expect(pool.versions.get('security_mining_v2')).toBe(3)
  })

  it('reads released v1 rows, writes mixed v3 rows, and refuses an older writer', async () => {
    const pool = new MemoryMediaPool()
    const released = seedVersionOneProject(pool)
    const first = await harness(pool)

    expect(first.ctx.securityMining.project(released.id)).toEqual(released)
    expect(pool.versions.get('security_mining_v2')).toBe(1)
    const current = await first.ctx.securityMining.createProject({
      operationId: operationId('create-current-v3'),
      title: 'Current v3 project',
      source: { kind: 'git', url: 'https://example.test/current.git', revision: 'v3' },
    })
    expect(current.lifecycleVersion).toBe(3)
    expect(pool.versions.get('security_mining_v2')).toBe(3)
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)

    const reopened = await harness(pool, { snapshotRoot: first.snapshotRoot })
    expect(reopened.ctx.securityMining.projects()).toEqual([released, current])
    await reopened.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(reopened.ctx), 1)
    const oldBackend = new MemoryStorageBackend(pool)
    await expect(oldBackend.kv.open({
      name: 'security_mining_v2',
      version: 1,
      tables: ['projects', 'findings', 'snapshots', 'analyzer_runs'],
      hasGlobal: false,
    })).rejects.toMatchObject({ code: 'version-mismatch' })
    await oldBackend.close()
  })

  it('rejects an unknown mining domain version without changing its medium', async () => {
    const pool = new MemoryMediaPool()
    const released = seedVersionOneProject(pool)
    pool.versions.set('security_mining_v2', 4)

    await expect(harness(pool)).rejects.toMatchObject({ code: 'version-mismatch' })
    expect(pool.versions.get('security_mining_v2')).toBe(4)
    expect(pool.media.get('security_mining_v2')?.tables.get('projects')?.get(released.id))
      .toMatchObject({ title: released.title, state: { kind: 'draft' } })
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
    const acquiring = await ctx.securityMining.startAcquisition({
      operationId: operationId('start'),
      projectId: created.id,
      expectedRevision: created.revision,
    })
    const attempts = await Promise.allSettled([
      ctx.securityMining.completeAcquisition({
        operationId: operationId('source-ready'),
        projectId: created.id,
        expectedRevision: acquiring.revision,
        snapshotId: captured.snapshot.id,
      }),
      ctx.securityMining.cancelProject({
        operationId: operationId('cancel-race'),
        projectId: created.id,
        expectedRevision: acquiring.revision,
      }),
    ])

    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = attempts.find(result => result.status === 'rejected')
    expect(rejected).toMatchObject({ reason: { name: 'MiningError', code: 'MINING_STALE_REVISION' } })
    const current = ctx.securityMining.project(created.id)
    expect(current?.revision).toBe(3)

    await expect(ctx.securityMining.completeSignoff({
      operationId: operationId('skip-review'),
      projectId: created.id,
      expectedRevision: current!.revision,
      reviewerId: reviewerId('reviewer-skip'),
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
    const acquiring = await ctx.securityMining.startAcquisition({
      operationId: operationId('start-snapshot-binding'),
      projectId: created.id,
      expectedRevision: created.revision,
    })

    await expect(ctx.securityMining.completeAcquisition({
      operationId: operationId('missing-snapshot-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      snapshotId: snapshotId('missing-binding'),
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SNAPSHOT_NOT_FOUND' })
    await expect(ctx.securityMining.completeAcquisition({
      operationId: operationId('wrong-source-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      snapshotId: other.snapshot.id,
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SOURCE_INVALID' })

    await expect(ctx.securityMining.completeAcquisition({
      operationId: operationId('valid-snapshot-binding'),
      projectId: created.id,
      expectedRevision: acquiring.revision,
      snapshotId: selected.snapshot.id,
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
    }
    const started = await ctx.securityMining.startAcquisition(startRequest)
    await ctx.securityMining.completeAcquisition({
      operationId: operationId('ready-replay'),
      projectId: created.id,
      expectedRevision: started.revision,
      snapshotId: captured.snapshot.id,
    })

    expect(await ctx.securityMining.startAcquisition(startRequest)).toEqual(started)
    expect(ctx.securityMining.project(created.id)?.revision).toBe(3)
  })

  it('marks active work interrupted on restart and resumes only through an explicit operation', async () => {
    const first = await harness()
    const created = await first.ctx.securityMining.createProject({
      operationId: operationId('create-restart'),
      title: 'Restart',
      source: { kind: 'git', url: 'https://example.test/repo.git', revision: 'deadbeef' },
    })
    const active = await first.ctx.securityMining.startAcquisition({
      operationId: operationId('start-restart'),
      projectId: created.id,
      expectedRevision: created.revision,
    })
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)

    const second = await harness(first.pool)
    const interrupted = second.ctx.securityMining.project(created.id)
    expect(interrupted).toMatchObject({
      revision: active.revision + 1,
      state: { kind: 'interrupted', previous: { kind: 'acquiring' } },
    })
    const resumed = await second.ctx.securityMining.resumeProject({
      operationId: operationId('resume-restart'),
      projectId: created.id,
      expectedRevision: interrupted!.revision,
    })
    expect(resumed.state).toMatchObject({ kind: 'acquiring' })
  })

  it('interrupts durable validator and reviewer work on restart and permits only explicit retries', async () => {
    const first = await harness()
    const validationProject = await validatingProject(first.ctx, 'interrupted-validation')
    if (validationProject.snapshotId === undefined) throw new Error('expected validation snapshot')
    let reviewProject = await validatingProject(first.ctx, 'interrupted-review')
    const finding = await first.ctx.securityMining.proposeFinding({
      operationId: operationId('interrupted-review-finding'),
      projectId: reviewProject.id,
      kind: 'out-of-bounds',
      severity: 'high',
      title: 'Interrupted review fixture',
      summary: 'A fixed fixture finding remains pending across restart.',
      locations: [{ path: 'audit.c', line: 1 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('interrupted-review-producer'),
        entryPoint: { path: 'audit.c', line: 1 },
        dangerousOperation: { path: 'audit.c', line: 2 },
        trace: [
          { location: { path: 'audit.c', line: 1 }, fact: 'the fixture value enters the function' },
          { location: { path: 'audit.c', line: 2 }, fact: 'the value reaches an unchecked access' },
        ],
        requiredPreconditions: ['the fixture value is attacker controlled'],
        eliminatedAlternatives: ['no bounds guard exists in the fixture'],
      },
    })
    reviewProject = await first.ctx.securityMining.completeValidation({
      operationId: operationId('lock-interrupted-review'),
      projectId: reviewProject.id,
      expectedRevision: reviewProject.revision,
    })
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)

    const medium = first.pool.media.get('security_mining_v2')
    if (medium === undefined) throw new Error('expected mining medium')
    const dynamicRunId = machineRunId('validation_interrupted_fixture')
    const validatorId = dynamicValidatorId('interrupted-validator')
    const subject = {
      findingKind: 'out-of-bounds' as const,
      hypothesis: 'The fixture index reaches an unchecked access.',
      locations: [{ path: 'audit.c', line: 2 }],
    }
    medium.tables.set('dynamic_validation_runs', new Map([[dynamicRunId, {
      id: dynamicRunId,
      operationId: operationId('interrupted-validation-operation'),
      fingerprint: 'fixture-running-validation',
      projectId: validationProject.id,
      snapshotId: validationProject.snapshotId,
      validatorId,
      subject,
      state: { kind: 'running', startedAt: 10 },
    }]]))
    const reviewOperationId = operationId('interrupted-review-operation')
    const batchId = reviewBatchIdForOperation(reviewOperationId)
    const workerId = reviewWorkerId('interrupted-review-worker')
    const reviewRunId = reviewRunIdForFinding(batchId, finding.id)
    medium.tables.set('review_batches', new Map([[batchId, {
      id: batchId,
      operationId: reviewOperationId,
      fingerprint: JSON.stringify(['review-batch', reviewProject.id, workerId, [finding.id]]),
      projectId: reviewProject.id,
      workerId,
      findingIds: [finding.id],
      state: { kind: 'running', startedAt: 20 },
    }]]))
    medium.tables.set('review_runs', new Map([[reviewRunId, {
      id: reviewRunId,
      batchId,
      projectId: reviewProject.id,
      findingId: finding.id,
      workerId,
      state: { kind: 'running', startedAt: 21 },
    }]]))

    const second = await harness(first.pool, { snapshotRoot: first.snapshotRoot })
    expect(second.ctx.securityMining.dynamicValidationRun(dynamicRunId)?.state.kind).toBe('interrupted')
    expect(second.ctx.securityMining.reviewBatch(batchId)?.state.kind).toBe('interrupted')
    expect(second.ctx.securityMining.reviewRun(reviewRunId)?.state.kind).toBe('interrupted')

    const interruptedValidationProject = second.ctx.securityMining.project(validationProject.id)
    if (interruptedValidationProject?.state.kind !== 'interrupted') {
      throw new Error('expected interrupted validation project')
    }
    await second.ctx.securityMining.resumeProject({
      operationId: operationId('resume-interrupted-validation-project'),
      projectId: interruptedValidationProject.id,
      expectedRevision: interruptedValidationProject.revision,
    })
    const interruptedReviewProject = second.ctx.securityMining.project(reviewProject.id)
    expect(interruptedReviewProject?.state.kind).toBe('awaiting-machine-review')

    const disposeValidator = second.ctx.effect(() => second.ctx.securityMining.registerDynamicValidator({
      id: validatorId,
      title: 'Interrupted validator',
      findingKinds: ['out-of-bounds'],
      validate: async () => ({
        kind: 'not-confirmed',
        environment: 'fixture',
        reproduction: [],
        reason: 'the retry settled normally',
        artifactRefs: [],
      }),
    }), 'interrupted validator')
    await expect(second.ctx.securityMining.runDynamicValidation({
      operationId: operationId('retry-interrupted-validation'),
      projectId: validationProject.id,
      validatorId,
      subject,
      retryOf: dynamicRunId,
    })).resolves.toMatchObject({ state: { kind: 'completed', result: { kind: 'not-confirmed' } } })

    const disposeWorker = second.ctx.effect(() => second.ctx.securityMining.registerReviewWorker({
      id: workerId,
      title: 'Interrupted review worker',
      review: async () => ({ decision: 'reject', rationale: 'the retry settled normally' }),
    }), 'interrupted review worker')
    await expect(second.ctx.securityMining.reviewFindings({
      operationId: reviewOperationId,
      projectId: reviewProject.id,
      workerId,
      findingIds: [finding.id],
    })).resolves.toMatchObject({ state: { kind: 'completed', results: [{ kind: 'reviewed' }] } })
    await disposeWorker()
    await disposeValidator()
  })

  it('converges an exact lifecycle retry after the report commits but the project write fails', async () => {
    const pool = new FailSelectedWriteMediaPool()
    const { ctx } = await harness(pool)
    const project = await validatingProject(ctx, 'partial-report-write')
    const request = {
      operationId: operationId('partial-report-transition'),
      projectId: project.id,
      expectedRevision: project.revision,
    }
    pool.failAt = pool.writeCount + 2

    await expect(ctx.securityMining.completeValidation(request)).rejects.toMatchObject({
      name: 'MiningError',
      code: 'MINING_STORAGE_FAILED',
      semantics: { owner: 'storage', outcome: 'partial', retry: 'same-operation' },
    })
    expect(ctx.securityMining.project(project.id)).toEqual(project)
    const reports = pool.media.get('security_mining_v2')?.tables.get('reports')
    expect(reports?.size).toBe(1)
    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('blocked-by-partial-report'),
      projectId: project.id,
      kind: 'out-of-bounds',
      severity: 'high',
      title: 'Blocked after partial report commit',
      summary: 'The pending report freezes its exact finding set until the lifecycle retry converges.',
      locations: [{ path: 'partial.c', line: 2 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('partial-report-producer'),
        entryPoint: { path: 'partial.c', line: 1 },
        dangerousOperation: { path: 'partial.c', line: 2 },
        trace: [
          { location: { path: 'partial.c', line: 1 }, fact: 'the fixture reads the attacker-controlled index' },
          { location: { path: 'partial.c', line: 2 }, fact: 'the unchecked index reaches the array access' },
        ],
        requiredPreconditions: ['the fixture value is attacker controlled'],
        eliminatedAlternatives: ['no bounds guard exists in the fixture'],
      },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_REPORT_INVALID' })
    await expect(ctx.securityMining.completeValidation({
      ...request,
      operationId: operationId('different-partial-report-transition'),
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_REPORT_INVALID' })
    expect(reports?.size).toBe(1)

    const completed = await ctx.securityMining.completeValidation(request)
    expect(completed.state.kind).toBe('awaiting-machine-review')
    expect(await ctx.securityMining.completeValidation(request)).toEqual(completed)
    expect(reports?.size).toBe(1)
    expect(ctx.securityMining.report(project.id).project).toEqual(completed)
  })

  it('resumes the same review batch when its finding commits before the run application marker', async () => {
    const pool = new FailSelectedWriteMediaPool()
    const { ctx } = await harness(pool)
    let project = await validatingProject(ctx, 'partial-review-apply')
    const finding = await ctx.securityMining.proposeFinding({
      operationId: operationId('partial-review-finding'),
      projectId: project.id,
      kind: 'out-of-bounds',
      severity: 'high',
      title: 'Partial review application fixture',
      summary: 'A fixed proof exercises recovery between the finding and review-run writes.',
      locations: [{ path: 'audit.c', line: 2 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('partial-review-producer'),
        entryPoint: { path: 'audit.c', line: 1 },
        dangerousOperation: { path: 'audit.c', line: 2 },
        trace: [
          { location: { path: 'audit.c', line: 1 }, fact: 'the fixture reads the attacker-controlled index' },
          { location: { path: 'audit.c', line: 2 }, fact: 'the unchecked index reaches the array access' },
        ],
        requiredPreconditions: ['the fixture value is attacker controlled'],
        eliminatedAlternatives: ['no bounds guard exists in the fixture'],
      },
    })
    project = await ctx.securityMining.completeValidation({
      operationId: operationId('partial-review-report'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    const workerId = reviewWorkerId('partial-review-worker')
    let workerCalls = 0
    const dispose = ctx.effect(() => ctx.securityMining.registerReviewWorker({
      id: workerId,
      title: 'Partial review worker',
      review: async () => {
        workerCalls += 1
        return { decision: 'accept', rationale: 'the fixed proof is complete' }
      },
    }), 'partial review worker')
    const request = {
      operationId: operationId('partial-review-batch'),
      projectId: project.id,
      workerId,
      findingIds: [finding.id],
    }
    pool.failAt = pool.writeCount + 5

    await expect(ctx.securityMining.reviewFindings(request)).rejects.toMatchObject({
      name: 'MiningError',
      code: 'MINING_STORAGE_FAILED',
      semantics: { owner: 'storage', outcome: 'unknown', retry: 'same-operation' },
    })
    expect(ctx.securityMining.findings(project.id)[0]?.disposition.kind).toBe('awaiting-human-signoff')
    expect(ctx.securityMining.reviewBatches(project.id)[0]?.state.kind).toBe('interrupted')
    const partialRun = ctx.securityMining.reviewRuns()[0]
    expect(partialRun?.state.kind).toBe('completed')
    if (partialRun?.state.kind !== 'completed') throw new Error('expected partial completed review run')
    expect('appliedAt' in partialRun.state).toBe(false)
    await expect(ctx.securityMining.reviewFindings({
      operationId: operationId('different-partial-review-batch'),
      projectId: request.projectId,
      workerId: request.workerId,
    })).rejects.toMatchObject({
      name: 'MiningError',
      code: 'MINING_REVIEW_BATCH_INCOMPLETE',
      semantics: { retry: 'same-operation' },
    })

    const completed = await ctx.securityMining.reviewFindings(request)
    expect(completed.state).toMatchObject({ kind: 'completed', results: [{ kind: 'reviewed' }] })
    expect(workerCalls).toBe(1)
    const resumedRun = ctx.securityMining.reviewRuns(completed.id)[0]
    expect(resumedRun?.state.kind).toBe('completed')
    if (resumedRun?.state.kind !== 'completed') throw new Error('expected completed resumed review run')
    expect(typeof resumedRun.state.appliedAt).toBe('number')
    await dispose()
  })

  it('requires machine lifecycle completion before a report can be signed off', async () => {
    const { ctx } = await harness()
    let project = await validatingProject(ctx, 'complete')
    project = await ctx.securityMining.completeValidation({
      operationId: operationId('lock-complete'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    if (project.state.kind !== 'awaiting-machine-review') throw new Error('expected a durable report')
    const reportId = project.state.reportId
    const workerId = reviewWorkerId('empty-review-worker')
    const dispose = ctx.effect(() => ctx.securityMining.registerReviewWorker({
      id: workerId,
      title: 'Empty review worker',
      review: async () => ({ decision: 'accept', rationale: 'no findings' }),
    }), 'empty review worker')
    const batch = await ctx.securityMining.reviewFindings({
      operationId: operationId('complete-review-batch'),
      projectId: project.id,
      workerId,
    })
    expect(batch.state).toMatchObject({ kind: 'completed', results: [] })
    project = await ctx.securityMining.completeMachineReview({
      operationId: operationId('complete-machine-review'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewBatchId: batch.id,
    })
    project = await ctx.securityMining.completeSignoff({
      operationId: operationId('complete-signoff'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewerId: reviewerId('reviewer-alice'),
    })
    expect(project.state).toMatchObject({
      kind: 'completed',
      reportId,
      machineReviewId: batch.id,
      signedBy: 'reviewer-alice',
    })
    expect(ctx.securityMining.reportById(reportId)).toMatchObject({
      id: reportId,
      project: { state: { kind: 'completed' } },
      basis: { machineReviewId: batch.id, signedBy: 'reviewer-alice' },
    })
    await dispose()
  })

  it('admits only evidence-complete candidates and keeps them out of the report before both reviews', async () => {
    const { ctx, pool } = await harness()
    let project = await validatingProject(ctx, 'dynamic')

    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('finding-incomplete'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Unquoted command argument',
      summary: 'A request field reaches a shell command.',
      locations: [{ path: 'server.py', line: 40 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('incomplete-static-run'),
        entryPoint: { path: 'server.py', line: 10 },
        dangerousOperation: { path: 'server.py', line: 40 },
        trace: [],
        requiredPreconditions: ['crafted request'],
        eliminatedAlternatives: ['none'],
      },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_EVIDENCE_INCOMPLETE' })

    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('finding-outside-snapshot'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Workspace-only path',
      summary: 'A complete-looking proof must still cite the bound source snapshot.',
      locations: [{ path: 'workspace-only.c', line: 40 }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('outside-snapshot-static-run'),
        entryPoint: { path: 'workspace-only.c', line: 10 },
        dangerousOperation: { path: 'workspace-only.c', line: 40 },
        trace: [
          { location: { path: 'workspace-only.c', line: 10 }, fact: 'external input enters the fixture' },
          { location: { path: 'workspace-only.c', line: 40 }, fact: 'the fixture reaches a shell command' },
        ],
        requiredPreconditions: ['crafted request'],
        eliminatedAlternatives: ['no quoting operation is present'],
      },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_EVIDENCE_INCOMPLETE' })
    expect(ctx.securityMining.findings(project.id)).toEqual([])

    const validatorId = dynamicValidatorId('admission-validator')
    const disposeValidator = ctx.effect(() => ctx.securityMining.registerDynamicValidator({
      id: validatorId,
      title: 'Admission validator',
      findingKinds: ['command-injection'],
      validate: async () => ({
        kind: 'confirmed',
        environment: 'isolated Linux fixture',
        reproduction: ['send the crafted job name', 'observe the marker file'],
        observedImpact: 'the injected command created the marker file',
        artifactRefs: ['artifact://request', 'artifact://process-trace'],
      }),
    }), 'admission validator')
    await expect(ctx.securityMining.runDynamicValidation({
      operationId: operationId('validation-outside-snapshot'),
      projectId: project.id,
      validatorId,
      subject: {
        findingKind: 'command-injection',
        hypothesis: 'A Workspace-only path must not enter validation.',
        locations: [{ path: 'workspace-only.c', line: 40 }],
      },
    })).rejects.toMatchObject({ name: 'MiningError', code: 'MINING_SOURCE_INVALID' })
    expect(ctx.securityMining.dynamicValidationRuns(project.id)).toEqual([])
    const validation = await ctx.securityMining.runDynamicValidation({
      operationId: operationId('validation-run'),
      projectId: project.id,
      validatorId,
      subject: {
        findingKind: 'command-injection',
        hypothesis: 'A request field reaches a shell command.',
        locations: [{ path: 'audit.c', line: 40, symbol: 'run_job' }],
      },
    })
    if (validation.state.kind !== 'completed' || validation.state.result.kind !== 'confirmed') {
      throw new Error('expected durable confirmed validation')
    }
    const finding = await ctx.securityMining.proposeFinding({
      operationId: operationId('finding-dynamic'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Unquoted command argument',
      summary: 'A request field reaches a shell command and executes an injected separator.',
      locations: [{ path: 'audit.c', line: 40, symbol: 'run_job' }],
      evidence: validation.state.result.evidence,
    })
    project = await ctx.securityMining.completeValidation({
      operationId: operationId('lock-dynamic-report'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    expect(ctx.securityMining.report(project.id)).toMatchObject({ findings: [], omittedFindings: 1 })

    const workerId = reviewWorkerId('admission-review-worker')
    const disposeWorker = ctx.effect(() => ctx.securityMining.registerReviewWorker({
      id: workerId,
      title: 'Admission review worker',
      review: async () => ({ decision: 'accept', rationale: 'reproduction artifacts match the source path' }),
    }), 'admission review worker')
    const batch = await ctx.securityMining.reviewFindings({
      operationId: operationId('independent-review'),
      projectId: project.id,
      workerId,
      findingIds: [finding.id],
    })
    if (batch.state.kind !== 'completed' || batch.state.results[0]?.kind !== 'reviewed') {
      throw new Error('expected durable machine review')
    }
    const reviewerRunId = batch.state.results[0].reviewerRunId
    expect(batch.state.results[0].finding.disposition.kind).toBe('awaiting-human-signoff')
    project = await ctx.securityMining.completeMachineReview({
      operationId: operationId('complete-dynamic-machine-review'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewBatchId: batch.id,
    })

    const confirmed = await ctx.securityMining.signoffFinding({
      operationId: operationId('human-signoff'),
      findingId: finding.id,
      reviewerId: reviewerId('reviewer-bob'),
      decision: 'accept',
      rationale: 'impact and reproduction are suitable for the main report',
    })
    expect(confirmed.disposition.kind).toBe('confirmed')
    project = await ctx.securityMining.completeSignoff({
      operationId: operationId('complete-dynamic-signoff'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewerId: reviewerId('reviewer-bob'),
    })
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
      `- Evidence producer: ${validation.id.replaceAll('_', '\\_')}`,
      `- Independent machine reviewer: ${reviewerRunId.replaceAll('_', '\\_')}`,
      '- Human reviewer: reviewer-bob',
    ]) expect(markdown).toContain(fragment)
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    const restarted = await harness(pool)
    expect(restarted.ctx.securityMining.report(project.id)).toMatchObject({
      findings: [{ id: finding.id, disposition: { kind: 'confirmed' } }],
      omittedFindings: 0,
    })
    await disposeWorker()
    await disposeValidator()
  })

  it('accepts a complete static proof but omits a human-rejected finding', async () => {
    const { ctx } = await harness()
    let project = await validatingProject(ctx, 'static')
    const finding = await ctx.securityMining.proposeFinding({
      operationId: operationId('finding-static'),
      projectId: project.id,
      kind: 'out-of-bounds',
      severity: 'high',
      title: 'Unchecked frame length indexes a fixed buffer',
      summary: 'A remote frame length reaches a fixed-size buffer read without a dominating upper-bound check.',
      locations: [{ path: 'audit.c', line: 88, symbol: 'parse_frame' }],
      evidence: {
        kind: 'complete-static-proof',
        producerRunId: machineRunId('static-run'),
        entryPoint: { path: 'audit.c', line: 21, symbol: 'receive_frame' },
        dangerousOperation: { path: 'audit.c', line: 88, symbol: 'parse_frame' },
        trace: [
          { location: { path: 'audit.c', line: 21 }, fact: 'length is read from the remote frame' },
          { location: { path: 'audit.c', line: 88 }, fact: 'length indexes a 256-byte buffer' },
        ],
        requiredPreconditions: ['an unauthenticated peer can send a frame longer than 256 bytes'],
        eliminatedAlternatives: ['no upper-bound check dominates the indexed read'],
      },
    })
    project = await ctx.securityMining.completeValidation({
      operationId: operationId('lock-static-report'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    const workerId = reviewWorkerId('static-review-worker')
    const dispose = ctx.effect(() => ctx.securityMining.registerReviewWorker({
      id: workerId,
      title: 'Static review worker',
      review: async () => ({ decision: 'accept', rationale: 'the trace covers reachability and the missing bound' }),
    }), 'static review worker')
    const batch = await ctx.securityMining.reviewFindings({
      operationId: operationId('static-machine-review'),
      projectId: project.id,
      workerId,
      findingIds: [finding.id],
    })
    project = await ctx.securityMining.completeMachineReview({
      operationId: operationId('complete-static-machine-review'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewBatchId: batch.id,
    })
    await ctx.securityMining.signoffFinding({
      operationId: operationId('static-human-reject'),
      findingId: finding.id,
      reviewerId: reviewerId('reviewer-carol'),
      decision: 'reject',
      rationale: 'the affected build disables the remote parser',
    })
    project = await ctx.securityMining.completeSignoff({
      operationId: operationId('complete-static-signoff'),
      projectId: project.id,
      expectedRevision: project.revision,
      reviewerId: reviewerId('reviewer-carol'),
    })

    expect(ctx.securityMining.report(project.id)).toMatchObject({ findings: [], omittedFindings: 1 })
    await dispose()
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
    const reader = await run.ctx.securityMining.snapshotReader(snapshot.id)
    if (reader === undefined) throw new Error('expected captured snapshot reader')
    expect(new TextDecoder().decode(await reader.read('main.c'))).toBe('int main(void) { return 0; }\n')
    await expect(reader.read('../main.c')).rejects.toMatchObject({
      name: 'MiningError',
      code: 'MINING_SNAPSHOT_INTEGRITY_FAILED',
    })
    await expect(run.ctx.securityMining.snapshotReader(snapshotId('missing-snapshot'))).resolves.toBeUndefined()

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
      operationId: operationId('fixture-dynamic-validation'),
      projectId: project.id,
      validatorId: id,
      subject: {
        findingKind: 'command-injection',
        hypothesis: 'A crafted value reaches a shell command.',
        locations: [{ path: 'audit.c', line: 1 }],
      },
    })

    expect(result).toMatchObject({
      projectId: project.id,
      validatorId: id,
      snapshotId: project.snapshotId,
      state: {
        kind: 'completed',
        result: {
          kind: 'confirmed',
          evidence: {
            kind: 'dynamic-confirmation',
            environment: 'fixture subprocess world',
            reproduction: ['run the isolated fixture'],
            artifactRefs: ['artifact://fixture/dynamic-validation'],
          },
        },
      },
    })
    if (result.state.kind !== 'completed' || result.state.result.kind !== 'confirmed') {
      throw new Error('expected confirmed dynamic validation')
    }
    expect(result.state.result.evidence.producerRunId).toBe(result.id)
    await expect(ctx.securityMining.proposeFinding({
      operationId: operationId('dynamic-validator-finding'),
      projectId: project.id,
      kind: 'command-injection',
      severity: 'critical',
      title: 'Fixture command injection',
      summary: 'The registered validator reproduced the hypothesized command flow.',
      locations: [{ path: 'audit.c', line: 1 }],
      evidence: result.state.result.evidence,
    })).resolves.toMatchObject({ disposition: { kind: 'awaiting-machine-review' } })
    expect((await readdir(snapshotRoot)).filter(name => name.startsWith('.analysis-'))).toEqual([])

    await dispose()
    expect(ctx.securityMining.dynamicValidators()).toEqual([])
    await expect(ctx.securityMining.runDynamicValidation({
      operationId: operationId('disposed-dynamic-validation'),
      projectId: project.id,
      validatorId: id,
      subject: { findingKind: 'command-injection', hypothesis: 'retry', locations: [] },
    })).resolves.toMatchObject({ state: { kind: 'failed', code: 'MINING_VALIDATOR_NOT_FOUND' } })
  })

  it('bounds dynamic-validation standard input and removes the verified copy after refusal', async () => {
    const { ctx, snapshotRoot } = await harness(new MemoryMediaPool(), { validationInputBytes: 4 })
    const project = await validatingProject(ctx, 'dynamic-input-limit')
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
      operationId: operationId('input-limit-validation'),
      projectId: project.id,
      validatorId: id,
      subject: { findingKind: 'remote-denial-of-service', hypothesis: 'large input', locations: [] },
    })).resolves.toMatchObject({ state: { kind: 'failed', code: 'MINING_VALIDATION_INPUT_LIMIT' } })
    expect((await readdir(snapshotRoot)).filter(name => name.startsWith('.analysis-'))).toEqual([])
    await dispose()
  })

  it('reviews findings concurrently within the configured limit and contains per-finding worker failures', async () => {
    const { ctx } = await harness(new MemoryMediaPool(), { reviewConcurrency: 4 })
    let project = await validatingProject(ctx, 'parallel-review')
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
          kind: 'complete-static-proof',
          producerRunId: machineRunId(`parallel-review-producer-${index}`),
          entryPoint: { path: 'audit.c', line: index + 1 },
          dangerousOperation: { path: 'audit.c', line: index + 2 },
          trace: [
            { location: { path: 'audit.c', line: index + 1 }, fact: 'untrusted index enters the function' },
            { location: { path: 'audit.c', line: index + 2 }, fact: 'the index reaches an unchecked access' },
          ],
          requiredPreconditions: ['the fixture input is attacker controlled'],
          eliminatedAlternatives: ['no dominating bounds check is present'],
        },
      }))
    }
    project = await ctx.securityMining.completeValidation({
      operationId: operationId('lock-parallel-review'),
      projectId: project.id,
      expectedRevision: project.revision,
    })
    const id = reviewWorkerId('fixture-review-worker')
    const fourStarted = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let active = 0
    let maximumActive = 0
    let started = 0
    const adapter: MiningReviewWorkerAdapter = {
      id,
      title: 'Fixture review worker',
      review: async ({ finding, snapshot, snapshotReader }) => {
        expect(snapshot).not.toHaveProperty('directory')
        expect(new TextDecoder().decode(await snapshotReader.read('audit.c'))).toContain('audit_fixture')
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
      operationId: operationId('parallel-review-batch'),
      projectId: project.id,
      workerId: id,
      findingIds: findings.map(finding => finding.id),
    })
    await fourStarted.promise
    expect(maximumActive).toBe(4)
    release.resolve(undefined)
    const batch = await pending

    if (batch.state.kind !== 'completed') throw new Error('expected a completed review batch')
    expect(batch.state.results.map(result => result.kind)).toEqual([
      'reviewed', 'failed', 'reviewed', 'reviewed', 'reviewed', 'reviewed',
    ])
    expect(batch.state.results[1]).toMatchObject({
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
    for (const result of batch.state.results) {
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
    const project = await projectForSnapshot(ctx, 'gcc-major', { source: snapshot.source, snapshot })
    const request = {
      operationId: operationId('gcc-major-leads'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'clang-major', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-major-leads'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'missing-analyzer', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('missing-analyzer'),
      projectId: project.id,
      snapshotId: snapshot.id,
      analyzerId: brandString<MiningAnalyzerId>('missing-analyzer'),
    })

    expect(run.state).toMatchObject({ kind: 'failed', code: 'MINING_ANALYZER_NOT_FOUND' })
    expect(ctx.securityMining.analyzerRuns(snapshot.id)).toEqual([run])
    await expect(ctx.securityMining.runAnalyzer({
      operationId: operationId('missing-analyzer'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'gcc-limit', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('gcc-limit'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'clang-limit', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-limit'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'clang-empty', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('clang-no-translation-units'),
      projectId: project.id,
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
    const project = await projectForSnapshot(ctx, 'gcc-empty', { source: snapshot.source, snapshot })

    const run = await ctx.securityMining.runAnalyzer({
      operationId: operationId('gcc-no-translation-units'),
      projectId: project.id,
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
