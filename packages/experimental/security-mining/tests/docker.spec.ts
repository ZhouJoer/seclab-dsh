/** Opt-in durable analyzer runs in operator-preloaded OCI images. @module */
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { expect, it, onTestFinished } from 'vitest'
import SecurityMining, {
  CLANG_STATIC_ANALYZER_ID,
  CPPCHECK_ANALYZER_ID,
  GCC_FANALYZER_ID,
  type Config,
  type MiningOperationId,
  type MiningProjectId,
  type MiningSnapshotId,
} from '../src/index.ts'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const gccImage = process.env.DSH_SECURITY_MINING_GCC_IMAGE
const clangImage = process.env.DSH_SECURITY_MINING_CLANG_IMAGE
const cppcheckImage = process.env.DSH_SECURITY_MINING_CPPCHECK_IMAGE

it.skipIf(!gccImage)('runs the durable GCC analyzer through an isolated container launcher', async ({ signal }) => {
  if (!gccImage) throw new Error('Select an existing fixed-digest GCC image')
  const harness = await dockerHarness({
    gccCommand: 'docker',
    gccLauncherArguments: dockerLauncher(gccImage, 'gcc'),
  })
  await writeUafFixture(harness.source)
  const snapshot = await harness.ctx.securityMining.captureSnapshot({
    source: { kind: 'local-directory', path: harness.source },
  })
  const projectId = await bindProject(harness.ctx, harness.source, snapshot.id, 'docker-gcc')
  const run = await harness.ctx.securityMining.runAnalyzer({
    operationId: operationId('docker-gcc-use-after-free'),
    projectId,
    snapshotId: snapshot.id,
    analyzerId: GCC_FANALYZER_ID,
    signal,
  })

  expect(run.state.kind).toBe('completed')
  if (run.state.kind !== 'completed') throw new Error(`GCC analyzer did not complete: ${run.state.kind}`)
  expect(run.state.inspection.analyzerVersion).toContain('gcc')
  expect(run.state.inspection.leads).toHaveLength(1)
  const gccLead = run.state.inspection.leads[0]
  expect(gccLead).toMatchObject({ kind: 'use-after-free', checkerId: '-Wanalyzer-use-after-free' })
  expect(gccLead?.locations.map(location => ({ path: location.path, line: location.line }))).toEqual([
    { path: 'use-after-free.c', line: 4 },
    { path: 'use-after-free.c', line: 5 },
    { path: 'use-after-free.c', line: 6 },
  ])
  await expectAnalysisCopyRemoved(harness.snapshotRoot)
}, 120_000)

it.skipIf(!clangImage)('runs the durable Clang analyzer through an isolated container launcher', async ({ signal }) => {
  if (!clangImage) throw new Error('Select an existing fixed-digest Clang image')
  const harness = await dockerHarness({
    clangCommand: 'docker',
    clangLauncherArguments: dockerLauncher(clangImage, 'clang'),
    clangReportedSourceRoot: '/workspace',
  })
  await writeUafFixture(harness.source)
  await writeOutOfBoundsFixture(harness.source)
  const snapshot = await harness.ctx.securityMining.captureSnapshot({
    source: { kind: 'local-directory', path: harness.source },
  })
  const projectId = await bindProject(harness.ctx, harness.source, snapshot.id, 'docker-clang')
  const run = await harness.ctx.securityMining.runAnalyzer({
    operationId: operationId('docker-clang-use-after-free'),
    projectId,
    snapshotId: snapshot.id,
    analyzerId: CLANG_STATIC_ANALYZER_ID,
    signal,
  })

  expect(run.state.kind).toBe('completed')
  if (run.state.kind !== 'completed') throw new Error(`Clang analyzer did not complete: ${run.state.kind}`)
  expect(run.state.inspection.analyzerVersion).toContain('clang version')
  expect(run.state.inspection.leads).toHaveLength(2)
  const outOfBounds = run.state.inspection.leads.find(lead => lead.kind === 'out-of-bounds')
  expect(outOfBounds).toMatchObject({ checkerId: 'security.ArrayBound' })
  expect(outOfBounds?.locations.map(location => ({ path: location.path, line: location.line })))
    .toContainEqual({ path: 'out-of-bounds.c', line: 3 })
  const useAfterFree = run.state.inspection.leads.find(lead => lead.kind === 'use-after-free')
  expect(useAfterFree).toMatchObject({ checkerId: 'unix.Malloc' })
  expect(useAfterFree?.locations.map(location => ({ path: location.path, line: location.line }))).toEqual([
    { path: 'use-after-free.c', line: 4 },
    { path: 'use-after-free.c', line: 5 },
    { path: 'use-after-free.c', line: 6 },
  ])
  await expectAnalysisCopyRemoved(harness.snapshotRoot)
}, 120_000)

it.skipIf(!cppcheckImage)('runs the durable Cppcheck analyzer through an isolated container launcher', async ({ signal }) => {
  if (!cppcheckImage) throw new Error('Select an existing fixed-digest Cppcheck image')
  const harness = await dockerHarness({
    cppcheckCommand: 'docker',
    cppcheckLauncherArguments: dockerLauncher(cppcheckImage, 'cppcheck'),
    cppcheckReportedSourceRoot: '/workspace',
  })
  await writeUafFixture(harness.source)
  const snapshot = await harness.ctx.securityMining.captureSnapshot({
    source: { kind: 'local-directory', path: harness.source },
  })
  const projectId = await bindProject(harness.ctx, harness.source, snapshot.id, 'docker-cppcheck')
  const run = await harness.ctx.securityMining.runAnalyzer({
    operationId: operationId('docker-cppcheck-use-after-free'),
    projectId,
    snapshotId: snapshot.id,
    analyzerId: CPPCHECK_ANALYZER_ID,
    signal,
  })

  expect(run.state.kind).toBe('completed')
  if (run.state.kind !== 'completed') throw new Error(`Cppcheck analyzer did not complete: ${run.state.kind}`)
  expect(run.state.inspection.analyzerVersion).toContain('Cppcheck')
  expect(run.state.inspection.leads).toContainEqual(expect.objectContaining({
    kind: 'use-after-free',
    checkerId: 'deallocuse',
  }))
  await expectAnalysisCopyRemoved(harness.snapshotRoot)
}, 120_000)

interface DockerHarness {
  readonly ctx: Context
  readonly source: string
  readonly snapshotRoot: string
}

async function bindProject(
  ctx: Context,
  source: string,
  snapshotId: MiningSnapshotId,
  suffix: string,
): Promise<MiningProjectId> {
  let project = await ctx.securityMining.createProject({
    operationId: operationId(`create-${suffix}`),
    title: `Container analyzer ${suffix}`,
    source: { kind: 'local-directory', path: source },
  })
  project = await ctx.securityMining.startAcquisition({
    operationId: operationId(`start-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
  })
  project = await ctx.securityMining.completeAcquisition({
    operationId: operationId(`bind-${suffix}`),
    projectId: project.id,
    expectedRevision: project.revision,
    snapshotId,
  })
  return project.id
}

async function dockerHarness(overrides: Partial<Config>): Promise<DockerHarness> {
  const localRoot = join(process.cwd(), '.dsh')
  await mkdir(localRoot, { recursive: true })
  const root = await mkdtemp(join(localRoot, 'security-mining-docker-e2e-'))
  const source = join(root, 'source')
  const snapshotRoot = join(root, 'snapshots')
  await mkdir(source)
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Storage)
  await ctx.plugin(LocalSubprocess)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const config: Config = {
    snapshotRoot,
    allowedGitHosts: [],
    maxFiles: 100,
    maxTotalBytes: 1_000_000,
    maxFileBytes: 100_000,
    gitCommand: 'git',
    gitTimeoutMs: 10_000,
    pythonCommand: 'python',
    analyzerTimeoutMs: 10_000,
    cppcheckCommand: 'cppcheck',
    cppcheckLauncherArguments: [],
    cppcheckArguments: [],
    cppcheckTimeoutMs: 30_000,
    cppcheckReportedSourceRoot: '',
    gccCommand: 'gcc',
    gccLauncherArguments: [],
    gccArguments: [],
    gccTimeoutMs: 30_000,
    gccMaxTranslationUnits: 10,
    clangCommand: 'clang',
    clangLauncherArguments: [],
    clangArguments: [],
    clangTimeoutMs: 30_000,
    clangMaxTranslationUnits: 10,
    clangReportedSourceRoot: '',
    processOutputBytes: 1_000_000,
    processGraceMs: 2_000,
    validationInputBytes: 262_144,
    reviewConcurrency: 4,
    ...overrides,
  }
  const fiber = ctx.plugin(SecurityMining, config)
  await fiber.await()
  return { ctx, source, snapshotRoot }
}

function dockerLauncher(image: string, analyzer: string): string[] {
  return [
    'run', '--rm', '--pull=never', '--platform=linux/amd64', '--network=none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1g', '--cpus=2',
    '--user', '65534:65534', '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m,mode=1777',
    '--volume', '.:/workspace', '--workdir', '/workspace', '--init', '--entrypoint', 'timeout', image,
    '--signal=TERM', '--kill-after=2s', '25s', analyzer,
  ]
}

async function writeUafFixture(source: string): Promise<void> {
  await writeFile(join(source, 'use-after-free.c'), [
    '#include <stdlib.h>',
    '',
    'void write_after_free(void) {',
    '  int *value = malloc(sizeof(*value));',
    '  free(value);',
    '  *value = 7;',
    '}',
    '',
  ].join('\n'))
}

async function writeOutOfBoundsFixture(source: string): Promise<void> {
  await writeFile(join(source, 'out-of-bounds.c'), [
    'int read_out_of_bounds(int index) {',
    '  int values[2] = {1, 2};',
    '  if (index == 3) return values[index];',
    '  return 0;',
    '}',
    '',
  ].join('\n'))
}

async function expectAnalysisCopyRemoved(snapshotRoot: string): Promise<void> {
  expect((await readdir(snapshotRoot)).some(name => name.startsWith('.analysis-'))).toBe(false)
}

function operationId(value: string): MiningOperationId {
  return brandString<MiningOperationId>(value)
}
