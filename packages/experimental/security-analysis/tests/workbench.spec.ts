/** Real storage and provider effects for project authority and execution recovery. @module */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, mkdir, symlink, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { defineDomain, domainTable, DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { describe, it, expect, onTestFinished, vi } from 'vitest'
import { openSecurityJournal } from '../src/workbench/journal.ts'
import { CheckpointQuoteError } from '../src/citations.ts'
import { commandReceipt } from '../src/workbench/model-view.ts'
import { sourceManifestSchema } from '../src/workbench/source.ts'
import { ArtifactStore } from '../src/workbench/artifacts.ts'
import { SecurityActivityStore } from '../src/workbench/activity.ts'
import { SecurityController } from '../src/workbench/controller.ts'
import type { SecurityEnvironment } from '../src/workbench/providers.ts'
import { BinaryProvider } from '../src/workbench/binary.ts'
import type { SecurityCommand } from '../src/workbench/controller.ts'
import type { AnalysisOperation, WorkbenchView } from '../src/workbench/model.ts'
import { checkpointSchema, engagementSchema, taskCompletionSchema } from '../src/workbench/model.ts'
import { findingHash } from '../src/workbench/assessment.ts'
import { bindDelegatedChild } from './delegation-fixture.ts'
import { refineKnowledge, refinementSchema } from '../src/workbench/knowledge.ts'
import { removeLegacySearchIndex, searchRecords } from '../src/workbench/search.ts'
import { openTaskSettings } from '../src/task-settings.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { renderMiningProcessDocuments } from '../src/mining-process.ts'
import { z } from 'zod'
import { analysisModuleIdSchema } from '../src/analysis-modules.ts'
import { analysisStepIdSchema, analysisTaskIdSchema } from '../src/task-definitions.ts'
import type { AnalysisProvider } from '../src/workbench/providers.ts'

async function harness(citationReader?: ConstructorParameters<typeof SecurityController>[6],
  selfApprove = false, objective = 'Inspect an owned sample') {
  const root = await mkdtemp(join(tmpdir(), 'dsh-security-workbench-'))
  const ctx = new Context()
  const backend = new JsonStorageBackend(root)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('test', backend)
  const facility = new DomainFacility(ctx, { backend: 'test' })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const journal = await openSecurityJournal(ctx)
  const artifacts = new ArtifactStore(root, 65536)
  const controller = new SecurityController(journal, artifacts, {
    taskContextMaxBytes: 4096,
    importRoots: [root],
    environments: [{ id: 'local', kind: 'local', label: 'Lab', cwd: root, tools: [] },
      { id: 'kali', kind: 'docker', label: 'Kali', cwd: root,
        externalContainer: { name: 'kali-linux', workdir: '/workspace' },
        tools: [{ id: 'docker', command: 'docker', versionArgs: ['--version'], source: 'Host' }] }],
    maxDurationMs: 1000,
    maxOutputBytes: 32768,
    approvalTtlMs: 60000,
    sessionSelfApprove: selfApprove,
    maxArtifactBytes: 65536,
    maxDerivedAssets: 10,
    reportMaxFindings: 5,
  }, undefined, undefined, undefined, citationReader)

  onTestFinished(async () => {
    await controller.dispose()
    await facility.closeAll()
    await backend.close()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const send = (action: SecurityCommand['action'], operator = false, session = 'parent') =>
    controller.command(
      session,
      { operationId: randomUUID(), expectedRevision: journal.view().revision, action },
      operator,
    )
  await send(
    { kind: 'create', title: 'Lab', objective, moduleSelection: { mode: 'manual', modules: ['reverse.android', 'reverse.native', 'web', 'iot'], reason: 'Provider lifecycle fixture' }, environmentIds: ['local'], maxAttempts: 3 },
    true,
  )
  const path = join(root, 'sample.exe')
  await writeFile(path, Buffer.from('MZ owned fixture'))
  await send({ kind: 'import', path, label: 'sample' })
  const sample = controller.view('parent').records.find(item => item.kind === 'asset')!
  if (sample.kind !== 'asset') throw new Error('Fixture failed to import')
  return { root, ctx, journal, controller, artifacts, send, assetId: sample.value.id }
}

async function completionFixture(objective?: string) {
  const fixture = await harness(undefined, false, objective)
  fixture.controller.providers.register(new BinaryProvider())
  const evidence = await fixture.controller.observe('parent', { provider: 'binary', operation: 'hex',
    assetId: fixture.assetId, environmentId: 'local', parameters: {}, impact: 'observe' }, 'outcome-evidence', new AbortController().signal)
  if (evidence.kind !== 'evidence') throw new Error('Missing outcome evidence')
  const action: SecurityCommand['action'] = { kind: 'complete-task', results: [
    { title: '四阶段输入', result: 'first / second / third / fourth', evidenceIds: [evidence.value.id] },
    { title: '最终 flag', result: 'owned-fixture@example.test', evidenceIds: [evidence.value.id] },
  ], limitations: '仅离线复现，未在 Android 设备运行。' }
  return { ...fixture, action }
}

it('reads the released v1 workbench domain, stamps v2 on mutation and refuses an older writer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-security-workbench-v1-'))
  await copyFile(new URL('./fixtures/security-workbench-v1.json', import.meta.url), join(root, 'security_workbench.json'))
  const ctx = new Context()
  const backend = new JsonStorageBackend(root)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('test', backend)
  const facility = new DomainFacility(ctx, { backend: 'test' })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  onTestFinished(async () => {
    await facility.closeAll(); await backend.close(); await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const journal = await openSecurityJournal(ctx)
  expect(journal.view()).toEqual({ revision: 0, records: [] })
  await journal.commit('v2-first-write', undefined, { title: 'Fixture' }, () => [{ kind: 'engagement', value: engagementSchema.parse({
    id: 'fixture-project', title: 'Fixture', objective: '', environmentIds: [], stopped: false, maxAttempts: 1,
  }) }])
  await journal.close()
  const stored = JSON.parse(await readFile(join(root, 'security_workbench.json'), 'utf8')) as {
    unit: { version: number }
  }
  expect(stored.unit.version).toBe(2)
  await expect(ctx.storageDomain.open(defineDomain({ name: 'security_workbench', version: 1,
    tables: { commits: domainTable(z.json()) } }))).rejects.toMatchObject({ code: 'version-mismatch' })
})

it('admits a plugin analysis step only through the standard evidence record', async () => {
  const { controller, send, assetId } = await harness()
  const moduleId = analysisModuleIdSchema.parse('fixture.archive')
  const taskId = analysisTaskIdSchema.parse('fixture.audit')
  const stepId = analysisStepIdSchema.parse('unpack')
  const disposeModule = controller.analysisModules.register({
    id: moduleId, version: '1', description: 'Fixture archive analysis.', entrySkill: 'fixture-archive',
    skills: ['fixture-archive'], tools: [], modelTools: ['fixture_unpack'], scripts: [],
    providerOperations: [{ provider: 'fixture-archive', operations: ['unpack'] }], dependencies: [], status: 'active',
    ui: { label: 'Fixture archive', description: 'Inspect fixture archives.' },
  })
  const disposeTask = controller.taskDefinitions.register({
    id: taskId, version: '1', description: 'Fixture archive audit.', prompt: 'Unpack the fixture.',
    roles: ['coordinator'], defaultFor: [], moduleIds: [moduleId], tools: ['fixture_unpack'],
    inputSchema: z.json(), outputSchema: z.json(), completion: { kind: 'all-evidence-steps' }, status: 'active',
    steps: [{ id: stepId, title: 'Unpack', description: 'Unpack the fixture.', roles: ['coordinator'],
      moduleIds: [moduleId], tools: ['fixture_unpack'], execution: {
        inputSchema: z.object({ path: z.string() }).strict(),
        outputSchema: z.object({ summary: z.string() }).strict(),
        operation: (input, target) => ({ provider: 'fixture-archive', operation: 'unpack',
          assetId: target.assetId, environmentId: target.environmentId, parameters: input, impact: 'observe' }),
        evidenceAdapter: (output, result) => ({ ...result,
          summary: typeof output === 'object' && output !== null && !Array.isArray(output)
            && typeof output.summary === 'string' ? output.summary : result.summary,
          observationKind: 'implementation' }),
      } }],
  })
  const provider: AnalysisProvider = {
    id: 'fixture-archive', operations: ['unpack'],
    resolve: request => request,
    async run() {
      return { bytes: Buffer.from(JSON.stringify({ summary: 'Archive unpacked' })), mediaType: 'application/json',
        summary: 'raw fixture output', incomplete: false, toolVersion: 'fixture-1' }
    },
  }
  const disposeProvider = controller.providers.register(provider)
  await send({ kind: 'modules', selection: { mode: 'manual', modules: [moduleId], reason: 'fixture task' } }, true)
  const record = await controller.observeAnalysisStep('parent', { taskId, stepId, assetId,
    environmentId: 'local', input: { path: 'sample.exe' } }, 'fixture-step', new AbortController().signal)
  expect(record).toMatchObject({ kind: 'evidence', value: { title: 'Unpack', summary: 'Archive unpacked',
    provider: 'fixture-archive', operation: 'unpack', incomplete: false } })
  expect(controller.view('parent').records.filter(item => ['finding', 'review', 'report'].includes(item.kind))).toEqual([])
  disposeTask(); disposeModule(); disposeProvider()
  expect(controller.taskDefinitions.list().some(task => task.id === taskId)).toBe(false)
  expect(controller.analysisModules.list().some(module => module.id === moduleId)).toBe(false)
})

it('retains canonical mining intake and registers both source variants as workspace assets', async () => {
  const { controller, root } = await harness()
  const source = join(root, 'cases', 'libssh', 'vulnerable')
  const fixed = join(root, 'cases', 'libssh', 'fixed')
  await Promise.all([mkdir(source, { recursive: true }), mkdir(fixed, { recursive: true })])
  const sessionId = SessionId('mining-intake')
  await controller.createWorkspaceTask(sessionId, 'create-mining-intake', source, {
    title: 'libssh audit', environmentIds: ['local', 'kali'], mining: {
      preflight: { version: 1, environmentId: 'kali', environmentRoot: root,
        source: { path: source, kind: 'directory', insideEnvironment: true },
        fixReference: { path: fixed, kind: 'directory', insideEnvironment: true },
        validationMode: 'all-variants', broadEnvironmentRoot: false,
        requiresStaticOnlyConfirmation: false, requiresNoDifferentialConfirmation: false },
      confirmations: { staticOnly: false, noDifferential: false },
    },
  }, async () => ({ maxAttempts: 3,
    moduleSelection: { mode: 'manual', modules: ['mining'], reason: 'Mining intake' } }))
  const view = controller.view(sessionId)
  const project = view.records.find(item => item.kind === 'engagement')
  if (project?.kind !== 'engagement') throw new Error('Missing mining engagement')
  const workspaces = view.records.flatMap(item => item.kind === 'asset' && 'kind' in item.value
    && item.value.kind === 'workspace' ? [item.value] : [])
  expect(workspaces.map(item => item.root).sort()).toEqual([fixed, source].sort())
  expect(project.value.mining).toMatchObject({ version: 1, environmentId: 'kali', environmentRoot: root,
    validationMode: 'all-variants', source: { path: source }, fixReference: { path: fixed } })
  expect(typeof project.value.mining?.source.assetId).toBe('string')
  expect(typeof project.value.mining?.fixReference?.assetId).toBe('string')
  expect(workspaces.map(item => item.id)).toEqual(expect.arrayContaining([
    project.value.mining!.source.assetId, project.value.mining!.fixReference!.assetId,
  ]))
})

it('registers a mining patch lead as an immutable readable source asset', async () => {
  const { controller, artifacts, root } = await harness()
  const source = join(root, 'patch-case', 'vulnerable')
  const patch = join(root, 'patch-case', 'fix.patch')
  await mkdir(source, { recursive: true })
  await writeFile(patch, 'diff --git a/src/api.c b/src/api.c\n')
  const sessionId = SessionId('mining-patch-intake')
  await controller.createWorkspaceTask(sessionId, 'create-mining-patch-intake', source, {
    title: 'Patch-guided audit', environmentIds: ['local', 'kali'], mining: {
      preflight: { version: 1, environmentId: 'kali', environmentRoot: source,
        source: { path: source, kind: 'directory', insideEnvironment: true },
        fixReference: { path: patch, kind: 'file', insideEnvironment: false },
        validationMode: 'primary-only', broadEnvironmentRoot: false,
        requiresStaticOnlyConfirmation: false, requiresNoDifferentialConfirmation: false },
      confirmations: { staticOnly: false, noDifferential: false },
    },
  }, async () => ({ maxAttempts: 3,
    moduleSelection: { mode: 'manual', modules: ['mining'], reason: 'Patch-guided intake' } }))
  const view = controller.view(sessionId)
  const project = view.records.find(item => item.kind === 'engagement')
  if (project?.kind !== 'engagement') throw new Error('Missing patch-guided engagement')
  const patchAsset = view.records.find(item => item.kind === 'asset'
    && item.value.id === project.value.mining?.fixReference?.assetId)
  if (patchAsset?.kind !== 'asset' || !('kind' in patchAsset.value) || patchAsset.value.kind !== 'source')
    throw new Error('Missing patch source asset')
  const manifest = sourceManifestSchema.parse(JSON.parse((await artifacts.read(patchAsset.value.artifact)).toString('utf8')))
  expect(manifest.files).toMatchObject([{ path: 'fix.patch' }])
})

it('keeps analyzer, queue and completion state authoritative for mining projections', async () => {
  const fixture = await completionFixture('Audit this C source for a vulnerability')
  const { controller, journal, send, assetId, action, root } = fixture
  await send({ kind: 'modules', selection: { mode: 'manual', modules: ['mining'], reason: 'Source audit' } }, true)
  const before = journal.view()
  const project = before.records.find(item => item.kind === 'engagement')
  if (project?.kind !== 'engagement') throw new Error('Missing project')
  await journal.commit('mining-intake-fixture', before.revision, {}, () => [{ kind: 'engagement', value: {
    ...project.value, mining: { version: 1, environmentId: 'mining', environmentRoot: root,
      source: { path: root, kind: 'directory', insideEnvironment: false, assetId },
      validationMode: 'none', confirmations: { staticOnly: true, noDifferential: false } },
  } }])
  await expect(send(action)).rejects.toMatchObject({ code: 'MINING_PROCESS_INCOMPLETE' })
  await send({ kind: 'template', assetId })
  const stages = controller.view('parent').records.flatMap(item => item.kind === 'check'
    && item.value.mining?.kind === 'stage' ? [item.value] : [])
  const stage = (name: 'environment' | 'queue' | 'triage' | 'validation') => {
    const found = stages.find(item => item.mining?.kind === 'stage' && item.mining.stage === name)
    if (!found) throw new Error('Missing mining stage ' + name)
    return found
  }
  await controller.updateMiningProcess('parent', 'mining-stage-note', {
    kind: 'stage-note', checkId: stage('environment').id, summary: 'CMake C library; Cppcheck selected.',
    languageFamilies: ['c-cpp'] }, new AbortController().signal)
  await controller.updateMiningProcess('parent', 'mining-analyzer-register', {
    kind: 'register-analyzer', checkId: stage('environment').id, tool: 'cppcheck',
    configuration: 'Project include paths and defines' }, new AbortController().signal)
  const analyzer = controller.view('parent').records.find(item => item.kind === 'check'
    && item.value.mining?.kind === 'analyzer')
  if (analyzer?.kind !== 'check') throw new Error('Missing analyzer check')
  await controller.updateMiningProcess('parent', 'mining-analyzer-result', {
    kind: 'record-analyzer', checkId: analyzer.value.id, outcome: 'unavailable',
    detail: 'The static-only task cannot start the configured container.' }, new AbortController().signal)
  const evidenceIds = action.results[0]!.evidenceIds
  await send({ kind: 'finish', checkId: stage('environment').id, evidenceIds, rationale: 'Environment characterized' })
  await controller.updateMiningProcess('parent', 'mining-queue-register-parser', { kind: 'register-queue',
    checkId: stage('queue').id, items: [{ key: 'parser', category: 'general', entryPoint: 'packet parser',
      untrustedInput: 'network bytes', sensitiveOperation: 'offset read', exposure: 'remote', complexity: 'stateful',
      source: 'src/parser.c', rankReason: 'remote parser', weaknessClasses: ['out-of-bounds'] }] }, new AbortController().signal)
  await expect(send({ kind: 'finish', checkId: stage('queue').id, evidenceIds, rationale: 'Queue ranked' }))
    .rejects.toMatchObject({ code: 'MINING_PROCESS_INCOMPLETE' })
  await controller.updateMiningProcess('parent', 'mining-queue-register-api-boundary', { kind: 'register-queue',
    checkId: stage('queue').id, items: [{ key: 'api-index', category: 'public-api-boundary', entryPoint: 'public index accessor',
      untrustedInput: 'caller index', sensitiveOperation: 'collection lookup', exposure: 'library API', complexity: 'low',
      source: 'src/api.c', rankReason: 'count boundary', weaknessClasses: ['off-by-one'] }] }, new AbortController().signal)
  await send({ kind: 'finish', checkId: stage('queue').id, evidenceIds, rationale: 'Queue ranked' })
  const queue = controller.view('parent').records.flatMap(item => item.kind === 'check'
    && item.value.mining?.kind === 'queue-item' ? [item.value] : [])
  await expect(controller.updateMiningProcess('parent', 'mining-queue-result-inexact', { kind: 'record-queue', checkId: queue[0]!.id,
    codeAndCallers: 'Read parser and two callers', analyzerUnavailableReason: 'Cppcheck unavailable',
    analyzerEvidenceIds: [], searchScope: 'src/parser.c and callers', conclusion: 'No surviving candidate', status: 'completed' },
  new AbortController().signal)).rejects.toMatchObject({ code: 'MINING_PROCESS_EVIDENCE_REQUIRED' })
  await controller.updateMiningProcess('parent', 'mining-queue-result-1', { kind: 'record-queue', checkId: queue[0]!.id,
    codeAndCallers: 'Read parser and two callers', analyzerUnavailableReason: 'The static-only task cannot start the configured container.',
    analyzerEvidenceIds: [], searchScope: 'src/parser.c and callers', conclusion: 'No surviving candidate', status: 'completed' }, new AbortController().signal)
  await expect(send({ kind: 'finish', checkId: stage('triage').id, evidenceIds, rationale: 'Queue audited' }))
    .rejects.toMatchObject({ code: 'MINING_PROCESS_INCOMPLETE' })
  await controller.updateMiningProcess('parent', 'mining-queue-result-2', { kind: 'record-queue', checkId: queue[1]!.id,
    codeAndCallers: 'Read accessor, count function and sibling APIs', analyzerUnavailableReason: 'The static-only task cannot start the configured container.',
    analyzerEvidenceIds: [], searchScope: 'all exported collection accessors', conclusion: 'Equal index is rejected', status: 'completed' }, new AbortController().signal)
  await send({ kind: 'finish', checkId: stage('triage').id, evidenceIds, rationale: 'Queue audited' })
  await controller.updateMiningProcess('parent', 'mining-validation-note', { kind: 'stage-note',
    checkId: stage('validation').id, summary: 'Static-only mode retained as a limitation.',
    blocker: 'Move the source under the mining environment root for runtime validation.' }, new AbortController().signal)
  await send({ kind: 'finish', checkId: stage('validation').id, evidenceIds, rationale: 'Static validation limit recorded' })
  await send(action)
  expect(controller.projects()[0]?.completion?.status).toBe('saved')
  const documents = renderMiningProcessDocuments(controller.view('parent'), project.value.id)
  expect(documents['queue.md']).toContain('public-api-boundary')
  expect(documents['triage.md']).toContain('Read accessor, count function and sibling APIs')
  expect(documents['validation.md']).toContain('Static-only mode retained as a limitation.')
})

it('keeps a Cppcheck analyzer open until a configuration error is rerun', async () => {
  const { controller, send, assetId, root } = await completionFixture('Audit this C source for a vulnerability')
  await send({ kind: 'modules', selection: { mode: 'manual', modules: ['mining'], reason: 'Source audit' } }, true)
  await send({ kind: 'template', assetId })
  const environment = controller.view('parent').records.find(item => item.kind === 'check'
    && item.value.mining?.kind === 'stage' && item.value.mining.stage === 'environment')
  if (environment?.kind !== 'check') throw new Error('Missing mining environment stage')
  await controller.updateMiningProcess('parent', 'cppcheck-register', { kind: 'register-analyzer',
    checkId: environment.value.id, tool: 'cppcheck', configuration: 'Project include paths' },
  new AbortController().signal)
  const analyzer = controller.view('parent').records.find(item => item.kind === 'check'
    && item.value.mining?.kind === 'analyzer')
  if (analyzer?.kind !== 'check') throw new Error('Missing analyzer check')
  let report = '{"stderr":"<error id=\\"missingInclude\\"/>"}'
  controller.providers.register({ id: 'mining', operations: ['build'], resolve: value => value,
    run: async () => ({ bytes: Buffer.from(report), mediaType: 'application/json', summary: 'Cppcheck report',
      incomplete: false, toolVersion: 'fixture' }) })
  const executeAnalyzer = async (operationId: string) => {
    await send({ kind: 'plan', checkId: analyzer.value.id, operation: { provider: 'mining', operation: 'build',
      environmentId: 'local', assetId, impact: 'analysis-write', parameters: { sourceDir: root,
        buildTag: operationId, steps: [{ tool: 'cppcheck', args: ['--xml', '--xml-version=2', root] }] } },
    hypothesis: 'Cppcheck analyzes the source', expectedObservation: 'One XML report', impact: 'Build root only',
    cleanup: 'Remove the isolated build root', durationMs: 1000 })
    const plan = controller.view('parent').records.filter(item => item.kind === 'plan').at(-1)
    if (plan?.kind !== 'plan') throw new Error('Missing analyzer plan')
    await send({ kind: 'approve', planId: plan.value.id }, true)
    await controller.execute('parent', plan.value.id, operationId, controller.view('parent').revision,
      operationId + '-call', new AbortController().signal)
    const evidence = controller.view('parent').records.find(item => item.kind === 'evidence'
      && item.value.planId === plan.value.id)
    if (evidence?.kind !== 'evidence') throw new Error('Missing analyzer evidence')
    return evidence.value.id
  }
  const configurationEvidence = await executeAnalyzer('cppcheck-unconfigured')
  await expect(controller.updateMiningProcess('parent', 'cppcheck-usable-too-early', { kind: 'record-analyzer',
    checkId: analyzer.value.id, outcome: 'usable', evidenceId: configurationEvidence, detail: 'Initial report' },
  new AbortController().signal)).rejects.toMatchObject({ code: 'CPPCHECK_CONFIGURATION_ERROR' })
  await controller.updateMiningProcess('parent', 'cppcheck-configuration-error', { kind: 'record-analyzer',
    checkId: analyzer.value.id, outcome: 'configuration-error', evidenceId: configurationEvidence,
    detail: 'Generate compile_commands.json and rerun' }, new AbortController().signal)
  expect(controller.view('parent').records.find(item => item.kind === 'check' && item.value.id === analyzer.value.id))
    .toMatchObject({ value: { status: 'planned' } })
  expect(renderMiningProcessDocuments(controller.view('parent'), controller.projects()[0]!.id)['environment.md'])
    .toContain('| configuration-error |')
  const configurationPlanId = 'cppcheck-configuration-setup'
  await send({ kind: 'plan', checkId: analyzer.value.id, operation: { provider: 'mining', operation: 'build',
    environmentId: 'local', assetId, impact: 'analysis-write', parameters: { sourceDir: root,
      buildTag: configurationPlanId, steps: [{ tool: 'sh', args: ['-c', 'generate compile_commands.json'] }] } },
  hypothesis: 'Project configuration becomes available', expectedObservation: 'Configuration is generated',
  impact: 'Build root only', cleanup: 'Remove the isolated build root', durationMs: 1000 })
  const configurationPlan = controller.view('parent').records.filter(item => item.kind === 'plan').at(-1)
  if (configurationPlan?.kind !== 'plan') throw new Error('Missing configuration plan')
  await send({ kind: 'approve', planId: configurationPlan.value.id }, true)
  await controller.execute('parent', configurationPlan.value.id, configurationPlanId,
    controller.view('parent').revision, configurationPlanId + '-call', new AbortController().signal)
  expect(controller.view('parent').records.find(item => item.kind === 'check' && item.value.id === analyzer.value.id))
    .toMatchObject({ value: { status: 'planned', attempts: 1 } })
  report = '{"stderr":"<results version=\\"2\\"><errors/></results>"}'
  const configuredEvidence = await executeAnalyzer('cppcheck-configured')
  await controller.updateMiningProcess('parent', 'cppcheck-usable', { kind: 'record-analyzer',
    checkId: analyzer.value.id, outcome: 'usable', evidenceId: configuredEvidence, detail: 'Configured report retained' },
  new AbortController().signal)
  const completed = controller.view('parent').records.find(item => item.kind === 'check' && item.value.id === analyzer.value.id)
  expect(completed).toMatchObject({ value: { status: 'completed', attempts: 2,
    mining: { evidenceIds: [configurationEvidence, configuredEvidence] } } })
  if (completed?.kind !== 'check' || completed.value.mining?.kind !== 'analyzer') throw new Error('Missing completed analyzer')
  expect(completed.value.mining.issue).toBeUndefined()
})

it('registers independent deliverables and revokes dependent acceptance on reopen', async () => {
  const { controller, assetId, send, action } = await completionFixture()
  const first = { key: 'totals', title: 'Totals', assetId, phase: 'assessment' as const,
    criterion: 'Compare the counted rows', required: true, dependsOn: [] as string[] }
  const second = { ...first, key: 'comparison', dependsOn: ['totals'] }
  await expect(send({ kind: 'requirements', items: [first, first] })).rejects.toThrow('unique')
  await expect(send({ kind: 'requirements', items: [{ ...first, dependsOn: ['comparison'] }, second] })).rejects.toThrow('cyclic')
  await send({ kind: 'requirements', items: [first, second, { ...first, key: 'appendix', required: false }] })
  const list = controller.projects()[0]!.requirements!.items
  const evidenceIds = action.results[0]!.evidenceIds
  const finish = (index: number) => send({ kind: 'finish', checkId: list[index]!.checkId, evidenceIds,
    rationale: 'The observed range matches', coverage: 'Only the requested range' })
  await expect(finish(1)).rejects.toThrow('dependencies')
  await expect(send(action)).rejects.toThrow('requirement key')
  const results = action.results.map((row, index) => ({ ...row, requirement: list[index]!.key }))
  await finish(0)
  await expect(send({ ...action, results })).rejects.toThrow('comparison')
  await finish(1)
  await expect(send({ ...action, results: results.slice(0, 1) })).rejects.toThrow('comparison')
  await send({ ...action, results })
  expect(controller.projects()[0]!.completion?.status).toBe('saved')
  await send({ kind: 'reopen', checkId: list[0]!.checkId, rationale: 'Input changed' })
  expect(controller.projects()[0]!.completion).toBeUndefined()
  await expect(send({ ...action, results })).rejects.toThrow('totals, comparison')
})

it('keeps checkpoint judgments and their dependents stale after reopening and saving new progress', async () => {
  const { controller, assetId, send, action, journal, ctx } = await completionFixture()
  const row = { key: 'count', title: 'Count', assetId, phase: 'assessment' as const, criterion: 'Count rows',
    required: true, dependsOn: [] as string[] }
  await send({ kind: 'requirements', items: [row, { ...row, key: 'comparison', dependsOn: ['count'] }] })
  const checkId = controller.projects()[0]!.requirements!.items[0]!.checkId
  const evidenceIds = action.results[0]!.evidenceIds
  const pass = (requirement: string) => send({ kind: 'progress', requirement, status: 'passed', summary: 'Rows counted', evidenceIds })
  const judge = async (title: string, sources: { checkpointId?: string; dependsOn?: string[]; evidenceIds?: string[] }) =>
    judgments(await send({ kind: 'judge', title, ...sources })).at(-1)!.id
  await pass('count')
  const original = await judge('The row count is final', { checkpointId: controller.checkpointId('parent') })
  const child = await judge('The index covers every row', { dependsOn: [original] })
  const grandchild = await judge('The catalogue is complete', { dependsOn: [child] })
  const independent = await judge('The title is legible', { evidenceIds })
  await pass('comparison')
  const comparison = await judge('Both totals match', { checkpointId: controller.checkpointId('parent') })
  const revision = journal.view().revision
  const reopened = await send({ kind: 'reopen', checkId, rationale: 'A page is missing' })
  expect(reopened.revision).toBe(revision + 1)
  expect(judgments(reopened).filter(item => item.status === 'stale').map(item => item.id).sort())
    .toEqual([original, child, grandchild, comparison].sort())
  await send({ kind: 'progress', requirement: 'count', status: 'working', summary: 'Checking page numbers',
    next: 'Compare the appendix', evidenceIds })
  await pass('count')
  await expect(judge('Reuse the old total', { dependsOn: [grandchild] })).rejects.toMatchObject({ code: 'INVALID_JUDGMENT' })
  const updated = await judge('The appendix adds a row', { checkpointId: controller.checkpointId('parent') })
  await journal.close()
  const restored = await openSecurityJournal(ctx)
  try {
    const rows = judgments(restored.view())
    expect(rows.filter(item => item.status === 'active').map(item => item.id).sort()).toEqual([independent, updated].sort())
    expect(rows.filter(item => item.status === 'stale')).toEqual(judgments(reopened).filter(item => item.status === 'stale'))
  } finally { await restored.close() }
})

it('retires a legacy judgment before reusing a reopened checkpoint ID', async () => {
  const { controller, assetId, send, action, journal } = await completionFixture()
  const evidenceIds = action.results[0]!.evidenceIds
  await send({ kind: 'requirements', items: [{ key: 'date', title: 'Date', assetId, phase: 'assessment',
    criterion: 'Read the imprint', required: true, dependsOn: [] }] })
  const accepted = await send({ kind: 'progress', requirement: 'date', status: 'passed', summary: 'Date recorded', evidenceIds })
  const check = accepted.records.find(item => item.kind === 'check')!.value
  const checkpointId = controller.checkpointId('parent')
  await send({ kind: 'judge', title: 'First edition', checkpointId })
  await journal.commit('legacy-reopen', undefined, {}, () => [
    { kind: 'check', value: { ...check, status: 'planned', rationale: 'Recheck printing' } },
  ])
  const changed = await send({ kind: 'progress', requirement: 'date', status: 'working',
    summary: 'Inspecting the colophon', next: 'Verify the date', evidenceIds })
  expect(controller.checkpointId('parent')).toBe(checkpointId)
  expect(judgments(changed)[0]?.status).toBe('stale')
})

it('rechecks artifacts and the active policy before saving local acceptance', async () => {
  const { controller, assetId, root, send, action } = await completionFixture()
  const row = { key: 'total', title: 'Total', assetId, phase: 'assessment' as const, criterion: 'Count all rows',
    required: true, dependsOn: [] }
  await send({ kind: 'requirements', items: [row] })
  const result = action.results[0]!
  await send({ kind: 'progress', requirement: row.key, status: 'passed', summary: 'Count recorded.', evidenceIds: result.evidenceIds })
  const finish = { ...action, results: [{ ...result, requirement: row.key, evidenceIds: [] }] }
  for (const [before, after] of [['local', 'model'], ['model', 'combined'], ['combined', 'local'], [undefined, 'local'], ['local', undefined]]) {
    controller.options.reviewMethod = vi.fn().mockReturnValueOnce(before).mockReturnValue(after)
    await expect(send(finish)).rejects.toMatchObject({ code: 'COMPLETION_REVIEW_STALE' })
  }
  controller.options.reviewMethod = () => 'local'
  await expect(send({ ...finish, limitations: 'x'.repeat(3000) })).rejects.toMatchObject({ code: 'INVALID_REQUIREMENT_RESULT' })
  const evidence = controller.view('parent').records.find(record => record.kind === 'evidence')!
  await writeFile(join(root, 'artifacts', evidence.value.artifact.sha256), 'modified after acceptance')
  await expect(send(finish)).rejects.toThrow('Artifact identity mismatch')
  expect(controller.projects()[0]?.completion).toBeUndefined()
})

it.each(['local', 'combined'] as const)('checks a single outcome against its evidence under %s review', async (method) => {
  const { controller, assetId, send, action } = await completionFixture()
  controller.options.reviewMethod = () => method
  const bytes = Buffer.from(JSON.stringify([
    { type: 'tool/call', data: { name: 'read', callId: 'missing' } },
    { type: 'tool/result', data: { message: { toolCallId: 'missing', isError: true } } },
  ]))
  const failed = await controller.captureAnalysis('parent', assetId, ['missing'], bytes, new AbortController().signal)
  if (failed.kind !== 'evidence') throw new Error('Expected a recorded call')
  const result = action.results[0]!
  const finish = (evidenceIds: string[]) => send({ ...action, results: [{ ...result, evidenceIds }] })
  await expect(finish([failed.value.id])).rejects.toMatchObject({ code: 'INSUFFICIENT_EVIDENCE' })
  expect(controller.projects()[0]?.completion).toBeUndefined()
  await finish(result.evidenceIds)
  const saved = controller.projects()[0]!.completion!
  expect(saved.limitations).toContain('已通过证据的本地校验，最终结果未自动复核。')
  expect(saved.limitations.includes('关键前提')).toBe(method === 'combined')
  expect(saved.limitations).toBe(saved.detail + '\n' + action.limitations)
  controller.options.reviewMethod = () => 'model'
  await send({ kind: 'report' })
  expect(controller.projects()[0]?.completion?.limitations).toBe(saved.limitations)
})

it('keeps accepted evidence when a coordinator retries progress, reconciliation or check creation', async () => {
  const { controller, assetId, send, action } = await completionFixture()
  const row = { key: 'rows', title: 'Rows', assetId, phase: 'assessment' as const, criterion: 'Count rows',
    required: true, dependsOn: [] }
  await send({ kind: 'requirements', items: [row] })
  const checkId = controller.projects()[0]!.requirements!.items[0]!.checkId
  const evidenceIds = action.results[0]!.evidenceIds
  const passed = { kind: 'progress' as const, requirement: row.key, status: 'passed' as const, summary: 'Rows counted', evidenceIds }
  await send(passed)
  const saved = controller.view('parent')
  const guidance = 'Reuse accepted evidence in security_complete with the original requirement key and empty evidenceIds and toolCallIds. Use reopen only to change acceptance. It also resets dependent checks.'
  const accepted = { name: 'HarnessError', code: 'REQUIREMENT_ALREADY_ACCEPTED', message: 'Requirement rows already passed. ' + guidance }
  await expect(send({ ...passed, evidenceIds: [] })).rejects.toMatchObject(accepted)
  await expect(send({ kind: 'reconcile', checkId, rationale: 'Fix references' })).rejects.toMatchObject(accepted)
  await expect(send({ kind: 'finish', checkId, rationale: 'Fix references', evidenceIds })).rejects.toMatchObject(accepted)
  await expect(send({ kind: 'check', check: { assetId, title: row.title, criterion: row.criterion, phase: row.phase,
    dependencies: [], evidenceIds: [] } })).rejects.toMatchObject({ name: 'HarnessError', code: 'DUPLICATE_REQUIREMENT_CHECK',
    message: 'This check matches a registered requirement (rows). Use security_progress for unfinished items. ' + guidance })
  expect(controller.view('parent')).toEqual(saved)
  await send({ ...action, results: [{ ...action.results[0]!, requirement: row.key, evidenceIds: [] }] })
  expect(controller.projects()[0]!.completion?.results[0]?.evidenceIds).toEqual(evidenceIds)
})

it('reports only outstanding prerequisite keys and matches checks by asset, title, criterion and dependency set', async () => {
  const { controller, assetId, send, action, root } = await completionFixture()
  const row = { key: 'rows', title: 'Rows', assetId, phase: 'assessment' as const, criterion: 'Count rows',
    required: true, dependsOn: [] as string[] }
  const compare = { ...row, key: 'compare', title: 'Compare', criterion: 'Compare row labels', dependsOn: ['rows', 'labels'] }
  await send({ kind: 'requirements', items: [row, { ...row, key: 'labels', title: 'Labels' }, compare] })
  const [rows, labels] = controller.projects()[0]!.requirements!.items
  const pass = (requirement: string, evidenceIds = action.results[0]!.evidenceIds) => send({ kind: 'progress', requirement,
    status: 'passed', summary: 'Count verified', evidenceIds })
  const waiting = (keys: string) => expect(pass('compare', [])).rejects.toMatchObject({ name: 'HarnessError',
    code: 'REQUIREMENT_DEPENDENCIES_INCOMPLETE',
    message: `Check dependencies are incomplete for compare. Use security_progress to pass ${keys} before retrying compare.` })
  await waiting('rows, labels')
  await pass('rows')
  await waiting('labels')
  await pass('labels')
  await pass('compare')
  const check = { assetId, title: compare.title, criterion: compare.criterion, phase: compare.phase,
    dependencies: [labels!.checkId, rows!.checkId], evidenceIds: [] }
  await expect(send({ kind: 'check', check })).rejects.toMatchObject({ name: 'HarnessError', code: 'DUPLICATE_REQUIREMENT_CHECK' })
  const path = join(root, 'another.txt')
  await writeFile(path, 'Another source')
  const imported = await send({ kind: 'import', path, label: 'Second source' })
  const other = imported.records.find(item => item.kind === 'asset' && item.value.id !== assetId)
  if (other?.kind !== 'asset') throw new Error('Missing second source')
  for (const patch of [{ assetId: other.value.id }, { title: 'Another comparison' }, { criterion: 'Compare row sizes' },
    { dependencies: [rows!.checkId] }]) await send({ kind: 'check', check: { ...check, ...patch } })
  expect(controller.view('parent').records.filter(item => item.kind === 'check')).toHaveLength(7)
})

it('allows independent repeated checks without a checklist', async () => {
  const { controller, assetId, send } = await harness()
  const check = { assetId, title: 'Rows', criterion: 'Count rows', phase: 'assessment' as const, dependencies: [], evidenceIds: [] }
  await send({ kind: 'check', check })
  await send({ kind: 'check', check })
  expect(controller.view('parent').records.filter(item => item.kind === 'check')).toHaveLength(2)
})

it('registers against the selected project revision while another project changes', async () => {
  const { controller, assetId, send, journal } = await harness()
  const original = controller.binding('parent')!.engagementId
  const action = { kind: 'requirements', items: [{ key: 'rows', title: 'Rows', assetId, phase: 'assessment',
    criterion: 'Count rows', required: true, dependsOn: [] }] }
  const expectedRevision = journal.view().revision
  await send({ kind: 'create', title: 'Separate', objective: 'Review labels', environmentIds: ['local'], maxAttempts: 1 }, true, 'other')
  await controller.command('parent', { operationId: 'register', expectedRevision, action })
  expect(controller.projects().find(project => project.id === original)?.requirements?.items[0]?.key).toBe('rows')
  await expect(controller.command('parent', { operationId: 'stale', expectedRevision, action })).rejects.toThrow('state changed')
  const beforeSelection = journal.view().revision
  await send({ kind: 'select', engagementId: original }, true, 'other')
  await expect(controller.command('other', { operationId: 'switched', expectedRevision: beforeSelection, action })).rejects.toThrow('state changed')
})

it('accepts explicitly cited workspace members while keeping file checks and final results in scope', async () => {
  const { controller, send, root, action } = await completionFixture()
  const session = SessionId('inventory')
  const created = await controller.createWorkspaceTask(session, 'workspace-inventory', root, { title: 'Inventory' },
    async () => ({ environmentIds: ['local'], maxAttempts: 3 }))
  const workspace = created.records.find(row => row.kind === 'asset')!.value.id
  const submit = (input: SecurityCommand['action']) => send(input, false, session)
  const imported = await submit({ kind: 'import-member', assetId: workspace, path: 'sample.exe', label: 'Member' })
  const member = imported.records.filter(row => row.kind === 'asset').find(row => row.value.id !== workspace)!.value.id
  const other = await submit({ kind: 'import', path: join(root, 'sample.exe'), label: 'Separate import' })
  const separate = other.records.filter(row => row.kind === 'asset').find(row => row.value.label === 'Separate import')!.value.id
  const observe = async (assetId: string, callId: string) => {
    const row = await controller.observe(session, { provider: 'binary', operation: 'hex', assetId, environmentId: 'local',
      parameters: {}, impact: 'observe' }, callId, new AbortController().signal)
    if (row.kind !== 'evidence') throw new Error('Missing observation')
    return row.value.id
  }
  const fileId = await observe(member, 'read-member')
  const otherId = await observe(separate, 'read-separate')
  const row = { key: 'inventory', title: 'Inventory', assetId: workspace, phase: 'assessment' as const,
    criterion: 'List entries', required: true, dependsOn: [] as string[] }
  await submit({ kind: 'requirements', items: [row, { ...row, key: 'file', assetId: separate, required: false }] })
  const progress = { kind: 'progress' as const, requirement: row.key, status: 'working' as const,
    summary: 'Listed the file', next: 'Compare the saved entry', evidenceIds: [fileId] }
  await expect(submit({ ...progress, evidenceIds: action.results[0]!.evidenceIds })).rejects.toThrow('foreign')
  await expect(submit({ ...progress, evidenceIds: [otherId] })).rejects.toThrow('another asset')
  await expect(submit({ ...progress, requirement: 'file' })).rejects.toThrow('another asset')
  await submit(progress)
  const accepted = await submit({ ...progress, status: 'passed', evidenceIds: [], citations: [{ kind: 'tool', callId: 'read-member' }] })
  expect(accepted.records.filter(entry => entry.kind === 'evidence')).toHaveLength(2)
  expect(accepted.records.find(entry => entry.kind === 'check' && entry.value.status === 'completed')?.value)
    .toMatchObject({ evidenceIds: [fileId] })
  const complete = (evidenceIds: string[]) => submit({ kind: 'complete-task', limitations: 'One file',
    results: [{ requirement: row.key, title: 'Entry', result: 'Listed', evidenceIds }] })
  await expect(complete([fileId, otherId])).rejects.toThrow('another asset')
  const saved = await complete([])
  expect(saved.records.find(entry => entry.kind === 'engagement')?.value.completion?.results[0]?.evidenceIds).toEqual([fileId])
})

it('reports all progress limits and preserves partial references without granting acceptance or freshness', async () => {
  const { controller, assetId, send, action } = await completionFixture()
  await send({ kind: 'requirements', items: [{ key: 'list', title: 'Inventory', assetId, phase: 'assessment',
    criterion: 'List entries', required: true, dependsOn: [] }] })
  const work = { kind: 'progress' as const, requirement: 'list', status: 'working' as const,
    summary: 'An entry was found', next: 'Verify the count', evidenceIds: action.results[0]!.evidenceIds }
  const before = controller.view('parent').revision
  await expect(send({ ...work, summary: 'a'.repeat(301), next: 'b'.repeat(350) })).rejects.toThrow(
    /summary has 301 characters. Maximum 300.[\s\S]*next has 350 characters. Maximum 300/u)
  expect(controller.view('parent').revision).toBe(before)
  await send(work)
  const update = await send({ ...work, evidenceIds: [], next: 'Read the header', reassessment: 'A header may affect the count' })
  expect(update.records.find(row => row.kind === 'checkpoint')?.value.evidenceIds).toEqual(work.evidenceIds)
  await expect(send(work)).rejects.toThrow('No new evidence')
  await expect(send({ ...work, status: 'passed', evidenceIds: [] })).rejects.toThrow('Completion requires evidence')
  await send({ ...work, status: 'passed' })
  const checkId = controller.view('parent').records.find(row => row.kind === 'check')!.value.id
  await send({ kind: 'reopen', checkId, rationale: 'The input changed' })
  const reopened = await send({ ...work, evidenceIds: [] })
  expect(reopened.records.find(row => row.kind === 'checkpoint')?.value.evidenceIds).toEqual([])
})

it('requires a different next check and reassessment when working without new evidence', async () => {
  const { controller, assetId, send, action } = await completionFixture()
  const row = { key: 'rows', title: 'Rows', assetId, phase: 'assessment' as const, criterion: 'Count rows',
    required: true, dependsOn: [] as string[] }
  await send({ kind: 'requirements', items: [row, { ...row, key: 'compare', dependsOn: ['rows'] }, { ...row, key: 'labels' }] })
  const work = { kind: 'progress' as const, requirement: 'rows', status: 'working' as const, summary: 'One row matches',
    evidenceIds: action.results[0]!.evidenceIds, next: 'Check sample' }
  await send(work)
  await expect(send(work)).rejects.toThrow('No new evidence')
  const reassessment = 'One matching row may be a header. Compare the remaining records.'
  await expect(send({ ...work, reassessment })).rejects.toThrow('change next')
  await send({ ...work, reassessment, next: 'Read the header' })
  await expect(send({ ...work, reassessment, next: 'Read it again' })).rejects.toThrow('No new evidence')
  await expect(send({ ...work, requirement: 'compare' })).rejects.toThrow('dependencies')
  await send({ ...work, requirement: 'labels' })
  await send({ ...work, status: 'blocked', next: 'Obtain complete source' })
  expect(controller.projects()[0]!.completion).toBeUndefined()
})

it('keeps timed-out evidence for review and blocks redundant assignment', async () => {
  const { controller, assetId, send } = await harness()
  const row = { key: 'inventory', title: 'Inventory', assetId, phase: 'recon' as const, criterion: 'Count rows',
    required: true, dependsOn: [] as string[] }
  await send({ kind: 'requirements', items: [row, { ...row, key: 'labels' }] })
  const checkId = controller.projects()[0]!.requirements!.items[0]!.checkId
  const args = { assetId, role: 'reverse-analyst' as const, task: 'assessment' as const,
    question: 'Check the sample size', criterion: 'Return the recorded size' }
  await expect(controller.admitDelegation('parent', 'unbound', args)).rejects.toThrow('checkId')
  const assignment = await controller.admitDelegation('parent', 'one', { ...args, checkId }, 3)
  await expect(controller.admitDelegation('parent', 'two', { ...args, checkId })).rejects.toThrow('active assignment')
  await controller.bindDelegationChild(assignment.id, 'count-child')
  const capture = async (id: string, isError: boolean) => {
    const record = await controller.captureAnalysis('count-child', assetId, [id], Buffer.from(JSON.stringify([
      { type: 'tool/call', data: { name: 'read', callId: id } },
      { type: 'tool/result', data: { message: { toolCallId: id, isError } } },
    ])), new AbortController().signal)
    if (record.kind !== 'evidence') throw new Error('Missing recorded observation')
    return record.value.id
  }
  const failed = await capture('unavailable', true)
  const partial = await capture('size', false)
  await controller.settleDelegation(assignment.id, { status: 'cancelled', timedOut: true })
  expect(controller.delegationForCall('parent', 'one')).toMatchObject({ parentTurn: 3, handoff: {
    reason: 'timeout', total: 2, evidenceIds: [failed, partial] } })
  const finish = { kind: 'finish' as const, checkId, evidenceIds: [partial], rationale: 'Verified the requested range' }
  await expect(send(finish)).rejects.toThrow('review')
  const retry = { ...args, checkId, retryOf: assignment.id, reason: 'New data is available' }
  await expect(controller.admitDelegation('parent', 'retry', retry)).rejects.toThrow('disposition')
  await send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'needs-more', reason: 'Missing size' })
  await expect(controller.admitDelegation('parent', 'retry', retry)).rejects.toThrow('new evidence')
  await expect(send(finish)).rejects.toThrow('coverage')
  const coverage = 'Only the first record'
  await expect(send({ ...finish, coverage, evidenceIds: [failed] })).rejects.toThrow('successful')
  const next = await controller.admitDelegation('parent', 'retry', { ...retry, inputEvidenceIds: [partial] })
  expect(next.status).toBe('pending')
  await controller.settleDelegation(next.id, { status: 'cancelled' })
  await send({ kind: 'delegation-disposition', delegationId: next.id, decision: 'rejected', reason: 'No additional data' })
  await send({ ...finish, coverage })
  expect(controller.view('parent').records.find(item => item.kind === 'check' && item.value.id === checkId)?.value)
    .toMatchObject({ status: 'completed', coverage, evidenceIds: [partial] })
})

function judgments(view: WorkbenchView) {
  return view.records.filter(item => item.kind === 'judgment').map(item => item.value)
}

function pauseNextWrite(artifacts: ArtifactStore) {
  const entered = Promise.withResolvers<undefined>()
  const resume = Promise.withResolvers<undefined>()
  const put = artifacts.put.bind(artifacts)
  const spy = vi.spyOn(artifacts, 'put').mockImplementationOnce(async (...args) => {
    entered.resolve(undefined)
    await resume.promise
    return put(...args)
  })
  return { entered: entered.promise, resume: () => { resume.resolve(undefined) }, spy }
}

it('saves outcomes without findings and reuses the report across chat and operator requests', async () => {
  const { send, controller, action, artifacts } = await completionFixture()
  expect(controller.projects()[0]!.completion).toBeUndefined()
  await send(action)
  expect(controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion?.status).toBe('saved')
  expect(controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion?.detail).toBe('')
  await send({ kind: 'report' })
  const report = controller.view('parent').records.find(item => item.kind === 'report')!
  if (report.kind !== 'report') throw new Error('Missing report')
  const markdown = (await artifacts.read(report.value.markdown)).toString()
  expect(markdown).toContain('first / second / third / fourth')
  expect(markdown).toContain('owned-fixture@example.test')
  expect(markdown).toContain('未在 Android 设备运行')
  expect(markdown).toContain('引用')
  expect(controller.projects()[0]!.completion).toMatchObject({ status: 'completed', reportId: report.value.id })
  const write = vi.spyOn(artifacts, 'put')
  const published = await send({ kind: 'report' }, true)
  const saved = await send(action)
  expect(commandReceipt(published, saved, 2048).report).toBeUndefined()
  expect(controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion?.status).toBe('saved')
  const republished = await send({ kind: 'report' })
  expect(commandReceipt(saved, republished, 2048).report?.id).toBe(report.value.id)
  expect(write).not.toHaveBeenCalled()
  expect(controller.view('parent').records.filter(item => item.kind === 'report')).toHaveLength(1)
  expect(controller.view('parent').records.filter(item => item.kind === 'finding')).toHaveLength(0)
})

it('advises recording findings when a vulnerability objective completes without one', async () => {
  const { send, controller, action } = await completionFixture('分析这个固件，找出可能的漏洞。')
  await send(action)
  const advisory = controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion
  expect(advisory).toMatchObject({ status: 'saved' })
  expect(advisory?.detail).toContain('security_command (finding)')
  await send({ kind: 'report' })
  expect(controller.projects()[0]!.completion).toMatchObject({ status: 'completed', detail: '' })
})

it('retains saved outcomes after artifact publication failure and retries through report', async () => {
  const { send, controller, action, artifacts } = await completionFixture()
  await send(action)
  vi.spyOn(artifacts, 'put').mockRejectedValueOnce(new Error('Write failed'))
  await expect(send({ kind: 'report' })).rejects.toThrow('Write failed')
  expect(controller.projects()[0]!.completion).toMatchObject({ status: 'failed', results: action.kind === 'complete-task' ? action.results : [] })
  expect(controller.view('parent').records.some(item => item.kind === 'report')).toBe(false)
  await send({ kind: 'report' })
  expect(controller.projects()[0]!.completion?.status).toBe('completed')
})

it('links the report to saved research and evidence without requiring intermediate phases', async () => {
  const { send, controller, action } = await completionFixture()
  await send({ kind: 'checkpoint', phase: 'recon', title: 'Material identity', reason: 'Inspect input',
    summary: 'Input identified.', next: 'Verify behavior.', evidenceIds: [], findingIds: [] })
  const checkpointId = controller.checkpointId('parent')
  await send(action)
  expect(controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion?.status).toBe('saved')
  await send({ kind: 'report' })
  const report = controller.view('parent').records.find(record => record.kind === 'report')!
  expect(report.value).toMatchObject({ checkpointId,
    evidenceIds: action.kind === 'complete-task' ? action.results[0]!.evidenceIds : [] })
  expect(controller.view('parent').records.filter(record => record.kind === 'checkpoint')).toHaveLength(1)
})

it('accepts an unrelated project revision when submitting a report but rejects stale project changes', async () => {
  const { send, controller, journal, action } = await completionFixture()
  const revision = journal.view().revision
  await send({ kind: 'create', title: 'Other task', objective: 'Read another input', environmentIds: ['local'], maxAttempts: 1 }, true, 'other')
  await controller.command('parent', { operationId: 'scoped-completion', expectedRevision: revision, action })
  expect(controller.projects().find(project => project.id === controller.binding('parent')!.engagementId)?.completion?.status).toBe('saved')
  await expect(controller.command('parent', { operationId: 'stale-completion', expectedRevision: revision,
    action: action.kind === 'complete-task' ? { ...action, limitations: 'Changed scope' } : action })).rejects.toThrow('state changed')
})

it.each(['cancel', 'change', 'stop'] as const)('does not publish completion when %s occurs during publication', async (reason) => {
  const { controller, journal, send, action, artifacts } = await completionFixture()
  await send(action)
  const write = pauseNextWrite(artifacts)
  const abort = new AbortController()
  const pending = controller.command('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'report' } }, false, abort.signal)
  const rejected = expect(pending).rejects.toThrow(reason === 'cancel' ? 'Cancelled' : undefined)
  let stopping: Promise<unknown> | undefined
  try {
    await write.entered
    expect(controller.projects()[0]!.completion?.status).toBe('running')
    if (reason === 'cancel') abort.abort(new Error('Cancelled'))
    else if (reason === 'change') await send({ kind: 'remember', entry })
    else {
      const committed = Promise.withResolvers<undefined>()
      const unsubscribe = journal.subscribeAll(() => { if (controller.projects()[0]?.stopped) committed.resolve(undefined) })
      stopping = send({ kind: 'stop' }, true)
      await committed.promise
      unsubscribe()
    }
  } finally { write.resume() }
  await rejected
  await stopping
  expect(controller.projects()[0]!.completion?.status).toBe(reason === 'change' ? 'failed' : 'interrupted')
  expect(controller.view('parent').records.some(item => item.kind === 'report')).toBe(false)
})

it('recovers interrupted report delivery without rewriting artifacts', async () => {
  const { controller, journal, action, artifacts } = await completionFixture()
  const write = vi.spyOn(artifacts, 'put')
  if (action.kind !== 'complete-task') throw new Error('Missing outcome action')
  const project = controller.projects()[0]!
  await journal.commit(randomUUID(), journal.view().revision, { interrupted: true }, () => [{ kind: 'engagement', value: {
    ...project, completion: taskCompletionSchema.parse({ results: action.results, limitations: action.limitations, status: 'running', detail: '', updatedAt: 1 }),
  } }])
  await controller.recover()
  expect(controller.projects()[0]!.completion?.status).toBe('interrupted')
  expect(write).not.toHaveBeenCalled()
})

it('rejects a foreign outcome citation before saving completion', async () => {
  const { send, controller } = await completionFixture()
  await expect(send({ kind: 'complete-task', results: [{ title: 'Result', result: 'unsupported', evidenceIds: [] }], limitations: '' })).rejects.toThrow()
  await expect(controller.command('parent', { operationId: randomUUID(), expectedRevision: controller.view('parent').revision,
    action: { kind: 'complete-task', results: [{ title: 'Result', result: 'unsupported', evidenceIds: ['foreign'] }], limitations: '' } })).rejects.toThrow('outside this project')
  expect(controller.projects()[0]!.completion).toBeUndefined()
})

describe('security workbench', () => {
  it('commits the unseal mode through the revision-checked project operation', async () => {
    const { controller, journal } = await harness()
    const project = controller.binding('parent')!.engagementId
    const engagement = () => controller.view('parent').records.find(item => item.kind === 'engagement')!.value
    expect(engagement().unsealed).toBeUndefined()
    await controller.manageProject(project, { operationId: randomUUID(),
      expectedRevision: journal.view().revision, action: { kind: 'unseal', unsealed: true } })
    expect(engagement().unsealed).toBe(true)
    await controller.manageProject(project, { operationId: randomUUID(), expectedRevision: journal.view().revision,
      action: { kind: 'unseal', unsealed: false } })
    expect(engagement().unsealed).toBe(false)
    await expect(controller.manageProject(project, { operationId: randomUUID(),
      expectedRevision: journal.view().revision + 10, action: { kind: 'unseal', unsealed: true } }))
      .rejects.toThrow('Security state changed')
    expect(engagement().unsealed).toBe(false)
  })
  it('drains only the released environment and refuses new consumers until cleanup finishes', async () => {
    const { controller } = await harness()
    const done = Promise.withResolvers<undefined>()
    const released = Promise.withResolvers<undefined>()
    const cleanup = Promise.withResolvers<undefined>()
    let localSignal: AbortSignal | undefined
    let remoteSignal: AbortSignal | undefined
    const closeEnvironment = vi.fn(async () => {})
    const unregister = controller.providers.register({ id: 'resident-fixture', operations: [],
      resolve: request => request, run: async () => { throw new Error('No query expected') }, closeEnvironment })
    const local = controller.manageEnvironment('local', async (signal) => {
      localSignal = signal
      await done.promise
    })
    const remote = controller.manageEnvironment('kali', async (signal) => {
      remoteSignal = signal
      await done.promise
    })
    const release = controller.releaseEnvironments(['local'], async () => {
      expect(closeEnvironment).toHaveBeenCalledExactlyOnceWith('local')
      released.resolve(undefined)
      await cleanup.promise
    })
    try {
      expect(localSignal?.aborted).toBe(true)
      expect(remoteSignal?.aborted).toBe(false)
      await expect(controller.manageEnvironment('local', async () => {})).rejects.toThrow('closing')
      done.resolve(undefined)
      await released.promise
      await expect(controller.manageEnvironment('local', async () => {})).rejects.toThrow('closing')
      cleanup.resolve(undefined)
      await release
      await expect(controller.manageEnvironment('local', async () => 'available')).resolves.toBe('available')
    } finally { done.resolve(undefined); cleanup.resolve(undefined); await Promise.all([local, remote, release]); unregister() }
  })

  it('retains operator tool preferences and restart destinations after reopening storage', async () => {
    const { ctx } = await harness()
    const id = SessionId('settings-fixture')
    const store = await openTaskSettings(ctx)
    await store.savePreferences(id, { toolIds: ['radare2'], tags: [], collectionIds: [] })
    const receipt = await store.restart(id)
    await store.close()
    const resumed = await openTaskSettings(ctx)
    expect(resumed.preferences.get(id)?.toolIds).toEqual(['radare2'])
    expect(await resumed.restart(id)).toEqual(receipt)
    expect(await resumed.restart(receipt.sessionId)).not.toEqual(receipt)
    await resumed.close()
  })
  it('restarts with fresh local bytes and saved uploads, retaining settings but no results or approvals', async () => {
    const { controller, journal, root, assetId, artifacts, send } = await harness()
    await controller.importMaterials('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'text', name: 'authorization.txt', text: 'Owned fixture; read only' } })
    const context = { authorization: { basis: 'Owned fixture', scope: 'Sample', allowedActions: 'Read', restrictions: 'No network',
      expiresAt: 1577836800000 }, background: 'Keep this setting' }
    const original = controller.view('parent').records.find(item => item.kind === 'engagement')!
    if (original.kind !== 'engagement') throw new Error('Missing project')
    await controller.manageProject(original.value.id, { operationId: randomUUID(), expectedRevision: journal.view().revision,
      action: { kind: 'task-context', taskContext: context } })
    await send({ kind: 'template', assetId })
    const path = join(root, 'sample.exe')
    await writeFile(path, 'MZ new input bytes')
    const stopped = vi.fn(async () => {})
    const operationId = randomUUID()
    const next = await controller.restart('parent', 'fresh', operationId, { [assetId]: path }, stopped)
    const project = next.records.find(item => item.kind === 'engagement')!
    expect(project.value).toMatchObject({ taskContext: context, title: original.value.title, objective: original.value.objective,
      moduleSelection: original.value.moduleSelection, stopped: false })
    expect(project.value.id).not.toBe(original.value.id)
    expect(next.records.every(item => ['engagement', 'binding', 'asset'].includes(item.kind))).toBe(true)
    const files = next.records.filter(item => item.kind === 'asset').map(item => item.value)
    const sample = files.find(item => 'format' in item)!
    if (!('artifact' in sample)) throw new Error('Missing sample')
    expect((await artifacts.read(sample.artifact)).toString()).toBe('MZ new input bytes')
    expect(files.some(item => item.label === 'authorization.txt')).toBe(true)
    expect(controller.projects(true).find(item => item.id === original.value.id)?.archived).toBe(true)
    expect(stopped).toHaveBeenCalledTimes(1)
    expect((await controller.restart('parent', 'fresh', operationId, {}, stopped)).records).toEqual(next.records)
  })
  it('rejects unknown legacy origins before stopping or archiving the old round', async () => {
    const { controller } = await harness()
    const stopped = vi.fn(async () => {})
    await expect(controller.restart('parent', 'fresh', randomUUID(), {}, stopped)).rejects.toThrow('Reselect')
    expect(stopped).not.toHaveBeenCalled()
    expect(controller.projects()[0]?.stopped).toBe(false)
  })
  it('imports one workspace member after restart without granting access outside that workspace', async () => {
    const { controller, root, artifacts, send } = await harness()
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    await writeFile(join(workspace, 'sample.exe'), 'MZ restarted workspace sample')
    await symlink(root, join(workspace, 'outside'), process.platform === 'win32' ? 'junction' : 'dir')
    await controller.createWorkspaceTask(SessionId('workspace-source'), randomUUID(), workspace,
      { title: 'Workspace task', environmentIds: ['local'] }, async () => ({ maxAttempts: 3 }))
    await controller.restart('workspace-source', 'workspace-restarted', randomUUID(), {}, async () => {})
    controller.options.importRoots = []
    const target = controller.view('workspace-restarted').records.find(item => item.kind === 'asset')!
    const action = { kind: 'import-member' as const, assetId: target.value.id, path: 'sample.exe', label: 'sample.exe' }
    await send(action, false, 'workspace-restarted')
    const imported = controller.view('workspace-restarted').records.find(item => item.kind === 'asset' && 'format' in item.value)!
    if (imported.kind !== 'asset' || !('artifact' in imported.value)) throw new Error('Missing imported member')
    expect((await artifacts.read(imported.value.artifact)).toString()).toBe('MZ restarted workspace sample')
    expect(imported.value).toMatchObject({ parentId: target.value.id, format: 'pe' })
    await send(action, false, 'workspace-restarted')
    expect(controller.view('workspace-restarted').records.filter(item => item.kind === 'asset')).toHaveLength(2)
    for (const path of ['../sample.exe', join(root, 'sample.exe'), 'outside/sample.exe']) {
      await expect(send({ ...action, path }, false, 'workspace-restarted')).rejects.toThrow()
    }
    expect(controller.view('workspace-restarted').records.filter(item => item.kind === 'asset')).toHaveLength(2)
    controller.providers.register(new BinaryProvider())
    const result = await controller.observe('workspace-restarted', { provider: 'binary', operation: 'hex',
      assetId: imported.value.id, environmentId: 'local', parameters: { offset: 0, length: 2 }, impact: 'observe' }, 'restart-header', new AbortController().signal)
    expect(result.kind).toBe('evidence')
  })
  it('requires the original environment before stopping the previous task on restart', async () => {
    const { controller } = await harness()
    const stopped = vi.fn(async () => {})
    controller.options.environments.splice(0)
    await expect(controller.restart('parent', 'fresh', randomUUID(), {}, stopped)).rejects.toThrow('Restore the task analysis environments')
    expect(stopped).not.toHaveBeenCalled()
    expect(controller.projects()[0]?.stopped).toBe(false)
    expect(controller.binding('fresh')).toBeUndefined()
  })
  it('reuses a legacy material snapshot after explicit confirmation without guessing its live path', async () => {
    const { controller, assetId, root, artifacts } = await harness()
    await writeFile(join(root, 'sample.exe'), 'MZ changed live file')
    const next = await controller.restart('parent', 'fresh', randomUUID(), { [assetId]: null }, async () => {})
    const sample = next.records.find(item => item.kind === 'asset')?.value
    if (!sample || !('artifact' in sample)) throw new Error('Missing retained material')
    expect(sample.inputSource).toEqual({ kind: 'stored' })
    expect((await artifacts.read(sample.artifact)).toString()).toBe('MZ owned fixture')
  })
  it('rejects derived inputs belonging to another asset before reading them or running the provider', async () => {
    const { controller, assetId, root, send } = await harness()
    controller.providers.register(new BinaryProvider())
    const evidence = await controller.observe('parent', { provider: 'binary', operation: 'hex', assetId,
      environmentId: 'local', parameters: { offset: 0, length: 1 }, impact: 'observe' }, 'input-hex', new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing evidence')
    const path = join(root, 'second.exe')
    await writeFile(path, Buffer.from('MZ another asset'))
    await send({ kind: 'import', path, label: 'second' })
    const other = controller.view('parent').records.find(record => record.kind === 'asset' && record.value.id !== assetId)
    if (other?.kind !== 'asset') throw new Error('Missing second asset')
    const run = vi.fn(async () => ({ bytes: Buffer.from('{}'), mediaType: 'application/json', summary: '', incomplete: false, toolVersion: 'fixture' }))
    controller.providers.register({ id: 'tool-adapter', operations: ['analysis.native-triage'], resolve: request => request,
      inputEvidenceIds: () => [evidence.value.id], run })
    await expect(controller.observe('parent', { provider: 'tool-adapter', operation: 'analysis.native-triage', assetId: other.value.id,
      environmentId: 'local', parameters: { evidenceIds: [evidence.value.id] }, impact: 'observe' }, 'cross-asset', new AbortController().signal))
      .rejects.toThrow('asset scope')
    expect(run).not.toHaveBeenCalled()
  })

  it('consumes single-execution approval once across concurrent starts and durable retries', async () => {
    const { controller, send, assetId, journal } = await harness()
    let requests = 0
    const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
    controller.providers.register({ id: 'single', operations: ['request'], resolve: value => ({ ...value, approvalUse: 'single-execution' }),
      run: async () => { requests++; entered.resolve(undefined); await release.promise; return { bytes: Buffer.from('observed'), mediaType: 'text/plain', summary: 'one request', incomplete: false, toolVersion: 'fixture' } } })
    onTestFinished(() => { release.resolve(undefined) })
    await send({ kind: 'check', check: { assetId, title: 'One approved request', phase: 'validation', criterion: 'One response', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    const operation: AnalysisOperation = { provider: 'single', operation: 'request', assetId, environmentId: 'local', impact: 'observe', parameters: {} }
    await send({ kind: 'plan', checkId: check.value.id, operation, hypothesis: 'One request', expectedObservation: 'One response', impact: 'Read', cleanup: 'None', durationMs: 1000 })
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    await send({ kind: 'approve', planId: plan.value.id }, true)
    const executionId = randomUUID(); const revision = journal.view().revision
    const first = controller.execute('parent', plan.value.id, executionId, revision, 'call-one', new AbortController().signal)
    await entered.promise
    await controller.execute('parent', plan.value.id, executionId, journal.view().revision, 'retry', new AbortController().signal)
    await expect(controller.execute('parent', plan.value.id, randomUUID(), revision, 'concurrent', new AbortController().signal)).rejects.toThrow()
    release.resolve(undefined); await first
    await controller.execute('parent', plan.value.id, executionId, journal.view().revision, 'durable-retry', new AbortController().signal)
    await expect(controller.execute('parent', plan.value.id, randomUUID(), journal.view().revision, 'replay', new AbortController().signal)).rejects.toThrow('already been used')
    expect(requests).toBe(1)
  })
  it('moves a submitted plan from pending to approved or declined and only an approved plan reaches the provider', async () => {
    const { controller, send, assetId, journal } = await harness()
    const run = vi.fn(async () => ({ bytes: Buffer.from('{}'), mediaType: 'application/json', summary: '', incomplete: false, toolVersion: 'fixture' }))
    controller.providers.register({ id: 'lifecycle', operations: ['request'], resolve: value => value, run })
    await send({ kind: 'check', check: { assetId, title: 'Guarded request', phase: 'validation', criterion: 'One response', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    const operation: AnalysisOperation = { provider: 'lifecycle', operation: 'request', assetId, environmentId: 'local', impact: 'observe', parameters: {} }
    const submit = async (label: string) => {
      await send({ kind: 'plan', checkId: check.value.id, operation, hypothesis: label, expectedObservation: 'One response', impact: 'Read', cleanup: 'None', durationMs: 1000 })
      const record = controller.view('parent').records.find(item => item.kind === 'plan' && item.value.hypothesis === label)
      if (record?.kind !== 'plan') throw new Error('Missing submitted plan ' + label)
      return record.value
    }
    const planOf = (plan: { id: string }) => {
      const record = controller.view('parent').records.find(item => item.kind === 'plan' && item.value.id === plan.id)
      if (record?.kind !== 'plan') throw new Error('Missing plan ' + plan.id)
      return record.value
    }
    // Submission creates a pending plan; nothing runs and the model cannot settle it.
    const first = await submit('approve me')
    expect(first.status).toBe('pending')
    expect(typeof first.submittedAt).toBe('number')
    expect(first.decision).toBeUndefined()
    await expect(send({ kind: 'approve', planId: first.id })).rejects.toThrow('operator')
    await expect(controller.execute('parent', first.id, randomUUID(), journal.view().revision, 'too-early', new AbortController().signal))
      .rejects.toThrow('Plan is not approved')
    expect(run).not.toHaveBeenCalled()
    // The operator approves; the plan runs exactly once.
    await send({ kind: 'approve', planId: first.id }, true)
    const approved = planOf(first)
    expect(approved.status).toBe('approved')
    expect(typeof approved.approvedUntil).toBe('number')
    expect(approved.decision).toMatchObject({ by: 'operator', outcome: 'approved' })
    expect(typeof approved.decision?.at).toBe('number')
    await expect(send({ kind: 'approve', planId: first.id }, true)).rejects.toThrow('Only a pending plan')
    await controller.execute('parent', first.id, randomUUID(), journal.view().revision, 'after-approval', new AbortController().signal)
    expect(run).toHaveBeenCalledTimes(1)
    // The operator declines a second plan with a reason; it is revoked and never runs.
    const second = await submit('decline me')
    await send({ kind: 'revoke', planId: second.id, reason: 'Too intrusive for this scope' }, true)
    const declined = planOf(second)
    expect(declined.status).toBe('revoked')
    expect(declined.approvedUntil).toBe(0)
    expect(declined.decision).toMatchObject({ by: 'operator', outcome: 'declined', reason: 'Too intrusive for this scope' })
    expect(typeof declined.decision?.at).toBe('number')
    await expect(controller.execute('parent', second.id, randomUUID(), journal.view().revision, 'declined', new AbortController().signal))
      .rejects.toThrow('Plan is not approved')
    expect(run).toHaveBeenCalledTimes(1)
  })
  it('lets an operator reconcile stopped checks without resuming the project', async () => {
    const { controller, send, assetId, journal } = await harness()
    await send({ kind: 'check', check: { assetId, title: 'Read caller', phase: 'assessment', criterion: 'Read the caller', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    await journal.commit(randomUUID(), undefined, {}, () => [{ kind: 'check', value: { ...check.value, status: 'blocked', rationale: 'Caller unavailable' } }])
    await send({ kind: 'stop' })
    const action = { kind: 'reconcile' as const, checkId: check.value.id, rationale: 'Confirmed no process remains' }
    await expect(send(action)).rejects.toThrow('stopped')
    const result = await send(action, true)
    expect(result.records.find(item => item.kind === 'check')?.value).toMatchObject({ status: 'planned' })
    expect(result.records.find(item => item.kind === 'engagement')?.value).toMatchObject({ stopped: true })
    expect(result.records.some(item => item.kind === 'execution')).toBe(false)
  })
  it('rejects report previews and exports from another project before reading its artifacts', async () => {
    const { send, controller, artifacts, action } = await completionFixture()
    await send(action)
    const result = await send({ kind: 'report' })
    const report = result.records.find(item => item.kind === 'report')!.value
    await send({ kind: 'create', title: 'Other task', objective: 'Read separate materials', environmentIds: ['local'], maxAttempts: 1 }, true, 'other')
    const other = controller.binding('other')!.engagementId
    expect(other).not.toBe(report.engagementId)
    const read = vi.spyOn(artifacts, 'read')
    await expect(controller.readReport(other, report.id, 'markdown', new AbortController().signal)).rejects.toThrow('Report is outside the project scope')
    await expect(controller.exportReport(other, report.id, 1e6, new Request('http://localhost/export'))).rejects.toThrow('Report is outside the project scope')
    expect(read).not.toHaveBeenCalled()
  })
  it.each([
    ['preview', 'purge'], ['preview', 'dispose'], ['export', 'purge'], ['export', 'dispose'],
  ] as const)('waits for %s reads before %s releases artifacts', async (operation, action) => {
    const { controller, send, assetId, artifacts, journal } = await harness()
    const projectId = controller.binding('parent')!.engagementId
    await controller.captureAnalysis('parent', assetId, ['export-observation'], Buffer.alloc(64000, 120), new AbortController().signal)
    await send({ kind: 'complete-task', results: [{ title: '分析结果', result: '已记录观察，结论见技术发现。',
      evidenceIds: controller.view('parent').records.filter(item => item.kind === 'evidence').map(item => item.value.id) }], limitations: '未检查的路径仍待验证。' })
    await send({ kind: 'report' })
    const report = controller.view('parent').records.find(item => item.kind === 'report')!
    if (report.kind !== 'report') throw new Error('Missing report')
    if (action === 'purge') await controller.manageProject(projectId, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const read = artifacts.read.bind(artifacts)
    const reading = vi.spyOn(artifacts, 'read').mockImplementationOnce(async (artifact) => {
      entered.resolve(undefined); await release.promise; return read(artifact)
    })
    const readReport = () => operation === 'preview'
      ? controller.readReport(projectId, report.value.id, 'markdown', new AbortController().signal)
      : controller.exportReport(projectId, report.value.id, 1e6, new Request('http://localhost/export'))
    const rejected = expect(readReport()).rejects.toThrow(action === 'purge' ? 'permanently deleted' : 'disposed')
    await entered.promise
    let finished = false
    const cleanup = (action === 'purge'
      ? controller.manageProject(projectId, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } })
      : controller.dispose()).then(() => { finished = true })
    try {
      await expect(readReport()).rejects.toThrow(operation === 'preview'
        ? 'Report reads are unavailable during cleanup' : 'Evidence exports are unavailable during cleanup')
      expect(finished).toBe(false)
    } finally { release.resolve(undefined); await rejected; await cleanup; reading.mockRestore() }
    expect(finished).toBe(true)
  })
  it('binds a review delegation to the exact finding version and lets the reviewer omit the hash', async () => {
    const { controller, send, assetId } = await harness()
    const evidence = await controller.captureAnalysis('parent', assetId, ['bind-review'], Buffer.from('implementation'), new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Evidence required')
    await send({ kind: 'finding', finding: { assetId, title: 'Unchecked index', explanation: 'Caller-controlled index without a bound',
      conditions: 'External input reaches the call', evidenceIds: [evidence.value.id], status: 'suspected', review: '' } })
    const finding = controller.view('parent').records.find(item => item.kind === 'finding')!
    if (finding.kind !== 'finding') throw new Error('Finding required')
    const assignment = await controller.admitDelegation('parent', 'bound-review', { assetId, role: 'reviewer', task: 'review',
      question: 'Review the recorded finding', criterion: 'Persist a verdict', findingId: finding.value.id })
    expect(assignment.finding).toEqual({ id: finding.value.id, hash: findingHash(finding.value), title: 'Unchecked index' })
    await controller.bindDelegationChild(assignment.id, 'bound-reviewer')
    // With the binding the admission hash answers for the child; the saved review pins that exact version.
    const reviewed = await controller.review('bound-reviewer', { findingId: finding.value.id, basis: 'static', verdict: 'confirmed',
      supportingEvidenceIds: [evidence.value.id], opposingEvidenceIds: [], explanation: 'Bound to the recorded version', uncertainty: '' })
    const saved = reviewed.records.findLast(item => item.kind === 'review')!
    expect(saved.kind === 'review' && saved.value.findingHash).toBe(findingHash(finding.value))
    // Without a binding the reviewer must name the hash itself.
    const withoutBinding = await controller.admitDelegation('parent', 'unbound-review', { assetId, role: 'reviewer', task: 'review',
      question: 'Assess evidence only', criterion: 'Return uncertainty' })
    await controller.bindDelegationChild(withoutBinding.id, 'unbound-reviewer')
    await expect(controller.review('unbound-reviewer', { findingId: finding.value.id, basis: 'static', verdict: 'confirmed',
      supportingEvidenceIds: [evidence.value.id], opposingEvidenceIds: [], explanation: 'No hash supplied', uncertainty: '' }))
      .rejects.toThrow('Supply findingHash')
    // A later finding revision invalidates the bound hash; the reviewer must not resubmit a new one.
    await send({ kind: 'revise-finding', findingId: finding.value.id, title: 'Unchecked index', explanation: 'Narrower claim',
      conditions: finding.value.conditions, evidenceIds: finding.value.evidenceIds })
    await expect(controller.review('bound-reviewer', { findingId: finding.value.id, basis: 'static', verdict: 'confirmed',
      supportingEvidenceIds: [evidence.value.id], opposingEvidenceIds: [], explanation: 'Stale bound version', uncertainty: '' }))
      .rejects.toThrow('changed after this review was dispatched; do not submit a new hash')
  })
  it('binds findings only to review delegations inside the assigned asset', async () => {
    const { controller, send, assetId, root } = await harness()
    const evidence = await controller.captureAnalysis('parent', assetId, ['bind-guard'], Buffer.from('guard'), new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Evidence required')
    await send({ kind: 'finding', finding: { assetId, title: 'Guard candidate', explanation: 'Missing check',
      conditions: 'Reachable', evidenceIds: [evidence.value.id], status: 'suspected', review: '' } })
    const finding = controller.view('parent').records.find(item => item.kind === 'finding')!
    if (finding.kind !== 'finding') throw new Error('Finding required')
    await expect(controller.admitDelegation('parent', 'non-review', { assetId, role: 'reverse-analyst', task: 'assessment',
      question: 'Assess', criterion: 'Report', findingId: finding.value.id })).rejects.toThrow('Only a review delegation binds a finding')
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'other asset' })
    const other = controller.view('parent').records.filter(item => item.kind === 'asset').at(-1)!
    await expect(controller.admitDelegation('parent', 'foreign-finding', { assetId: other.value.id, role: 'reviewer', task: 'review',
      question: 'Review', criterion: 'Persist', findingId: finding.value.id })).rejects.toThrow('outside the assigned asset')
  })
  it('records session-settled authority separately from an operator answer on saved plans', async () => {
    const { controller, send, assetId, journal } = await harness(undefined, true)
    const run = vi.fn(async () => ({ bytes: Buffer.from('{}'), mediaType: 'application/json', summary: '', incomplete: false, toolVersion: 'fixture' }))
    controller.providers.register({ id: 'lifecycle', operations: ['request'], resolve: value => value, run })
    await send({ kind: 'check', check: { assetId, title: 'Session approval', phase: 'validation', criterion: 'One response', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    const operation: AnalysisOperation = { provider: 'lifecycle', operation: 'request', assetId,
      environmentId: 'local', impact: 'observe', parameters: {} }
    await send({ kind: 'plan', checkId: check.value.id, operation, hypothesis: 'Granted authority',
      expectedObservation: 'One response', impact: 'Read', cleanup: 'None', durationMs: 1000 })
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing plan')
    // The model settles its own plan under deployment-granted self-service: authority the operator granted up front.
    await send({ kind: 'approve', planId: plan.value.id })
    const settled = controller.view('parent').records.find(item => item.kind === 'plan')!
    expect(settled.kind === 'plan' && settled.value.decision).toMatchObject({ by: 'session', outcome: 'approved' })
    // An operator-carried command may also report granted session authority explicitly.
    await send({ kind: 'plan', checkId: check.value.id, operation, hypothesis: 'Granted again',
      expectedObservation: 'One response', impact: 'Read', cleanup: 'None', durationMs: 1000 })
    const second = controller.view('parent').records.filter(item => item.kind === 'plan').at(-1)!
    if (second.kind !== 'plan') throw new Error('Missing second plan')
    await controller.command('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      action: { kind: 'approve', planId: second.value.id, settledBy: 'session', reason: 'Auto-approved by deployment' } }, true)
    const carried = controller.view('parent').records.filter(item => item.kind === 'plan').at(-1)!
    expect(carried.kind === 'plan' && carried.value.decision).toMatchObject({ by: 'session', outcome: 'approved', reason: 'Auto-approved by deployment' })
  })
  it('admits explicit check inputs and rejects missing, foreign, damaged and changed references', async () => {
    const { controller, send, assetId, artifacts, root } = await harness()
    await send({ kind: 'check', check: { assetId, title: 'Read implementation', phase: 'assessment',
      criterion: 'Locate input handling', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Missing check')
    const evidence = await controller.captureAnalysis('parent', assetId, ['input-call'], Buffer.from('partial observation'), new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing evidence')
    const input = { assetId, role: 'reverse-analyst' as const, task: 'assessment' as const,
      question: 'Read input handling', criterion: 'Return locations', checkId: check.value.id, inputEvidenceIds: [evidence.value.id] }
    const assignment = await controller.admitDelegation('parent', 'linked-call', input)
    expect(assignment).toMatchObject({ checkId: check.value.id, inputEvidenceIds: [evidence.value.id] })
    expect((await controller.admitDelegation('parent', 'linked-call', input)).id).toBe(assignment.id)
    await expect(controller.admitDelegation('parent', 'linked-call', { ...input, inputEvidenceIds: [] })).rejects.toThrow('different input')
    await expect(controller.admitDelegation('parent', 'missing-check', { ...input, checkId: 'missing' })).rejects.toThrow('check is missing')
    await expect(controller.admitDelegation('parent', 'missing-input', { ...input, inputEvidenceIds: ['missing'] })).rejects.toThrow('input evidence')
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'another asset' })
    const other = controller.view('parent').records.filter(item => item.kind === 'asset').at(-1)!
    await expect(controller.admitDelegation('parent', 'foreign-check', { ...input, assetId: other.value.id })).rejects.toThrow('check is missing')
    const { checkId: _checkId, ...directInput } = input
    await expect(controller.admitDelegation('parent', 'foreign-input', { ...directInput, assetId: other.value.id })).rejects.toThrow('input evidence')
    await writeFile(join(root, 'artifacts', evidence.value.artifact.sha256), 'damaged')
    await expect(controller.admitDelegation('parent', 'damaged-input', input)).rejects.toThrow('identity mismatch')
    if ('artifact' in other.value) expect(await artifacts.read(other.value.artifact)).toBeDefined()
  })
  it('checks delegation dependencies twice and keeps independent work available', async () => {
    const { controller, send, assetId } = await harness()
    const add = async (title: string, dependencies: string[]) => {
      await send({ kind: 'check', check: { assetId, title, phase: 'assessment', criterion: title, dependencies, evidenceIds: [] } })
      return controller.view('parent').records.filter(item => item.kind === 'check').at(-1)!.value.id
    }
    const upstream = await add('Read the parser', [])
    const dependent = await add('Inspect callers', [upstream])
    const independent = await add('Inspect exports', [])
    const input = { assetId, role: 'reverse-analyst' as const, task: 'assessment' as const, question: 'Inspect implementation', criterion: 'Return evidence' }
    await expect(controller.admitDelegation('parent', 'blocked-dependency', { ...input, checkId: dependent })).rejects.toThrow('depend')
    const other = await controller.admitDelegation('parent', 'independent', { ...input, checkId: independent })
    await controller.bindDelegationChild(other.id, 'independent-child')
    const evidence = await controller.captureAnalysis('parent', assetId, ['source-call'], Buffer.from('source observation'), new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing evidence')
    await send({ kind: 'finish', checkId: upstream, evidenceIds: [evidence.value.id], rationale: 'Read implementation' })
    const pending = await controller.admitDelegation('parent', 'dependent', { ...input, checkId: dependent })
    await expect(send({ kind: 'reopen', checkId: upstream, rationale: 'Check another input' })).rejects.toThrow('Cancel linked delegations')
    await send({ kind: 'finish', checkId: dependent, evidenceIds: [evidence.value.id], rationale: 'Coordinator resolved the question' })
    await expect(controller.bindDelegationChild(pending.id, 'late-child')).rejects.toThrow('planned check')
    await controller.settleDelegation(pending.id, { status: 'cancelled', detail: 'Coordinator finished the check' })
    await send({ kind: 'reopen', checkId: upstream, rationale: 'Check another input' })
    expect(controller.delegationForCall('parent', 'dependent')?.status).toBe('cancelled')
    expect(controller.delegationForCall('parent', 'independent')?.status).toBe('running')
    expect(controller.view('parent').records.filter(item => item.kind === 'check').filter(item => [upstream, dependent].includes(item.value.id))
      .every(item => item.value.status === 'planned')).toBe(true)
  })
  it('rejects external-container provider preparation, observations and execution before reading Host artifacts', async () => {
    const { controller, send, assetId, journal } = await harness()
    const resolve = vi.fn((request: AnalysisOperation) => request)
    const run = vi.fn(async () => ({ bytes: Buffer.from('wrong environment'), mediaType: 'text/plain',
      summary: 'Unverified file', incomplete: false, toolVersion: 'fixture' }))
    controller.providers.register({ id: 'tool-adapter', operations: ['ghidra-headless.functions'], resolve, run })
    const operation = { provider: 'tool-adapter', operation: 'ghidra-headless.functions', assetId, environmentId: 'local',
      parameters: {}, impact: 'observe' as const }
    await send({ kind: 'check', check: { assetId, title: 'Inspect functions', phase: 'validation',
      criterion: 'Verify file identity', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Missing fixture check')
    const action = { kind: 'plan' as const, checkId: check.value.id, operation, hypothesis: 'Inspect the selected binary',
      expectedObservation: 'Measured functions', impact: 'Read only', cleanup: 'No persistent target effects', durationMs: 100 }
    await send(action)
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing fixture plan')
    await send({ kind: 'approve', planId: plan.value.id }, true)
    resolve.mockClear()
    const environment = controller.options.environments[0]!
    environment.kind = 'docker'
    environment.externalContainer = { name: 'external-analysis', workdir: '/analysis' }
    const signal = new AbortController().signal
    await expect(controller.observe('parent', operation, 'external-observation', signal)).rejects.toThrow('managed file access')
    await expect(send(action)).rejects.toThrow('managed file access')
    await expect(controller.execute('parent', plan.value.id, 'external-execution', journal.view().revision,
      'external-execute', signal)).rejects.toThrow('managed file access')
    expect(resolve).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
    expect(controller.view('parent').records.some(item => item.kind === 'evidence' || item.kind === 'execution')).toBe(false)
  })
  it('notifies coordinator cancellation after durable stop and before waiting for delegated cleanup', async () => {
    const { controller } = await harness()
    const project = controller.binding('parent')!.engagementId
    const abort = new AbortController()
    const cleanup = Promise.withResolvers<undefined>()
    const release = controller.trackDelegation(project, abort, cleanup.promise)
    const onStopped = vi.fn(() => {
      expect(controller.projects().find(item => item.id === project)?.stopped).toBe(true)
    })
    const closeProject = vi.fn(async () => {})
    const unregister = controller.providers.register({ id: 'resident-fixture', operations: [],
      resolve: request => request, run: async () => { throw new Error('No query expected') }, closeProject })
    const stopping = controller.command('parent', { operationId: 'stop-order', expectedRevision: 0,
      action: { kind: 'stop' } }, true, new AbortController().signal, onStopped)
    try {
      await vi.waitFor(() => { expect(abort.signal.aborted).toBe(true) })
      expect(onStopped).toHaveBeenCalledExactlyOnceWith(project)
      expect(closeProject).not.toHaveBeenCalled()
    } finally { cleanup.resolve(undefined); release(); await stopping; unregister() }
    expect(closeProject).toHaveBeenCalledExactlyOnceWith(project)
  })
  it('saves independent project checkpoints concurrently while rejecting stale project state and changed selections', async () => {
    const { controller, journal, send, ctx } = await harness()
    const original = controller.binding('parent')!.engagementId
    await send({ kind: 'create', title: 'Protocol capture', objective: 'Inspect response changes', environmentIds: ['local'], maxAttempts: 1 }, true, 'other')
    const action = { kind: 'checkpoint' as const, phase: 'recon' as const, title: 'Input structure',
      reason: 'Identify material', summary: 'Structure is unverified', next: 'Check a boundary', evidenceIds: [], findingIds: [] }
    const expectedRevision = journal.view().revision
    const first = { operationId: 'first-progress', expectedRevision, action }
    await Promise.all([
      controller.command('parent', first),
      controller.command('other', { operationId: 'other-progress', expectedRevision, action }),
    ])
    expect(controller.checkpointId('parent')).toBeDefined()
    expect(controller.checkpointId('other')).toBeDefined()
    await expect(controller.command('parent', first)).resolves.toMatchObject({ revision: expectedRevision + 2 })
    await expect(controller.command('parent', { ...first, operationId: 'stale-progress' })).rejects.toThrow('state changed')
    await expect(controller.command('parent', { ...first, action: { ...action, summary: 'Different input' } })).rejects.toThrow('different input')
    await expect(controller.command('parent', { ...first, operationId: 'future-progress', expectedRevision: journal.view().revision + 1 })).rejects.toThrow('state changed')
    const beforeSelection = journal.view().revision
    await send({ kind: 'select', engagementId: original }, true, 'other')
    await expect(controller.command('other', { operationId: 'changed-selection', expectedRevision: beforeSelection, action })).rejects.toThrow('state changed')
    await journal.close()
    const reopened = await openSecurityJournal(ctx)
    try {
      await expect(reopened.commit('stale-after-reload', { revision: expectedRevision, projectId: original, sessionId: 'parent' }, {}, () => []))
        .rejects.toThrow('state changed')
    } finally { await reopened.close() }
  })
  it('merges a research direction across turns and preserves supplemental reconnaissance and delegated ownership', async () => {
    const { controller, send, assetId } = await harness()
    const checkpoint = { kind: 'checkpoint' as const, phase: 'recon' as const, title: 'Entry inventory',
      reason: 'Establish entry points', summary: 'Inventory is incomplete', next: 'Read another entry', evidenceIds: [], findingIds: [] }
    await send(checkpoint)
    const id = controller.checkpointId('parent')
    await send({ ...checkpoint, summary: 'One entry identified' })
    expect(controller.checkpointId('parent')).toBe(id)
    await send({ ...checkpoint, id, summary: 'Two entry points identified' })
    expect(controller.view('parent').records.filter(item => item.kind === 'checkpoint')).toHaveLength(1)
    await bindDelegatedChild(controller, 'parent', 'child', assetId, 'reverse-analyst')
    await send({ ...checkpoint, phase: 'assessment', title: 'Access checks', reason: 'Inspect the discovered entry' })
    await send({ ...checkpoint, title: 'Supplemental reconnaissance', reason: 'Assessment found another caller' })
    expect(controller.checkpointId('child')).toBe(id)
    const steps = controller.view('parent').records.filter(item => item.kind === 'checkpoint')
    expect(steps.map(item => item.value.phase)).toEqual(['recon', 'assessment', 'recon'])
    expect(steps[0]?.value.summary).toBe('Two entry points identified')
    expect(steps[1]?.value.previousCheckpointId).toBe(steps[0]?.value.id)
    expect(steps[2]?.value.previousCheckpointId).toBe(steps[1]?.value.id)
    await expect(send({ ...checkpoint, id })).rejects.toThrow('current research direction')
    await expect(send({ ...checkpoint, evidenceIds: ['foreign'] })).rejects.toThrow('foreign')
    await expect(send(checkpoint, false, 'child')).rejects.toThrow('role')
  })
  it('retains quoted observations on summary edits and replaces them only after every reference resolves', async () => {
    const reader = vi.fn<NonNullable<ConstructorParameters<typeof SecurityController>[6]>>(async (_id, reference) => {
      if (reference.kind !== 'checkpoint-quote') throw new Error('Expected a checkpoint')
      if (reference.quote === 'unavailable') throw new Error('Session reader failed')
      if (reference.quote !== 'entries=5') throw new CheckpointQuoteError('Missing result excerpt ' + reference.quote)
      const quote = reference.wholeLine ? 'archive entries=5' : reference.quote
      return { callId: 'list', resultSeq: 12, title: 'Quoted tool result', bytes: Buffer.from(quote), checkpointQuote: quote, incomplete: true }
    })
    const { controller, send } = await harness(reader)
    const checkpoint = { kind: 'checkpoint' as const, phase: 'recon' as const, title: 'Archive contents', reason: 'Inspect a listing',
      summary: 'Header read', next: 'Compare item lengths', evidenceIds: [], findingIds: [] }
    const note = { callId: 'list', quote: 'entries=5', scope: 'Entry count in the header', unknown: 'Contents of the entries' }
    const current = () => controller.view('parent').records.filter(item => item.kind === 'checkpoint').at(-1)?.value
    await send(checkpoint)
    expect(current()).not.toHaveProperty('observations')
    for (const observations of [Array.from({ length: 5 }, () => note), [{ ...note, unknown: '' }], [{ ...note, quote: ' ' }]]) {
      await expect(send({ ...checkpoint, observations })).rejects.toThrow()
    }
    expect(reader).not.toHaveBeenCalled()
    await send({ ...checkpoint, observations: [note] })
    const saved = [{ ...note, sessionId: 'parent', resultSeq: 12 }]
    expect(current()?.observations).toEqual(saved)
    expect(reader.mock.calls[0]?.slice(0, 2)).toEqual(['parent', { kind: 'checkpoint-quote',
      projectId: controller.binding('parent')!.engagementId, callId: note.callId, quote: note.quote }])
    await send({ ...checkpoint, summary: 'Listing preserved' })
    expect(reader).toHaveBeenCalledTimes(1)
    expect(current()?.observations).toEqual(saved)
    const revision = controller.view('parent').revision
    await expect(send({ ...checkpoint, observations: [note, { ...note, quote: 'entries=6' }, { ...note, quote: 'entries=7' }] }))
      .rejects.toThrow(/observations\[1\] Missing result excerpt entries=6\n.*observations\[2\] Missing result excerpt entries=7/u)
    await expect(send({ ...checkpoint, observations: [{ ...note, quote: 'entries=6' }, { ...note, quote: 'unavailable' }] }))
      .rejects.toThrow(/^Session reader failed$/u)
    expect(controller.view('parent').revision).toBe(revision)
    expect(current()?.summary).toBe('Listing preserved')
    expect(current()?.observations).toEqual(saved)
    await send({ ...checkpoint, observations: [] })
    expect(current()?.observations).toEqual([])
    await send({ ...checkpoint, observations: [note] })
    await send({ ...checkpoint, title: 'Index pages' })
    expect(current()).not.toHaveProperty('observations')
    expect(controller.view('parent').records.filter(item => item.kind === 'checkpoint').at(-2)?.value.observations).toEqual(saved)
    await send({ ...checkpoint, observations: [{ quote: note.quote, wholeLine: true, scope: note.scope, unknown: note.unknown }] })
    expect(current()?.observations).toEqual([{ ...saved[0], quote: 'archive entries=5' }])
    expect(controller.view('parent').records.filter(item => item.kind === 'evidence' || item.kind === 'check')).toEqual([])
  })
  it('revises a judgment and marks every dependent version stale in a single replayable commit', async () => {
    const { controller, journal, send, ctx } = await harness()
    const add = async (title: string, dependsOn: string[] = []) =>
      judgments(await send({ kind: 'judge', title, dependsOn })).find(row => row.title === title)!.id
    const root = await add('All volumes are indexed')
    const first = await add('The index covers the first volume', [root, root])
    const second = await add('The index covers the second volume', [root])
    const combined = await add('The totals cover both volumes', [first, second])
    const dependent = await add('The report covers the collection', [combined])
    const independent = await add('The title page is legible')
    const prior = controller.view('parent')
    const action = { kind: 'judge' as const, replaces: root, title: 'Only one volume is indexed', reason: 'The index covers a subset' }
    await expect(send({ ...action, dependsOn: [dependent] })).rejects.toThrow('Dependencies')
    await expect(send({ ...action, dependsOn: [root] })).rejects.toThrow('Dependencies')
    await expect(send({ kind: 'judge', title: action.title, replaces: root })).rejects.toThrow('Explain')
    await expect(send({ kind: 'judge', title: action.title, reason: action.reason })).rejects.toThrow('reason')
    expect(controller.view('parent')).toEqual(prior)
    const request = { operationId: randomUUID(), expectedRevision: prior.revision, action }
    const revised = await controller.command('parent', request)
    expect(revised.revision).toBe(prior.revision + 1)
    const rows = judgments(revised)
    const replacement = rows.find(row => row.replaces === root)!
    expect(replacement).toMatchObject({ status: 'active', title: action.title, dependsOn: [] })
    expect(rows.find(row => row.id === root)).toMatchObject({ status: 'superseded', replacedBy: replacement.id, reason: action.reason })
    expect(rows.find(row => row.id === first)?.dependsOn).toEqual([root])
    expect(rows.filter(row => row.status === 'stale').map(row => row.id).sort()).toEqual([first, second, combined, dependent].sort())
    expect(rows.find(row => row.id === independent)?.status).toBe('active')
    expect(judgments(prior).every(row => row.status === 'active')).toBe(true)
    expect(await controller.command('parent', request)).toEqual(revised)
    await expect(controller.command('parent', { ...request, action: { ...action, title: 'Another revision' } })).rejects.toThrow('different input')
    await expect(send({ ...action, replaces: root })).rejects.toThrow('active or stale')
    for (const id of [root, combined, 'missing']) await expect(add('Invalid dependency', [id])).rejects.toThrow('Dependencies')
    const corrected = await send({ ...action, replaces: first, title: 'The first volume is indexed', dependsOn: [replacement.id] })
    const child = judgments(corrected).find(row => row.replaces === first)!
    const leaf = await add('First volume totals are available', [child.id])
    await send({ kind: 'withdraw-judgment', id: second, reason: 'No independent count' })
    const beforeWithdrawal = journal.view().revision
    const withdrawn = await send({ kind: 'withdraw-judgment', id: replacement.id, reason: 'Scope unknown' })
    expect(withdrawn.revision).toBe(beforeWithdrawal + 1)
    const history = judgments(withdrawn)
    expect(history.find(row => row.id === replacement.id)).toMatchObject({ status: 'withdrawn', reason: 'Scope unknown', replaces: root })
    expect(history.find(row => row.id === second)?.status).toBe('withdrawn')
    for (const id of [child.id, leaf, combined, dependent]) expect(history.find(row => row.id === id)?.status).toBe('stale')
    expect(history.find(row => row.id === independent)?.status).toBe('active')
    await expect(send({ kind: 'withdraw-judgment', id: replacement.id, reason: 'Repeated' })).rejects.toThrow('active or stale')
    expect(await controller.command('parent', request)).toEqual(withdrawn)
    const committed = journal.view()
    await journal.close()
    const reopened = await openSecurityJournal(ctx)
    try { expect(reopened.view()).toEqual(committed) }
    finally { await reopened.close() }
  })

  it('corrects a checkpoint summary or a dependent judgment with one versioned save', async () => {
    const reader = vi.fn<NonNullable<ConstructorParameters<typeof SecurityController>[6]>>(async () => ({
      callId: 'imprint', resultSeq: 3, title: 'Imprint', bytes: Buffer.from('First printing'), checkpointQuote: 'First printing', incomplete: false }))
    const { controller, send } = await harness(reader)
    const draft = { kind: 'checkpoint' as const, phase: 'recon' as const, title: 'Edition', reason: 'Read the imprint',
      summary: 'First edition', next: 'Catalogue the volume', evidenceIds: [], findingIds: [] }
    const before = await send({ ...draft, observations: [{ quote: 'First printing', scope: 'Edition', unknown: 'Year' }] })
    const prior = before.records.find(item => item.kind === 'checkpoint')!.value
    const clock = vi.spyOn(Date, 'now').mockReturnValue(prior.updatedAt)
    onTestFinished(() => { clock.mockRestore() })
    const target = { checkpointId: prior.id, updatedAt: prior.updatedAt }
    const action = { ...draft, summary: 'Edition undetermined', reason: 'Only the printing is dated', correction: target }
    const request = { operationId: randomUUID(), expectedRevision: before.revision, action }
    await expect(send({ ...action, correction: { ...target, checkpointId: 'absent' } })).rejects.toThrow('from this project')
    await expect(send({ ...action, correction: { ...target, updatedAt: target.updatedAt - 1 } })).rejects.toThrow('current summary and updatedAt')
    await expect(send({ ...action, reason: ' ' })).rejects.toThrow('conflict in reason')
    expect(controller.view('parent')).toEqual(before)
    const corrected = await controller.command('parent', request)
    const current = corrected.records.find(item => item.kind === 'checkpoint')!.value
    expect(current.updatedAt).toBe(prior.updatedAt + 1)
    expect(current.observations).toBeUndefined()
    expect(reader).toHaveBeenCalledTimes(1)
    const receipt = commandReceipt(before, corrected, 2048)
    const rows = judgments(corrected)
    expect(receipt).toMatchObject({ revision: before.revision + 1, checkpointUpdatedAt: current.updatedAt, totalChanged: 3 })
    expect(rows.find(row => row.id === receipt.judgmentId)).toMatchObject({ status: 'active', title: action.summary,
      checkpoint: { id: current.id, updatedAt: current.updatedAt } })
    expect(rows.find(row => row.id === receipt.judgmentId)).not.toHaveProperty('comparison')
    expect(rows.find(row => row.status === 'superseded')).toMatchObject({ title: draft.summary, reason: action.reason,
      observations: [{ quote: 'First printing', resultSeq: 3 }],
      replacedBy: receipt.judgmentId, checkpoint: { id: prior.id, updatedAt: prior.updatedAt } })
    expect(await controller.command('parent', request)).toEqual(corrected)
    await expect(send(action)).rejects.toThrow('checkpoint changed')
    const derived = await send({ kind: 'judge', title: 'Catalogue needs an edition', dependsOn: [receipt.judgmentId!] })
    const child = judgments(derived).find(row => row.title === 'Catalogue needs an edition')!
    const identified = await send({ ...action, summary: 'Second edition', reason: 'A second imprint identifies the edition',
      correction: { checkpointId: current.id, updatedAt: current.updatedAt } })
    expect(judgments(identified).filter(row => row.title === action.summary)).toHaveLength(1)
    expect(judgments(identified).find(row => row.id === child.id)?.status).toBe('stale')
    const correctedChild = await send({ ...draft, title: 'Catalogue', correction: { judgmentId: child.id },
      summary: 'Catalogue may use the imprint', reason: 'An edition has been identified' })
    expect(judgments(correctedChild).find(row => row.id === child.id)?.status).toBe('superseded')
    await expect(send({ ...draft, correction: { judgmentId: child.id } })).rejects.toThrow('active or stale')
    expect(controller.view('parent')).toEqual(correctedChild)
  })

  it('copies checkpoint sources at judgment time and keeps comparisons tied to their own observations', async () => {
    const reader = vi.fn<NonNullable<ConstructorParameters<typeof SecurityController>[6]>>(async (_id, request) => {
      if (request.kind !== 'checkpoint-quote' || request.quote !== 'rows') throw new CheckpointQuoteError('Unknown excerpt')
      const quote = request.wholeLine ? 'rows=2' : request.quote
      return { callId: 'listing', resultSeq: 7, title: 'Listing', bytes: Buffer.from(quote), checkpointQuote: quote, incomplete: true }
    })
    const { controller, assetId, send } = await harness(reader)
    controller.providers.register(new BinaryProvider())
    const evidence = await controller.observe('parent', { provider: 'binary', operation: 'hex', assetId, environmentId: 'local',
      parameters: {}, impact: 'observe' }, 'header', new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing fixture evidence')
    const note = { quote: 'rows', wholeLine: true, scope: 'Index listing', unknown: 'Contents' }
    const checkpoint = { kind: 'checkpoint' as const, phase: 'recon' as const, title: 'Index', reason: 'Check length',
      summary: 'Two rows', next: 'Read contents', evidenceIds: [evidence.value.id], findingIds: [], observations: [note] }
    const saved = (await send(checkpoint)).records.find(item => item.kind === 'checkpoint')!.value
    const comparison = { criterion: 'Exactly two rows', result: 'Two rows in the index', outcome: 'supports' as const }
    const judge = { kind: 'judge' as const, title: 'Two rows listed', comparison }
    const copied = judgments(await send({ ...judge, checkpointId: saved.id }))[0]!
    expect(copied).toMatchObject({ checkpoint: { id: saved.id, updatedAt: saved.updatedAt }, evidenceIds: [evidence.value.id],
      observations: [{ sessionId: 'parent', callId: 'listing', resultSeq: 7, quote: 'rows=2' }], comparison })
    expect(reader).toHaveBeenCalledTimes(1)
    await send({ ...checkpoint, summary: 'Scope changed', observations: [], evidenceIds: [] })
    expect(judgments(controller.view('parent'))).toEqual([copied])
    const prior = controller.view('parent')
    await expect(send(judge)).rejects.toThrow('Cite')
    await expect(send({ ...judge, dependsOn: [copied.id] })).rejects.toThrow('Cite')
    await expect(send({ ...judge, checkpointId: saved.id })).rejects.toThrow('Cite')
    await expect(send({ ...judge, checkpointId: saved.id, observations: [note] })).rejects.toThrow('checkpointId')
    await expect(send({ ...judge, checkpointId: saved.id, evidenceIds: [evidence.value.id] })).rejects.toThrow('checkpointId')
    await expect(send({ ...judge, replaces: copied.id, reason: 'New count', observations: [note, { ...note, quote: 'missing' }] }))
      .rejects.toThrow('Unknown excerpt')
    expect(controller.view('parent')).toEqual(prior)
    const contradicted = judgments(await send({ ...judge, title: 'Only one row', observations: [note],
      comparison: { ...comparison, outcome: 'contradicts' } })).find(row => row.title === 'Only one row')!
    expect(contradicted.observations).toEqual(copied.observations)
    await expect(send({ kind: 'judge', title: 'Summary', dependsOn: [contradicted.id] })).rejects.toThrow('Dependencies')
    const assessed = await send({ ...judge, title: 'Header alone is inconclusive', evidenceIds: [evidence.value.id, evidence.value.id],
      comparison: { ...comparison, outcome: 'inconclusive' } })
    expect(judgments(assessed).find(row => row.comparison?.outcome === 'inconclusive')?.evidenceIds).toEqual([evidence.value.id])
    expect(assessed.records.filter(item => item.kind === 'evidence' || item.kind === 'check')).toEqual([evidence])
  })

  it('restricts judgment changes and their sources and dependencies to the coordinating project', async () => {
    const { controller, journal, send, assetId } = await harness()
    const claim = { kind: 'judge' as const, title: 'The listing may be partial' }
    const source = judgments(await send(claim))[0]!
    await send({ kind: 'checkpoint', phase: 'recon', title: 'Index', summary: 'Partial', reason: 'Check scope',
      next: 'Read contents', evidenceIds: [], findingIds: [] })
    const checkpointId = controller.checkpointId('parent')
    controller.providers.register(new BinaryProvider())
    const evidence = await controller.observe('parent', { provider: 'binary', operation: 'hex', assetId, environmentId: 'local',
      parameters: {}, impact: 'observe' }, 'header', new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing fixture evidence')
    await bindDelegatedChild(controller, 'parent', 'child', assetId, 'reverse-analyst')
    await send({ kind: 'create', title: 'Other collection', objective: 'Check index', environmentIds: ['local'], maxAttempts: 1 }, true, 'other')
    const before = journal.view()
    expect(judgments(controller.view('other'))).toEqual([])
    await expect(send(claim, false, 'child')).rejects.toThrow('role')
    await expect(send({ kind: 'withdraw-judgment', id: source.id, reason: 'Correction' }, false, 'child')).rejects.toThrow('role')
    await expect(send({ ...claim, dependsOn: [source.id] }, false, 'other')).rejects.toThrow('Dependencies')
    await expect(send({ ...claim, replaces: source.id, reason: 'Correction' }, false, 'other')).rejects.toThrow('active or stale')
    await expect(send({ kind: 'withdraw-judgment', id: source.id, reason: 'Correction' }, false, 'other')).rejects.toThrow('active or stale')
    await expect(send({ ...claim, checkpointId }, false, 'other')).rejects.toThrow('foreign')
    await expect(send({ ...claim, evidenceIds: [evidence.value.id] }, false, 'other')).rejects.toThrow('foreign')
    expect(journal.view()).toEqual(before)
  })

  it('stores auxiliary script evidence idempotently and rejects foreign assets and stopped projects', async () => {
    const { controller, assetId, send, artifacts } = await harness()
    const bytes = Buffer.from('[{"call":"python analysis.py","result":"observed"}]')
    const signal = new AbortController().signal
    const first = await controller.captureAnalysis('parent', assetId, ['script-call'], bytes, signal)
    expect(await controller.captureAnalysis('parent', assetId, ['script-call'], bytes, signal)).toEqual(first)
    if (first.kind !== 'evidence') throw new Error('Evidence required')
    expect(first.value).toMatchObject({ provider: 'session-tool', incomplete: true, source: { sessionId: 'parent', callId: 'script-call' } })
    expect(first.value.method).toBeUndefined()
    expect(first.value.planId).toBeUndefined()
    expect(await artifacts.read(first.value.artifact)).toEqual(bytes)
    await expect(controller.captureAnalysis('parent', 'foreign', ['script-call'], bytes, signal)).rejects.toThrow('scope')
    const assignment = await controller.admitDelegation('parent', 'review-script-log', { assetId, role: 'reviewer', task: 'review',
      question: 'Review the supplied script log', criterion: 'Report evidence limitations', inputEvidenceIds: [first.value.id] })
    await controller.bindDelegationChild(assignment.id, 'reviewer')
    await expect(controller.captureAnalysis('reviewer', assetId, ['call'], bytes, signal)).rejects.toThrow('role')
    await controller.settleDelegation(assignment.id, { status: 'completed', report: {
      summary: 'Script log reviewed', evidenceIds: [first.value.id],
      uncertainty: 'No complete implementation evidence', nextSteps: ['Inspect the implementation'] } })
    await send({ kind: 'finding', finding: { assetId, title: 'Script hypothesis', explanation: 'Script observation requires confirmation',
      conditions: 'Unverified input conditions', evidenceIds: [first.value.id], status: 'suspected', review: '' } })
    const finding = controller.view('parent').records.find(item => item.kind === 'finding')!
    if (finding.kind !== 'finding') throw new Error('Finding required')
    const review = { findingId: finding.value.id, findingHash: findingHash(finding.value), basis: 'static' as const,
      supportingEvidenceIds: [first.value.id], opposingEvidenceIds: [], explanation: 'The log alone cannot establish implementation behavior',
      uncertainty: 'Implementation coverage missing' }
    const proposed = await controller.review('reviewer', { ...review, verdict: 'confirmed' })
    const confirmation = proposed.records.find(item => item.kind === 'review')!
    if (confirmation.kind !== 'review') throw new Error('Review required')
    await expect(send({ kind: 'conclude', reviewId: confirmation.value.id })).rejects.toThrow()
    const reviewed = await controller.review('reviewer', { ...review, verdict: 'inconclusive' })
    const assessment = reviewed.records.findLast(item => item.kind === 'review')!
    if (assessment.kind !== 'review') throw new Error('Review required')
    await send({ kind: 'conclude', reviewId: assessment.value.id })
    await send({ kind: 'complete-task', results: [{ title: '分析结果', result: '已记录观察。', evidenceIds: [first.value.id] }], limitations: '实现未验证。' })
    await send({ kind: 'report' })
    expect(controller.view('parent').records.some(item => item.kind === 'report')).toBe(true)
    await send({ kind: 'stop' }, true)
    await expect(controller.captureAnalysis('parent', assetId, ['next'], bytes, signal)).rejects.toThrow('stopped')
  })
  it('removes projects reversibly, detaches their sessions and preserves their assets', async () => {
    const { controller, journal, send } = await harness()
    const id = controller.binding('parent')!.engagementId
    const manage = (action: unknown) => controller.manageProject(id,
      { operationId: randomUUID(), expectedRevision: journal.view().revision, action })
    const original = controller.projects()[0]!
    const { mainSessionId: _primary, ...legacy } = original
    await journal.commit(randomUUID(), undefined, { legacy: id }, () => [{ kind: 'engagement', value: legacy }])
    expect(controller.mainSession(id)).toBe('parent')
    await send({ kind: 'select', engagementId: id }, true, 'secondary')
    expect(controller.restartView('secondary').records).toEqual([])
    await manage({ kind: 'rename', title: 'Short name' })
    expect(controller.projects()[0]!.title).toBe('Short name')
    await manage({ kind: 'archive' })
    expect(controller.projects()).toEqual([])
    expect(controller.projects(true)[0]).toMatchObject({ archived: true, stopped: true })
    expect(controller.binding('parent')).toBeUndefined()
    expect(controller.restartView('parent').records).toContainEqual(expect.objectContaining({ kind: 'engagement' }))
    expect(controller.projectView(id).records.some(item => item.kind === 'asset')).toBe(true)
    await expect(send({ kind: 'select', engagementId: id }, true)).rejects.toThrow(/removed|archived/i)
    await manage({ kind: 'restore' })
    expect(controller.projects()[0]).toMatchObject({ archived: false, stopped: true })
    await send({ kind: 'select', engagementId: id }, true)
    expect(controller.binding('parent')?.engagementId).toBe(id)
  })

  it('permanently erases task history and unshared content while retaining shared samples', async () => {
    const { controller, journal, artifacts, send, assetId, root, ctx } = await harness()
    const id = controller.binding('parent')!.engagementId
    const sample = controller.view('parent').records.find(item => item.kind === 'asset')!
    if (sample.kind !== 'asset' || !('artifact' in sample.value)) throw new Error('Expected file asset')
    const shared = sample.value.artifact
    const evidence = await controller.captureAnalysis('parent', assetId, ['original'], Buffer.from('private observation'), new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Expected evidence')
    await send({ kind: 'create', title: 'Other task', objective: 'Keep shared sample', environmentIds: ['local'], maxAttempts: 3 }, true, 'other')
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'shared' }, false, 'other')
    const manage = (action: unknown) => controller.manageProject(id,
      { operationId: randomUUID(), expectedRevision: journal.view().revision, action })
    const notifications: string[] = []
    journal.subscribeAll(() => {
      notifications.push('directory')
      throw new Error('Directory listener failed')
    })
    journal.subscribeSelection('parent', () => { notifications.push('selection') })
    journal.subscribe(id, () => { notifications.push('project') })
    await expect(manage({ kind: 'purge' })).rejects.toThrow(/Delete the task/)
    await manage({ kind: 'archive' })
    expect(notifications.splice(0)).toEqual(['directory', 'selection', 'project'])
    await expect(controller.manageProject('unknown', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      action: { kind: 'purge' } })).rejects.toThrow(/Unknown project/)
    await expect(controller.manageProject(id, { operationId: randomUUID(), expectedRevision: 0,
      action: { kind: 'purge' } })).rejects.toThrow(/state changed/)
    const request = { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } }
    await controller.manageProject(id, request)
    await controller.manageProject(id, request)
    expect(notifications).toEqual(['directory', 'selection', 'project'])
    const stored = await readFile(join(root, 'security_workbench.json'), 'utf8')
    expect(stored).not.toContain('private observation')
    expect(stored).not.toContain('"title":"Lab"')
    expect(controller.projects(true).map(item => item.title)).toEqual(['Other task'])
    expect(controller.binding('parent')).toBeUndefined()
    expect(() => controller.projectView(id)).toThrow(/Unknown/)
    await expect(artifacts.read(evidence.value.artifact)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await artifacts.read(shared)).toString()).toBe('MZ owned fixture')
    expect(await readFile(join(root, 'sample.exe'), 'utf8')).toBe('MZ owned fixture')
    await expect(manage({ kind: 'restore' })).rejects.toThrow(/Unknown/)
    await journal.close()
    const reopened = await openSecurityJournal(ctx)
    try {
      expect(reopened.view().records.some(item => item.kind === 'engagement' ? item.value.id === id : item.value.engagementId === id)).toBe(false)
      expect(reopened.pendingPurges()).toEqual([])
    } finally { await reopened.close() }
  })
  it('resumes pending permanent cleanup after reopening without restoring deleted records', async () => {
    const { controller, journal, artifacts, ctx, assetId, root } = await harness()
    const id = controller.binding('parent')!.engagementId
    const sample = controller.view('parent').records.find(item => item.kind === 'asset')!
    if (sample.kind !== 'asset' || !('artifact' in sample.value)) throw new Error('Expected file asset')
    const artifact = sample.value.artifact
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    const remove = vi.spyOn(artifacts, 'remove').mockRejectedValueOnce(new Error('Cleanup interrupted'))
    await expect(controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } })).rejects.toThrow('Cleanup interrupted')
    expect(journal.pendingPurges()).toHaveLength(1)
    expect(journal.view().records.some(item => item.kind === 'asset' && item.value.id === assetId)).toBe(false)
    remove.mockRestore()
    await journal.close()
    const reopened = await openSecurityJournal(ctx)
    try {
      const recoveredStore = new ArtifactStore(root, 65536)
      const recovered = new SecurityController(reopened, recoveredStore, controller.options)
      await recovered.recover()
      expect(recovered.projects(true)).toEqual([])
      expect(reopened.pendingPurges()).toEqual([])
      await expect(recoveredStore.read(artifact)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await reopened.close() }
  })
  it('keeps a pending cleanup artifact that another task imported before restart', async () => {
    const { controller, journal, artifacts, ctx, root, send } = await harness()
    const id = controller.binding('parent')!.engagementId
    const sample = controller.view('parent').records.find(item => item.kind === 'asset')!
    if (sample.kind !== 'asset' || !('artifact' in sample.value)) throw new Error('Expected file asset')
    const shared = sample.value.artifact
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    const remove = vi.spyOn(artifacts, 'remove').mockRejectedValueOnce(new Error('Cleanup interrupted'))
    await expect(controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } })).rejects.toThrow('Cleanup interrupted')
    remove.mockRestore()
    await send({ kind: 'create', title: 'New owner', objective: 'Reuse sample', environmentIds: ['local'], maxAttempts: 3 }, true, 'new-owner')
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'Reused' }, false, 'new-owner')
    await journal.close()
    const reopened = await openSecurityJournal(ctx)
    try {
      const store = new ArtifactStore(root, 65536)
      const recovered = new SecurityController(reopened, store, controller.options)
      await recovered.recover()
      expect((await store.read(shared)).toString()).toBe('MZ owned fixture')
      expect(reopened.pendingPurges()).toEqual([])
    } finally { await reopened.close() }
  })
  it('waits for evidence publication before measuring unshared content', async () => {
    const { controller, journal, artifacts, send, assetId } = await harness()
    const id = controller.binding('parent')!.engagementId
    const bytes = Buffer.from('shared evidence in flight')
    const signal = new AbortController().signal
    const original = await controller.captureAnalysis('parent', assetId, ['original'], bytes, signal)
    if (original.kind !== 'evidence') throw new Error('Expected evidence')
    await send({ kind: 'create', title: 'Other task', objective: 'Keep evidence', environmentIds: ['local'], maxAttempts: 3 }, true, 'other')
    await send({ kind: 'import', path: join(controller.options.importRoots[0]!, 'sample.exe'), label: 'shared' }, false, 'other')
    const otherAsset = controller.view('other').records.find(item => item.kind === 'asset')!
    if (otherAsset.kind !== 'asset') throw new Error('Expected asset')
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const put = artifacts.put.bind(artifacts)
    vi.spyOn(artifacts, 'put').mockImplementationOnce(async (...args) => {
      const artifact = await put(...args)
      entered.resolve(undefined)
      await release.promise
      return artifact
    })
    const publishing = controller.captureAnalysis('other', otherAsset.value.id, ['in-flight'], bytes, signal)
    await entered.promise
    const purge = vi.spyOn(journal, 'purge')
    const deleting = controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision + 1, action: { kind: 'purge' } })
    try { expect(purge).not.toHaveBeenCalled() }
    finally { release.resolve(undefined) }
    const evidence = await publishing
    await deleting
    if (evidence.kind !== 'evidence') throw new Error('Expected evidence')
    expect(await artifacts.read(evidence.value.artifact)).toEqual(bytes)
    expect(controller.projects(true).map(item => item.title)).toEqual(['Other task'])
  })
  it('publishes later evidence only after permanent content cleanup settles', async () => {
    const { controller, journal, artifacts, send, assetId } = await harness()
    const id = controller.binding('parent')!.engagementId
    const bytes = Buffer.from('recreated after cleanup')
    const signal = new AbortController().signal
    const original = await controller.captureAnalysis('parent', assetId, ['original'], bytes, signal)
    if (original.kind !== 'evidence') throw new Error('Expected evidence')
    await send({ kind: 'create', title: 'Other task', objective: 'Keep evidence', environmentIds: ['local'], maxAttempts: 3 }, true, 'other')
    await send({ kind: 'import', path: join(controller.options.importRoots[0]!, 'sample.exe'), label: 'shared' }, false, 'other')
    const otherAsset = controller.view('other').records.find(item => item.kind === 'asset')!
    if (otherAsset.kind !== 'asset') throw new Error('Expected asset')
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const remove = artifacts.remove.bind(artifacts)
    vi.spyOn(artifacts, 'remove').mockImplementationOnce(async (hash) => {
      entered.resolve(undefined)
      await release.promise
      await remove(hash)
    })
    const deleting = controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } })
    await entered.promise
    const put = vi.spyOn(artifacts, 'put')
    const publishing = controller.captureAnalysis('other', otherAsset.value.id, ['after-cleanup'], bytes, signal)
    try { expect(put).not.toHaveBeenCalled() }
    finally { release.resolve(undefined) }
    await deleting
    const evidence = await publishing
    if (evidence.kind !== 'evidence') throw new Error('Expected evidence')
    expect(await artifacts.read(evidence.value.artifact)).toEqual(bytes)
  })
  it('removes source members and the stored manifest while preserving the original input', async () => {
    const { controller, journal, artifacts } = await harness()
    const id = controller.binding('parent')!.engagementId
    const imported = await controller.importMaterials('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'text', name: 'owned.ts', text: 'export const owned = true\n' } })
    const source = imported.records.find(item => item.kind === 'asset' && 'kind' in item.value && item.value.kind === 'source')!
    if (source.kind !== 'asset' || !('kind' in source.value) || source.value.kind !== 'source') throw new Error('Expected source')
    const manifest = sourceManifestSchema.parse(JSON.parse((await artifacts.read(source.value.artifact)).toString('utf8')))
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'archive' } })
    await controller.manageProject(id, { operationId: randomUUID(), expectedRevision: journal.view().revision, action: { kind: 'purge' } })
    await expect(artifacts.read(source.value.artifact)).rejects.toMatchObject({ code: 'ENOENT' })
    for (const file of manifest.files) await expect(artifacts.read(file.artifact)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('imports pasted text into a new task without losing whitespace and rejects oversized input atomically', async () => {
    const { controller, journal, artifacts } = await harness()
    const task = { title: 'Notes', objective: 'Inspect notes', environmentIds: ['local'], maxAttempts: 3 }
    const input = (text: string) => ({ operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'text', name: 'notes.txt', text }, task })
    await expect(controller.importMaterials('new-task', input('x'.repeat(65537)))).rejects.toThrow(/byte limit/)
    expect(controller.binding('new-task')).toBeUndefined()
    const text = '  中文代码\n  return input;\n'
    const view = await controller.importMaterials('new-task', input(text))
    const asset = view.records.find(item => item.kind === 'asset')!
    if (asset.kind !== 'asset' || !('kind' in asset.value) || asset.value.kind !== 'source') throw new Error('Expected source asset')
    const manifest = sourceManifestSchema.parse(JSON.parse((await artifacts.read(asset.value.artifact)).toString()))
    expect((await artifacts.read(manifest.files[0]!.artifact)).toString()).toBe(text)
  })

  it('limits an operator path grant to that import while model imports retain configured roots', async () => {
    const { controller, journal, send } = await harness()
    const external = await mkdtemp(join(tmpdir(), 'dsh-selected-material-'))
    onTestFinished(() => rm(external, { recursive: true, force: true }))
    const path = join(external, 'code.txt')
    await writeFile(path, 'const owned = true')
    await expect(send({ kind: 'import-source', label: 'outside', path })).rejects.toThrow(/outside/)
    const view = await controller.importMaterials('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'path', path: external } })
    expect(view.records.filter(item => item.kind === 'asset')).toHaveLength(2)
    await expect(send({ kind: 'import-source', label: 'outside', path })).rejects.toThrow(/outside/)
    await expect(controller.importMaterials('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'files', directory: true, files: [{ name: '../escape.js', base64: 'eA==' }] } })).rejects.toThrow()
  })

  it('imports adapter inputs from the selected task workspace without granting sibling tasks access', async () => {
    const { controller, send, artifacts } = await harness()
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-adapter-workspace-'))
    onTestFinished(() => rm(workspace, { recursive: true, force: true }))
    const outside = await mkdtemp(join(tmpdir(), 'dsh-unselected-workspace-'))
    onTestFinished(() => rm(outside, { recursive: true, force: true }))
    const outsidePath = join(outside, 'sample.exe')
    await writeFile(outsidePath, Buffer.from('MZ unselected sample'))
    const path = join(workspace, 'sample.exe')
    await writeFile(path, Buffer.from('MZ workspace sample'))
    await controller.createWorkspaceTask(SessionId('workspace'), 'workspace-task', workspace, { title: 'Binary' },
      async () => ({ environmentIds: ['local'], maxAttempts: 3 }))
    await send({ kind: 'import', path, label: 'Binary' }, false, 'workspace')
    const sample = controller.view('workspace').records.find(item => item.kind === 'asset' && !('kind' in item.value))
    expect(sample?.value).toMatchObject({ format: 'pe', identity: 'measured' })
    if (sample?.kind !== 'asset' || !('artifact' in sample.value)) throw new Error('Missing imported file')
    expect((await artifacts.read(sample.value.artifact)).toString()).toBe('MZ workspace sample')
    await send({ kind: 'import-source', path, label: 'Source snapshot' }, false, 'workspace')
    for (const kind of ['import', 'import-source'] as const) {
      await expect(send({ kind, path, label: 'Foreign workspace' })).rejects.toThrow('outside')
      await expect(send({ kind, path: outsidePath, label: 'Escape' }, false, 'workspace')).rejects.toThrow('outside')
    }
  })

  it('exposes binary directory members and reuses saved members after the original path disappears', async () => {
    const { controller, journal, artifacts, send } = await harness()
    const view = await controller.importMaterials('parent', { operationId: randomUUID(), expectedRevision: journal.view().revision,
      material: { kind: 'files', directory: true, files: [
        { name: 'bundle/app.elf', base64: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0]).toString('base64') },
        { name: 'bundle/note.txt', base64: Buffer.from('saved original text').toString('base64') },
      ] } })
    const source = view.records.find(item => item.kind === 'asset' && 'kind' in item.value && item.value.kind === 'source')!
    if (source.kind !== 'asset') throw new Error('Missing source')
    const binary = view.records.find(item => item.kind === 'asset' && !('kind' in item.value) && item.value.parentId === source.value.id)
    expect(binary).toMatchObject({ kind: 'asset', value: { label: 'bundle/app.elf', format: 'elf' } })
    const before = view.records.filter(item => item.kind === 'asset').length
    await send({ kind: 'import-member', assetId: source.value.id, path: 'bundle/app.elf', label: 'existing' })
    expect(controller.view('parent').records.filter(item => item.kind === 'asset')).toHaveLength(before)
    await send({ kind: 'import-member', assetId: source.value.id, path: 'bundle/note.txt', label: 'saved note' })
    const note = controller.view('parent').records.find(item => item.kind === 'asset' && item.value.label === 'saved note')!
    if (note.kind !== 'asset' || !('artifact' in note.value)) throw new Error('Missing member')
    expect((await artifacts.read(note.value.artifact)).toString()).toBe('saved original text')
    for (const path of ['../outside', '/bundle/note.txt', 'bundle/absent.bin'])
      await expect(send({ kind: 'import-member', assetId: source.value.id, path, label: 'invalid' })).rejects.toThrow('not present')
    await expect(send({ kind: 'import-member', assetId: 'foreign', path: 'bundle/app.elf', label: 'invalid' })).rejects.toThrow('foreign')
  })


  it('initializes simultaneous tasks independently without a shared revision conflict', async () => {
    const { controller, journal } = await harness()
    const action = { kind: 'create' as const, title: 'Task', objective: 'Inspect the source', environmentIds: ['local'], maxAttempts: 3 }
    const signal = new AbortController().signal
    await Promise.all([
      controller.admitTask('first-task', 'intake-first', action, signal),
      controller.admitTask('second-task', 'intake-second', action, signal),
    ])
    const first = controller.binding('first-task')
    const second = controller.binding('second-task')
    expect(first?.role).toBe('coordinator')
    expect(second?.role).toBe('coordinator')
    expect(first?.engagementId).not.toBe(second?.engagementId)
    expect(journal.view().records.filter(item => item.kind === 'engagement')).toHaveLength(3)
    const revision = journal.view().revision
    await controller.admitTask('first-task', 'intake-first', action, signal)
    expect(journal.view().revision).toBe(revision)
  })

  it('registers an admitted literal HTTP target with the new task', async () => {
    const { controller } = await harness()
    const action = { kind: 'create' as const, title: 'Local target', objective: 'Inspect the target',
      environmentIds: ['local'], maxAttempts: 3, target: { environmentId: 'local', label: 'Loopback target',
        origin: 'http://127.0.0.1:18081', pathPrefix: '/', allowedAddresses: ['127.0.0.1'] } }
    const admitted = await controller.admitTask('target-task', 'intake-target', action, new AbortController().signal)
    expect(admitted.records.find(item => item.kind === 'asset')?.value).toMatchObject({ kind: 'external-web',
      label: 'Loopback target', origin: 'http://127.0.0.1:18081', pathPrefix: '/', allowedAddresses: ['127.0.0.1'] })
  })

  it('adds a selected Kali environment when registering a Web target in an existing task', async () => {
    const { send } = await harness()
    const updated = await send({ kind: 'external-web-target', environmentId: 'kali', label: 'Kali target',
      origin: 'http://172.18.0.2:8080', pathPrefix: '/', allowedAddresses: ['172.18.0.0/16'] }, true)
    const engagement = updated.records.find(item => item.kind === 'engagement')
    if (engagement?.kind !== 'engagement') throw new Error('Missing project')
    expect(engagement.value.environmentIds).toEqual(['local', 'kali'])
    expect(updated.records.find(item => item.kind === 'asset' && 'kind' in item.value && item.value.kind === 'external-web')?.value)
      .toMatchObject({ environmentId: 'kali', origin: 'http://172.18.0.2:8080' })
  })

  it('keeps the first project when two admitted messages target the same Session', async () => {
    const { controller, journal } = await harness()
    const action = { kind: 'create' as const, title: 'First task', objective: 'Inspect the source', environmentIds: ['local'], maxAttempts: 3 }
    const signal = new AbortController().signal
    await Promise.all([
      controller.admitTask('new-task', 'intake-first', action, signal),
      controller.admitTask('new-task', 'intake-second', { ...action, title: 'Second task' }, signal),
    ])
    expect(journal.view().records.filter(item => item.kind === 'engagement')).toHaveLength(2)
    expect(controller.view('new-task').records.find(item => item.kind === 'engagement')?.value)
      .toMatchObject({ title: 'First task' })
  })

  it('preserves a leave operation committed before a queued task admission', async () => {
    const { controller, journal, send } = await harness()
    const action = { kind: 'create' as const, title: 'New task', objective: 'Inspect the source', environmentIds: ['local'], maxAttempts: 3 }
    await Promise.all([
      send({ kind: 'leave' }, true),
      controller.admitTask('parent', 'intake-after-leave', action, new AbortController().signal),
    ])
    expect(controller.binding('parent')).toBeUndefined()
    expect(controller.view('parent').records).toEqual([])
    expect(journal.view().records.find(item => item.kind === 'binding' && item.value.sessionId === 'parent')?.value)
      .toMatchObject({ active: false })
    expect(journal.view().records.filter(item => item.kind === 'engagement')).toHaveLength(1)
  })

  it('cancels an intake waiting behind another journal commit without creating a project', async () => {
    const { controller, journal } = await harness()
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const blocker = journal.commit('hold-intake', undefined, { test: 'hold-intake' }, async (view) => {
      entered.resolve(undefined)
      await release.promise
      return view.records.filter(item => item.kind === 'binding' && item.value.sessionId === 'parent')
    })
    onTestFinished(async () => { release.resolve(undefined); await blocker })
    await entered.promise
    const abort = new AbortController()
    const action = { kind: 'create' as const, title: 'Cancelled task', objective: 'Inspect the source', environmentIds: ['local'], maxAttempts: 3 }
    const pending = controller.admitTask('cancelled-task', 'intake-cancelled', action, abort.signal)
    const rejected = expect(pending).rejects.toThrow('Task cancelled')
    abort.abort(new Error('Task cancelled'))
    release.resolve(undefined)
    await blocker
    await rejected
    expect(controller.binding('cancelled-task')).toBeUndefined()
    expect(journal.view().records.filter(item => item.kind === 'engagement')).toHaveLength(1)
    await expect(controller.admitTask('cancelled-task', 'intake-aborted', action, abort.signal)).rejects.toThrow('Task cancelled')
  })

  it('rejects task resources absent from the deployment', async () => {
    const { controller } = await harness()
    await expect(controller.admitTask('new-task', 'intake-unavailable', {
      kind: 'create', title: 'Task', objective: 'Inspect the source', environmentIds: ['unknown'], maxAttempts: 3,
    }, new AbortController().signal)).rejects.toThrow('Unknown environment')
    expect(controller.binding('new-task')).toBeUndefined()
  })

  it('leaves a project without deleting its records and can select it again', async () => {
    const { controller, send, journal } = await harness()
    const original = controller.binding('parent')?.engagementId
    expect(original).toBeDefined()
    await expect(send({ kind: 'leave' })).rejects.toThrow(/operator/)
    await send({ kind: 'leave' }, true)
    expect(controller.binding('parent')).toBeUndefined()
    expect(controller.view('parent').records).toEqual([])
    expect(journal.view().records.some(item => item.kind === 'engagement' && item.value.id === original)).toBe(true)
    await expect(send({ kind: 'stop' })).rejects.toThrow(/Select a security project/)
    await send({ kind: 'select', engagementId: original! }, true)
    expect(controller.view('parent').records.some(item => item.kind === 'asset')).toBe(true)
  })

  it('returns the committed evidence for exact static retries and rejects changed retries', async () => {
    const { controller, assetId } = await harness()
    const run = vi.fn(async () => ({ bytes: Buffer.from('result'), mediaType: 'text/plain', summary: 'result', incomplete: false, toolVersion: 'fixture' }))
    controller.providers.register({ id: 'tool-adapter', operations: ['ghidra-headless.functions'], resolve: request => request, run })
    const request = { provider: 'tool-adapter', operation: 'ghidra-headless.functions', assetId, environmentId: 'local', parameters: {}, impact: 'observe' as const }
    const signal = new AbortController().signal
    const first = await controller.observe('parent', request, 'retry', signal)
    expect(await controller.observe('parent', request, 'retry', signal)).toEqual(first)
    expect(controller.view('parent').records).toContainEqual(first)
    expect(run).toHaveBeenCalledTimes(1)
    await expect(controller.observe('parent', { ...request, parameters: { offset: 1 } }, 'retry', signal)).rejects.toThrow(/different|changed/i)
  })

  it('allows independent source reads while joining identical pending observations', async () => {
    const { controller, assetId } = await harness()
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    let ready!: () => void
    const both = new Promise<void>((resolve) => { ready = resolve })
    let entered = 0
    const run = vi.fn(async () => {
      if (++entered === 2) ready()
      await hold
      return { bytes: Buffer.from('read'), mediaType: 'text/plain', summary: 'read', incomplete: false, toolVersion: 'fixture' }
    })
    controller.providers.register({ id: 'source', resourceKey: () => null, operations: ['read'], resolve: request => request, run })
    const request = { provider: 'source', operation: 'read', assetId, environmentId: 'local', parameters: {}, impact: 'observe' as const }
    const signal = new AbortController().signal
    const first = controller.observe('parent', request, 'a', signal)
    const retry = controller.observe('parent', request, 'a', signal)
    const other = controller.observe('parent', request, 'b', signal)
    await both
    release()
    const [a, again, b] = await Promise.all([first, retry, other])
    expect(a).toEqual(again)
    expect(a).not.toEqual(b)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('measures imported bytes and rejects foreign paths and corrupt artifacts', async () => {
    const { artifacts, controller, root } = await harness()
    const record = controller.view('parent').records.find(item => item.kind === 'asset')!
    if (record.kind !== 'asset' || !('artifact' in record.value)) throw new Error('Missing sample')
    expect(record.value.identity).toBe('measured')
    expect((await artifacts.read(record.value.artifact)).toString()).toBe('MZ owned fixture')
    await expect(artifacts.import(join(root, 'sample.exe'), [join(root, 'artifacts')])).rejects.toThrow(/outside/)
    await writeFile(join(root, 'artifacts', record.value.artifact.sha256), 'changed')
    await expect(artifacts.read(record.value.artifact)).rejects.toThrow(/mismatch/)
  })

  it('commits once for exact retries and rejects stale or changed commands', async () => {
    const { controller, journal, root } = await harness()
    const command = { operationId: 'stop-once', expectedRevision: journal.view().revision, action: { kind: 'stop' } }
    const first = await controller.command('parent', command)
    expect((await controller.command('parent', command)).revision).toBe(first.revision)
    await expect(controller.command('parent', { ...command, action: { kind: 'resume' } }, true)).rejects.toThrow(
      /different input/,
    )
    await expect(
      controller.command('parent', { ...command, operationId: 'another', action: { kind: 'resume' } }, true),
    ).rejects.toThrow(/changed/)
    const saved = JSON.parse(await readFile(join(root, 'security_workbench.json'), 'utf8')) as { tables: { commits: unknown } }
    expect(saved.tables.commits).toBeDefined()
  })

  it('requires an operator for approval and narrows child authority independently of ancestry', async () => {
    const { controller, send, assetId } = await harness()
    await bindDelegatedChild(controller, 'parent', 'child', assetId, 'reconnaissance')
    expect(controller.binding('child')?.role).toBe('reconnaissance')
    await expect(send({ kind: 'stop' }, false, 'child')).rejects.toThrow(/role/)
    await expect(send({ kind: 'approve', planId: 'unknown' })).rejects.toThrow(/operator/)
    await expect(send({ kind: 'create', title: 'Unattended', objective: 'Create without an operator', environmentIds: ['local'], maxAttempts: 3 })).rejects.toThrow(/operator/)
    await expect(bindDelegatedChild(controller, 'child', 'grandchild', assetId, 'reviewer')).rejects.toThrow('Coordinator role required')
    expect(controller.view('unbound').records).toEqual([])
  })

  it('lets a bound session create and approve its own task under sessionSelfApprove', async () => {
    const { root, controller, send } = await harness(undefined, true)
    await send({ kind: 'create', title: 'Bench task', objective: 'Blind rediscovery', environmentIds: ['local'], maxAttempts: 6 }, false, 'bench')
    expect(controller.binding('bench')).toBeDefined()
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'bench sample' }, false, 'bench')
    const asset = controller.view('bench').records.find(item => item.kind === 'asset')!
    if (asset.kind !== 'asset') throw new Error('Fixture failed to import')
    controller.providers.register({ id: 'fixture', operations: ['inspect'], resolve: request => request,
      run: async () => ({ bytes: Buffer.from('{}'), mediaType: 'application/json', summary: 'observed', incomplete: false, toolVersion: 'fixture' }) })
    await send({
      kind: 'check', check: { assetId: asset.value.id, title: 'Inspect', phase: 'recon', criterion: 'One observation', dependencies: [], evidenceIds: [] },
    }, false, 'bench')
    const check = controller.view('bench').records.find(item => item.kind === 'check')!
    await send({
      kind: 'plan', checkId: check.value.id,
      operation: { provider: 'fixture', operation: 'inspect', assetId: asset.value.id, environmentId: 'local', parameters: {}, impact: 'observe' },
      hypothesis: 'Inspect once', expectedObservation: 'JSON', impact: 'Read', cleanup: 'None', durationMs: 1000,
    }, false, 'bench')
    const plan = controller.view('bench').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing plan')
    await send({ kind: 'approve', planId: plan.value.id }, false, 'bench')
    expect(controller.view('bench').records.find(item => item.kind === 'plan')?.value).toMatchObject({ status: 'approved' })
    await expect(send({ kind: 'leave' }, false, 'bench')).rejects.toThrow(/operator/)
  })

  it('starts a recently observed stopped managed container before approved mining execution and saves evidence', async () => {
    const { root, controller, send, journal } = await harness()
    const order: string[] = []
    const miningEnvironment: SecurityEnvironment = { id: 'dig', kind: 'docker', label: 'Dig', cwd: root,
      image: 'fixture-image:latest', tools: [{ id: 'cmake', command: 'cmake', versionArgs: ['--version'], source: 'Fixture' }] }
    controller.options.environments.push(miningEnvironment)
    const ensureRunning = vi.fn(async (environment: SecurityEnvironment) => {
      order.push('ensureRunning')
      if (!environment.containerId) {
        environment.containerId = 'fixture-container'
        environment.resolvedImageId = 'fixture-image@sha256:fixture'
      }
      return environment.containerId
    })
    const manager = {
      devices: async (environment: SecurityEnvironment) => ({
        environmentId: environment.id, checkedAt: Date.now(), checks: [], devices: [],
      }),
      inventory: async (environment: SecurityEnvironment) => { order.push('inventory'); return {
        environmentId: environment.id, kind: 'docker' as const, runtime: 'stopped' as const,
        detail: 'Managed container is stopped', checkedAt: Date.now(), workdir: '/workspace', tools: [],
      } },
      inspect: async () => ({ id: 'dig', ready: false, diagnostics: [], tools: [] }),
      start: async (environment: SecurityEnvironment) => {
        environment.containerId = 'fixture-container'
        environment.resolvedImageId = 'fixture-image@sha256:fixture'
        return 'fixture-container'
      },
      ensureRunning,
      stop: async () => {},
    }
    controller.environments.register({ id: 'local', manager })
    const observed = await manager.inventory(miningEnvironment)
    expect(observed.runtime).toBe('stopped')
    const run = vi.fn(async () => { order.push('run'); return { bytes: Buffer.from('built'), mediaType: 'application/json', summary: 'steps completed',
      incomplete: false, toolVersion: 'mining container fixture-image:latest', observationKind: 'implementation' as const } })
    controller.providers.register({ id: 'mining', operations: ['build'], resolve: request => request, run })
    await send({ kind: 'create', title: 'Dig task', objective: 'Sanitizer build', environmentIds: ['dig'], maxAttempts: 3,
      moduleSelection: { mode: 'manual', modules: ['mining'], reason: 'Mining container test' } }, true, 'digger')
    await send({ kind: 'import', path: join(root, 'sample.exe'), label: 'dig sample' }, false, 'digger')
    const asset = controller.view('digger').records.find(item => item.kind === 'asset')!
    if (asset.kind !== 'asset') throw new Error('Fixture failed to import')
    await send({
      kind: 'check', check: { assetId: asset.value.id, title: 'Build', phase: 'validation', criterion: 'Build settles', dependencies: [], evidenceIds: [] },
    }, false, 'digger')
    const check = controller.view('digger').records.find(item => item.kind === 'check')!
    await send({
      kind: 'plan', checkId: check.value.id,
      operation: { provider: 'mining', operation: 'build', assetId: asset.value.id, environmentId: 'dig',
        parameters: { sourceDir: root, buildTag: 'fixture-tag', steps: [{ tool: 'cmake', args: ['--version'] }] },
        impact: 'observe' },
      hypothesis: 'Build once', expectedObservation: 'Steps completed', impact: 'Write', cleanup: 'Build root only', durationMs: 1000,
    }, false, 'digger')
    const plan = controller.view('digger').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing plan')
    await send({ kind: 'approve', planId: plan.value.id }, true, 'digger')
    await controller.execute('digger', plan.value.id, randomUUID(), journal.view().revision, 'dig-call', new AbortController().signal)
    expect(miningEnvironment.containerId).toBe('fixture-container')
    expect(ensureRunning).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['inventory', 'ensureRunning', 'run'])
    const evidence = controller.view('digger').records.find(item => item.kind === 'evidence'
      && item.value.source.callId === 'dig-call')
    if (evidence?.kind !== 'evidence') throw new Error('Missing mining execution evidence')
    expect(evidence.value).toMatchObject({ provider: 'mining', operation: 'build', summary: 'steps completed' })
  })

  it('names the failing execution evidence in the thrown error and the execution record', async () => {
    const { controller, send, assetId, journal } = await harness()
    controller.providers.register({ id: 'failing', operations: ['request'], resolve: request => request,
      run: async () => ({ bytes: Buffer.from('build log output'), mediaType: 'text/plain', summary: 'step failed', incomplete: true,
        failure: 'Build step 1/2 failed: sh {"exitCode":2}', toolVersion: 'fixture' }) })
    await send({ kind: 'check', check: { assetId, title: 'Failing build', phase: 'validation', criterion: 'Build settles', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Missing check')
    await send({ kind: 'plan', checkId: check.value.id, operation: { provider: 'failing', operation: 'request', environmentId: 'local', assetId, parameters: {}, impact: 'observe' },
      hypothesis: 'The build links', expectedObservation: 'Steps complete', impact: 'None', cleanup: 'None', durationMs: 100 })
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing plan')
    await send({ kind: 'approve', planId: plan.value.id }, true)
    await expect(controller.execute('parent', plan.value.id, randomUUID(), journal.view().revision, 'fail-call', new AbortController().signal))
      .rejects.toThrow(/evidenceId: /)
    const execution = controller.view('parent').records.find(item => item.kind === 'execution')
    const evidence = controller.view('parent').records.find(item => item.kind === 'evidence')
    if (execution?.kind !== 'execution' || evidence?.kind !== 'evidence') throw new Error('Missing failure records')
    expect(execution.value.status).toBe('failed')
    expect(execution.value.detail).toContain(evidence.value.id)
  })

  it('does not complete checks without evidence or execute unapproved plans', async () => {
    const { controller, send, assetId, journal } = await harness()
    const run = vi.fn(async () => ({
      bytes: Buffer.from('observed'),
      mediaType: 'text/plain',
      summary: 'Observed fixture',
      incomplete: false,
      toolVersion: 'fixture',
    }))
    controller.providers.register({ id: 'fixture', operations: ['inspect'], resolve: request => request, run })
    await send({
      kind: 'check',
      check: {
        assetId,
        title: 'Inspect',
        phase: 'recon',
        criterion: 'Record the observation',
        dependencies: [],
        evidenceIds: [],
      },
    })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Missing check')
    await expect(send({ kind: 'finish', checkId: check.value.id, evidenceIds: [], rationale: 'done' })).rejects.toThrow(
      /evidence/,
    )
    await send({
      kind: 'plan',
      checkId: check.value.id,
      operation: {
        provider: 'fixture',
        operation: 'inspect',
        environmentId: 'local',
        assetId,
        parameters: {},
        impact: 'observe',
      },
      hypothesis: 'Observe the sample',
      expectedObservation: 'fixture',
      impact: 'Read only',
      cleanup: 'none',
      durationMs: 100,
    })
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Missing plan')
    await expect(
      controller.execute('parent', plan.value.id, 'run', journal.view().revision, 'call', new AbortController().signal),
    ).rejects.toThrow(/approved/)
    expect(run).not.toHaveBeenCalled()
    await send({ kind: 'approve', planId: plan.value.id }, true)
    const env = controller.options.environments[0]!
    const oldCwd = env.cwd
    env.cwd = oldCwd + '-changed'
    await expect(controller.execute('parent', plan.value.id, 'changed-env', journal.view().revision, 'call', new AbortController().signal)).rejects.toThrow(/configuration changed/)
    env.cwd = oldCwd
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 120000)
    try {
      await expect(controller.execute('parent', plan.value.id, 'expired', journal.view().revision, 'call', new AbortController().signal)).rejects.toThrow(/approved/)
      expect(run).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
    await controller.execute(
      'parent',
      plan.value.id,
      'run',
      journal.view().revision,
      'call',
      new AbortController().signal,
    )
    await controller.execute(
      'parent',
      plan.value.id,
      'run',
      journal.view().revision,
      'call',
      new AbortController().signal,
    )
    expect(run).toHaveBeenCalledTimes(1)
    const evidence = controller.view('parent').records.find(item => item.kind === 'evidence')
    expect(evidence).toMatchObject({ value: { incomplete: false, summary: 'Observed fixture' } })
    if (evidence?.kind !== 'evidence') throw new Error('Missing evidence')
    await send({ kind: 'finish', checkId: check.value.id, evidenceIds: [evidence.value.id], rationale: 'Observed fixture' })
    await send({ kind: 'check', check: { assetId, title: 'Review entry points', phase: 'surface', criterion: 'Document entry points', dependencies: [check.value.id], evidenceIds: [] } })
    const downstream = controller.view('parent').records.find(item => item.kind === 'check' && item.value.phase === 'surface')!
    if (downstream.kind !== 'check') throw new Error('Missing downstream check')
    await send({ kind: 'finish', checkId: downstream.value.id, evidenceIds: [evidence.value.id], rationale: 'Review fixture' })
    await send({ kind: 'reopen', checkId: check.value.id, rationale: 'New evidence requires another inventory' })
    expect(controller.view('parent').records.filter(item => item.kind === 'check').every(item => item.value.status === 'planned')).toBe(true)
    expect(controller.view('parent').records.find(item => item.kind === 'plan')).toMatchObject({ value: { status: 'revoked' } })

  })

  it.each(['throw', 'failure', 'cancelled', 'cancelled-before-commit', 'incomplete'] as const)('retains %s static observations without replaying their provider', async (outcome) => {
    const { controller, artifacts, assetId } = await harness()
    const abort = new AbortController()
    const bytes = Buffer.from('partial original observations')
    if (outcome === 'cancelled-before-commit') {
      const put = artifacts.put.bind(artifacts)
      vi.spyOn(artifacts, 'put').mockImplementationOnce(async (...args) => {
        const artifact = await put(...args)
        abort.abort(new Error('Collection cancelled before commit'))
        return artifact
      })
    }
    const run = vi.fn(async () => {
      if (outcome === 'throw') throw new Error('Provider rejected collection')
      if (outcome === 'cancelled') abort.abort(new Error('Collection cancelled'))
      return { bytes, mediaType: 'text/plain', summary: 'Partial observations', incomplete: true,
        toolVersion: 'fixture', ...(outcome === 'failure' ? { failure: 'Provider failed after collection' } : {}) }
    })
    controller.providers.register({ id: 'tool-adapter', operations: ['ghidra-headless.functions'], resolve: request => request, run })
    const operation: AnalysisOperation = { provider: 'tool-adapter', operation: 'ghidra-headless.functions', environmentId: 'local',
      assetId, parameters: {}, impact: 'observe' }
    const collect = () => controller.observe('parent', operation, 'failed-static', abort.signal)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (outcome === 'incomplete') await expect(collect()).resolves.toMatchObject({ kind: 'evidence', value: { incomplete: true } })
      else await expect(collect()).rejects.toThrow(/Provider|cancelled/)
    }
    expect(run).toHaveBeenCalledTimes(1)
    const evidence = controller.view('parent').records.filter(item => item.kind === 'evidence')
    expect(evidence).toHaveLength(1)
    expect(await artifacts.read(evidence[0]!.value.artifact)).toEqual(outcome === 'throw'
      ? Buffer.from('Provider rejected collection') : bytes)
    expect(evidence[0]!.value.failure === undefined).toBe(outcome === 'incomplete')
    await expect(controller.manageEnvironment('local', async () => 'released')).resolves.toBe('released')
  })

  it.each(['throw', 'failure', 'cancelled', 'cancelled-before-commit', 'incomplete'] as const)('retains %s execution output and replays its settled status', async (outcome) => {
    const { controller, artifacts, send, assetId, journal } = await harness()
    const abort = new AbortController()
    const bytes = Buffer.from('original validation output')
    if (outcome === 'cancelled-before-commit') {
      const put = artifacts.put.bind(artifacts)
      vi.spyOn(artifacts, 'put').mockImplementationOnce(async (...args) => {
        const artifact = await put(...args)
        abort.abort(new Error('Validation cancelled before commit'))
        return artifact
      })
    }
    const run = vi.fn(async () => {
      if (outcome === 'throw') throw new Error('Provider rejected validation')
      if (outcome === 'cancelled') abort.abort(new Error('Validation cancelled'))
      return { bytes, mediaType: 'text/plain', summary: 'Partial validation', incomplete: true,
        toolVersion: 'fixture', ...(outcome === 'failure' ? { failure: 'Provider failed after validation' } : {}) }
    })
    controller.providers.register({ id: 'fixture', operations: ['inspect'], resolve: request => request, run })
    await send({ kind: 'check', check: { assetId, title: 'Inspect', phase: 'validation', criterion: 'Record observations', dependencies: [], evidenceIds: [] } })
    const check = controller.view('parent').records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Expected check')
    await send({ kind: 'plan', checkId: check.value.id, operation: { provider: 'fixture', operation: 'inspect',
      environmentId: 'local', assetId, parameters: {}, impact: 'observe' }, hypothesis: 'Inspect target',
    expectedObservation: 'Bounded observations', impact: 'Read only', cleanup: 'None', durationMs: 100 })
    const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
    if (plan.kind !== 'plan') throw new Error('Expected plan')
    await send({ kind: 'approve', planId: plan.value.id }, true)
    const execute = () => controller.execute('parent', plan.value.id, 'failed-execution', journal.view().revision, 'validation', abort.signal)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (outcome === 'incomplete') await expect(execute()).resolves.toHaveProperty('records')
      else await expect(execute()).rejects.toThrow(/Provider|cancelled/)
    }
    expect(run).toHaveBeenCalledTimes(1)
    const evidence = controller.view('parent').records.filter(item => item.kind === 'evidence')
    expect(evidence).toHaveLength(1)
    expect(await artifacts.read(evidence[0]!.value.artifact)).toEqual(outcome === 'throw'
      ? Buffer.from('Provider rejected validation') : bytes)
    expect(controller.view('parent').records.find(item => item.kind === 'execution')).toMatchObject({
      value: { status: outcome === 'incomplete' ? 'completed' : outcome.startsWith('cancelled') ? 'interrupted' : 'failed' },
    })
    await expect(controller.manageEnvironment('local', async () => 'released')).resolves.toBe('released')
  })

  it('ranks Chinese and identifier matches within the selected project and limit', () => {
    const note = { id: 'first', engagementId: 'p', title: '边界', content: 'parse_packet', tags: [],
      evidenceIds: [], conditions: 'notes', published: false }
    const records = [note, { ...note, id: 'relevant', title: '边界 边界 边界' },
      { ...note, id: 'foreign', engagementId: 'other' }, { ...note, id: 'retired', supersededBy: 'first' },
      { ...note, id: 'excluded', excluded: true }].map(value => ({ kind: 'knowledge' as const, value }))
    expect(searchRecords(records, 'p', '边界', 1)).toEqual(['knowledge:relevant'])
    expect(searchRecords(records, 'p', '边界 "parse_packet"', 5)).toEqual(['knowledge:relevant', 'knowledge:first'])
    expect(searchRecords(records, 'p', '边界 missing', 5)).toEqual([])
    expect(searchRecords(records, 'p', '!*!', 1)).toEqual([])
    expect(() => searchRecords(records, 'p', '', 0)).toThrow('Search limit must be positive')
  })

  it('preserves unrelated, unreadable-format, and transaction-bearing search files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-search-migration-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const path = join(root, 'search.sqlite')
    {
      using db = new DatabaseSync(path)
      db.exec('CREATE VIRTUAL TABLE records USING fts5(id UNINDEXED, engagement UNINDEXED, content)')
      db.exec("CREATE TABLE notes(value); INSERT INTO notes VALUES ('user data')")
    }
    const mixed = await readFile(path)
    removeLegacySearchIndex(root)
    expect(await readFile(path)).toEqual(mixed)
    {
      using db = new DatabaseSync(path)
      db.exec('DROP TABLE notes')
    }
    const standalone = await readFile(path)
    for (const suffix of ['-journal', '-shm', '-wal']) {
      await writeFile(path + suffix, 'pending')
      removeLegacySearchIndex(root)
      expect(await readFile(path)).toEqual(standalone)
      expect(await readFile(path + suffix, 'utf8')).toBe('pending')
      await rm(path + suffix)
    }
    await writeFile(path, 'unrecognized data')
    removeLegacySearchIndex(root)
    expect(await readFile(path, 'utf8')).toBe('unrecognized data')
  })

  it('publishes concurrent identical artifacts without partial reads', async () => {
    const { artifacts } = await harness()
    const bytes = Buffer.alloc(32768, 17)
    const results = await Promise.all(Array.from({ length: 8 }, () => artifacts.put(bytes, 'application/octet-stream')))
    expect(new Set(results.map(item => item.sha256)).size).toBe(1)
    expect(await artifacts.read(results[0]!)).toEqual(bytes)
  })

  it('waits for static observation cleanup when a project is stopped', async () => {
    const { controller, assetId, send } = await harness()
    let entered!: () => void
    const began = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const cleanup = new Promise<void>((resolve) => {
      release = resolve
    })
    let cancelled!: () => void
    const aborted = new Promise<void>((resolve) => {
      cancelled = resolve
    })
    controller.providers.register({
      id: 'tool-adapter',
      operations: ['ghidra-headless.functions'],
      resolve: request => request,
      run: async (_request, context) => {
        entered()
        await new Promise<void>((resolve) => {
          context.signal.addEventListener(
            'abort',
            () => {
              cancelled()
              resolve()
            },
            { once: true },
          )
        })
        await cleanup
        throw new Error('cancelled')
      },
    })
    const observation = controller.observe(
      'parent',
      {
        provider: 'tool-adapter',
        operation: 'ghidra-headless.functions',
        environmentId: 'local',
        assetId,
        parameters: {},
        impact: 'observe',
      },
      'static',
      new AbortController().signal,
    )
    const rejected = expect(observation).rejects.toThrow('cancelled')
    await began
    const stopping = send({ kind: 'stop' })
    await aborted
    let settled = false
    void stopping.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    release()
    await stopping
    await rejected
    expect(controller.view('parent').records.find(item => item.kind === 'evidence')).toMatchObject({
      value: { incomplete: true, failure: 'cancelled' },
    })
    await expect(
      controller.observe(
        'parent',
        {
          provider: 'tool-adapter',
          operation: 'ghidra-headless.functions',
          environmentId: 'local',
          assetId,
          parameters: {},
          impact: 'observe',
        },
        'another',
        new AbortController().signal,
      ),
    ).rejects.toThrow('stopped')
  })

  it('marks unsettled executions interrupted without replaying external actions', async () => {
    const { controller, journal, send, assetId } = await harness()
    await send({
      kind: 'check',
      check: {
        assetId,
        title: 'Interrupted',
        phase: 'recon',
        criterion: 'Observe target',
        dependencies: [],
        evidenceIds: [],
      },
    })
    const check = journal.view().records.find(item => item.kind === 'check')!
    if (check.kind !== 'check') throw new Error('Missing check')
    await journal.commit('crashed-start', journal.view().revision, {}, () => [
      { kind: 'check', value: { ...check.value, status: 'running' } },
      {
        kind: 'execution',
        value: {
          id: 'run',
          engagementId: check.value.engagementId,
          assetId,
          planId: 'plan',
          status: 'running',
          detail: '',
        },
      },
    ])
    await controller.recover()
    expect(journal.view().records.find(item => item.kind === 'execution')).toMatchObject({
      value: { status: 'interrupted' },
    })
    expect(journal.view().records.find(item => item.kind === 'check')).toMatchObject({
      value: { status: 'interrupted' },
    })
    await send({ kind: 'reconcile', checkId: check.value.id, rationale: 'Verified the process and script are absent' })
    expect(journal.view().records.find(item => item.kind === 'check')).toMatchObject({ value: { status: 'planned' } })
  })
})

async function reviewedFixture(incomplete = false, phase: 'validation' | 'recon' = 'validation') {
  const fixture = await harness()
  const { controller, send, assetId, journal } = fixture
  controller.providers.register({ id: 'web-fixture', operations: ['request'], resolve: request => request,
    run: async () => ({ bytes: Buffer.from('HTTP fixture observation'), mediaType: 'text/plain', summary: 'Observed response', incomplete, toolVersion: 'fixture' }) })
  await send({ kind: 'check', check: { assetId, title: 'Controlled validation', phase, criterion: 'Compare response', dependencies: [], evidenceIds: [] } })
  const check = controller.view('parent').records.find(item => item.kind === 'check')!
  if (check.kind !== 'check') throw new Error('Missing check')
  await send({ kind: 'plan', checkId: check.value.id, operation: { provider: 'web-fixture', operation: 'request', environmentId: 'local', assetId, parameters: {}, impact: 'observe' },
    hypothesis: 'Endpoint exposes fixture', expectedObservation: 'Fixture response', impact: 'Read only', cleanup: 'Connection closed', durationMs: 100 })
  const plan = controller.view('parent').records.find(item => item.kind === 'plan')!
  if (plan.kind !== 'plan') throw new Error('Missing plan')
  await send({ kind: 'approve', planId: plan.value.id }, true)
  await controller.execute('parent', plan.value.id, randomUUID(), journal.view().revision, 'review-fixture', new AbortController().signal)
  const evidence = controller.view('parent').records.find(item => item.kind === 'evidence')!
  if (evidence.kind !== 'evidence') throw new Error('Missing evidence')
  await send({ kind: 'finding', finding: { assetId, title: 'Fixture claim', explanation: 'Response content', conditions: 'Owned fixture', evidenceIds: [evidence.value.id], status: 'suspected', review: '' } })
  const finding = controller.view('parent').records.find(item => item.kind === 'finding')!
  if (finding.kind !== 'finding') throw new Error('Missing finding')
  await bindDelegatedChild(controller, 'parent', 'reviewer', assetId, 'reviewer')
  const review = async (verdict: 'confirmed' | 'refuted' | 'inconclusive') => {
    const view = await controller.review('reviewer', { findingId: finding.value.id, findingHash: findingHash(finding.value), basis: 'runtime', verdict,
      supportingEvidenceIds: verdict === 'confirmed' ? [evidence.value.id] : [], opposingEvidenceIds: verdict === 'refuted' ? [evidence.value.id] : [],
      explanation: 'Independent assessment of stored response', uncertainty: verdict === 'inconclusive' ? 'Insufficient coverage' : '' })
    const record = view.records.findLast(item => item.kind === 'review')!
    if (record.kind !== 'review') throw new Error('Missing review')
    return record.value.id
  }
  return { ...fixture, evidence: evidence.value, finding: finding.value, review }
}

it.each(['confirmed', 'refuted', 'inconclusive'] as const)('derives %s from an independent version-bound review and exports it', async (verdict) => {
  const { controller, send, review, artifacts } = await reviewedFixture()
  await send({ kind: 'conclude', reviewId: await review(verdict) })
  await send({ kind: 'complete-task', results: [{ title: '复核结果', result: '已记录独立复核。',
    evidenceIds: controller.view('parent').records.filter(item => item.kind === 'evidence').map(item => item.value.id) }], limitations: '' })
  await send({ kind: 'report' })
  const projectId = controller.projects()[0]!.id
  const view = controller.projectView(projectId)
  expect(view.records.some(item => item.kind === 'binding')).toBe(false)
  expect(view.records.find(item => item.kind === 'finding')?.value).toMatchObject({ status: verdict })
  const report = view.records.find(item => item.kind === 'report')!
  if (report.kind !== 'report') throw new Error('Missing report')
  expect((await artifacts.read(report.value.markdown)).toString()).toContain(
    verdict === 'confirmed' ? '确认' : verdict === 'inconclusive' ? '未定' : '本任务未记录漏洞发现',
  )
  expect(JSON.parse((await artifacts.read(report.value.json)).toString())).toMatchObject({ revision: report.value.revision })
})
it('generates a report outside the journal queue and rejects stale analysis', async () => {
  const { controller, journal, send, action, artifacts } = await completionFixture()
  await send(action)
  const write = pauseNextWrite(artifacts)
  const command = { operationId: 'report-pending', expectedRevision: journal.view().revision, action: { kind: 'report' as const } }
  const first = controller.command('parent', command)
  const second = controller.command('parent', command)
  const rejected = Promise.all([expect(first).rejects.toThrow(/changed/), expect(second).rejects.toThrow(/changed/)])
  try {
    await write.entered
    await send({ kind: 'remember', entry })
  } finally { write.resume() }
  await rejected
  expect(write.spy.mock.calls.filter(([, type]) => type === 'text/markdown')).toHaveLength(1)
  expect(controller.view('parent').records.some(item => item.kind === 'report')).toBe(false)
})

it('replays a completed report operation without rewriting artifacts', async () => {
  const { controller, journal, action, artifacts } = await completionFixture()
  await controller.command('parent', { operationId: 'save-once', expectedRevision: journal.view().revision, action })
  const command = { operationId: 'report-once', expectedRevision: journal.view().revision, action: { kind: 'report' as const } }
  await controller.command('parent', command)
  const write = vi.spyOn(artifacts, 'put')
  await controller.command('parent', command)
  expect(write).not.toHaveBeenCalled()
  expect(controller.view('parent').records.filter(item => item.kind === 'report')).toHaveLength(1)
})
it.each([{ operation: 'hex', accepted: true }, { operation: 'strings', accepted: false }] as const)(
  'requires implementation evidence for a static conclusion from $operation', async ({ operation, accepted }) => {
    const { controller, send, assetId } = await harness()
    controller.providers.register(new BinaryProvider())
    const observed = await controller.observe('parent', { provider: 'binary', operation, assetId,
      environmentId: 'local', parameters: {}, impact: 'observe' }, 'static-' + operation, new AbortController().signal)
    if (observed.kind !== 'evidence') throw new Error('Missing observation')
    await send({ kind: 'finding', finding: { assetId, title: 'Unchecked parser length',
      explanation: 'A controlled length may reach a copy.', conditions: 'Attacker supplies length',
      evidenceIds: [observed.value.id], status: 'suspected', review: '' } })
    const finding = controller.view('parent').records.find(item => item.kind === 'finding')
    if (finding?.kind !== 'finding') throw new Error('Missing finding')
    await bindDelegatedChild(controller, 'parent', 'static-reviewer', assetId, 'reviewer')
    const reviewed = await controller.review('static-reviewer', { findingId: finding.value.id,
      findingHash: findingHash(finding.value), basis: 'static', verdict: 'confirmed',
      supportingEvidenceIds: [observed.value.id], opposingEvidenceIds: [],
      explanation: 'The input length controls the copy without a remaining-size check.', uncertainty: '' })
    const review = reviewed.records.find(item => item.kind === 'review')
    if (review?.kind !== 'review') throw new Error('Missing review')
    const conclusion = send({ kind: 'conclude', reviewId: review.value.id })
    if (accepted) {
      await conclusion
      expect(controller.view('parent').records.find(item => item.kind === 'finding')?.value.status).toBe('confirmed')
    } else await expect(conclusion).rejects.toThrow(/implementation evidence/)
  })

it('excludes pure workbench notes without hiding them from durable history', async () => {
  const { send, journal, controller } = await harness()
  await send({ kind: 'remember', entry: { ...entry, title: 'Tool JSON issue', summary: 'Fix JSON braces in tool calls.' } })
  const source = journal.view().records.find(item => item.kind === 'knowledge')
  if (source?.kind !== 'knowledge') throw new Error('Missing knowledge')
  await refineKnowledge(journal, controller.binding('parent')!.engagementId,
    async () => JSON.stringify({ entries: [], excludedSourceIds: [source.value.id] }), limits, new AbortController().signal)
  expect(controller.view('parent').records.some(item => item.kind === 'knowledge')).toBe(false)
  expect(controller.sharedKnowledge()).toHaveLength(0)
  expect(journal.view().records.find(item => item.kind === 'knowledge')?.value).toMatchObject({ excluded: true })
})
it('invalidates reviews when claim content changes and rejects forged review authors', async () => {
  const { controller, send, review, finding } = await reviewedFixture()
  const reviewId = await review('confirmed')
  await expect(controller.review('parent', { findingId: finding.id, findingHash: findingHash(finding), basis: 'runtime', verdict: 'confirmed', supportingEvidenceIds: finding.evidenceIds, opposingEvidenceIds: [], explanation: 'self review', uncertainty: '' })).rejects.toThrow(/reviewer/)
  await send({ kind: 'revise-finding', findingId: finding.id, title: 'Changed claim', explanation: finding.explanation, conditions: finding.conditions,
    impact: 'A bounded heap overread of at most three bytes', evidenceIds: finding.evidenceIds })
  const revised = controller.view('parent').records.find(item => item.kind === 'finding')
  if (revised?.kind !== 'finding') throw new Error('Missing revised finding')
  expect(revised.value.impact).toBe('A bounded heap overread of at most three bytes')
  await expect(send({ kind: 'conclude', reviewId })).rejects.toThrow(/changed/)
})
it('updates impact only when a revision supplies one', async () => {
  const { send, finding, controller } = await reviewedFixture()
  await send({ kind: 'revise-finding', findingId: finding.id, title: 'Changed claim', explanation: finding.explanation, conditions: finding.conditions, evidenceIds: finding.evidenceIds })
  const untouched = controller.view('parent').records.find(item => item.kind === 'finding')
  if (untouched?.kind !== 'finding') throw new Error('Missing finding')
  expect(untouched.value.impact).toBe(finding.impact)
})
it.each([{ incomplete: true, phase: 'validation' as const }, { incomplete: false, phase: 'recon' as const }])('rejects a conclusive review without complete validation observations: %j', async ({ incomplete, phase }) => {
  const { send, review } = await reviewedFixture(incomplete, phase)
  await expect(send({ kind: 'conclude', reviewId: await review('confirmed') })).rejects.toThrow(/complete|validation/)
})
it('rejects foreign evidence and requires operator ownership to register a Web target', async () => {
  const { controller, send, finding } = await reviewedFixture()
  await expect(controller.review('reviewer', { findingId: finding.id, findingHash: findingHash(finding), basis: 'runtime', verdict: 'confirmed', supportingEvidenceIds: ['foreign'], opposingEvidenceIds: [], explanation: 'Foreign reference', uncertainty: '' })).rejects.toThrow(/another asset/)
  await expect(send({ kind: 'web-target', environmentId: 'local', label: 'Web', pathPrefix: '/' })).rejects.toThrow(/operator/)
  await expect(send({ kind: 'web-target', environmentId: 'local', label: 'Web', pathPrefix: '/' }, true)).rejects.toThrow(/laboratory/)
})

const entry = { category: 'experience' as const, title: 'Check bounds', summary: 'Validate lengths before reading.', conditions: 'Binary parsers', actions: ['Check available bytes'], pitfalls: ['Do not trust declared lengths'], tags: ['parsing'] }
const limits = { maxInputBytes: 32768, maxOutputBytes: 16384 }

it('consolidates duplicate legacy notes atomically and reconstructs structured results after reopen', async () => {
  const { journal, controller, ctx } = await harness()
  await journal.commit('legacy-notes', undefined, {}, () => [
    { kind: 'knowledge', value: { id: 'legacy-a', engagementId: controller.binding('parent')!.engagementId, title: 'Bounds', content: 'Check lengths. Evidence: internal-log', conditions: 'Binary parsers', tags: [], evidenceIds: [], published: false } },
    { kind: 'knowledge', value: { id: 'legacy-b', engagementId: controller.binding('parent')!.engagementId, title: 'Validate sizes', content: 'Check available bytes.', conditions: 'Binary parsers', tags: [], evidenceIds: [], published: false } },
  ])
  const source = journal.view().records.filter(item => item.kind === 'knowledge')
  const project = controller.binding('parent')!.engagementId
  const generate = vi.fn(async (_prompt: string) => JSON.stringify({
    entries: [{ sourceIds: source.map(item => item.value.id), entry }], excludedSourceIds: [],
  }))
  await refineKnowledge(journal, project, generate, limits, new AbortController().signal)
  expect(generate.mock.calls[0]?.[0]).not.toContain('evidenceIds')
  const visible = controller.view('parent').records.filter(item => item.kind === 'knowledge')
  expect(visible).toHaveLength(1)
  expect(visible[0]?.value).toMatchObject({ entry, content: entry.summary, evidenceIds: [], published: false })
  await refineKnowledge(journal, project, generate, limits, new AbortController().signal)
  expect(generate).toHaveBeenCalledTimes(1)
  const before = journal.view()
  await journal.close()
  const reopened = await openSecurityJournal(ctx)
  try { expect(reopened.view()).toEqual(before) } finally { await reopened.close() }
})

it.each(['foreign', 'missing', 'repeated', 'category', 'extra-field', 'oversized'])('preserves notes when refinement output is %s', async (kind) => {
  const { send, journal, controller } = await harness()
  await send({ kind: 'remember', entry })
  const source = journal.view().records.filter(item => item.kind === 'knowledge')
  const id = source[0]!.value.id
  const result = { entries: [{ sourceIds: kind === 'foreign' ? ['foreign'] : kind === 'missing' ? [] : kind === 'repeated' ? [id, id] : [id],
    entry: { ...entry, ...(kind === 'category' ? { category: 'retrospective' } : {}), ...(kind === 'extra-field' ? { reasoning: 'private trace' } : {}), ...(kind === 'oversized' ? { summary: 'x'.repeat(401) } : {}) } }], excludedSourceIds: [] }
  await expect(refineKnowledge(journal, controller.binding('parent')!.engagementId, async () => JSON.stringify(result), limits, new AbortController().signal)).rejects.toThrow()
  expect(journal.view().records.filter(item => item.kind === 'knowledge')).toEqual(source)
  expect(journal.view().records.find(item => item.kind === 'knowledge-maintenance')?.value).toMatchObject({ status: 'failed' })
})

it('retains a bounded per-project checkpoint history through replacements, clearing, reopen and purge', async () => {
  const { journal, controller, ctx, send } = await harness()
  const project = controller.binding('parent')!.engagementId
  await send({ kind: 'create', title: 'Other archive', objective: '', environmentIds: [], maxAttempts: 1 }, true, 'other')
  const other = controller.binding('other')!.engagementId
  const save = async (engagementId: string, id: string, numbers?: number[]) => {
    const value = checkpointSchema.parse({
      engagementId, id, phase: 'recon', title: 'Inventory', reason: '', summary: '', next: '',
      observations: numbers?.map(resultSeq => ({ callId: `call-${String(resultSeq)}`, sessionId: 'archive-reader', resultSeq,
        quote: `page ${String(resultSeq)}`, scope: 'A single catalog page', unknown: 'Remaining pages' })),
      findings: [], evidenceIds: [], createdAt: 1, updatedAt: 2,
    })
    return (await journal.commit(randomUUID(), undefined, value, () => [{ kind: 'checkpoint', value }])).revision
  }
  await save(project, 'listing')
  const empty = { observations: [], omitted: false }
  expect(journal.checkpointObservationHistory(project)).toEqual(empty)
  const first = await save(project, 'listing', [1, 2, 3])
  const middle = await save(project, 'listing', [4, 5, 6])
  await save(project, 'listing', [4, 5, 6])
  const last = await save(project, 'index', [1, 7])
  await save(project, 'index', [])
  const separate = await save(other, 'other-listing', [8])
  const history = journal.checkpointObservationHistory(project)
  expect(history.omitted).toBe(true)
  expect(history.observations.map(({ revision, checkpointId, observation }) =>
    [revision, checkpointId, observation.resultSeq])).toEqual([
    [first, 'listing', 1], [first, 'listing', 2], [middle, 'listing', 6], [last, 'index', 7],
  ])
  const current = journal.view().records.find(item => item.kind === 'checkpoint' && item.value.id === 'index')
  expect(current).toMatchObject({ value: { observations: [] } })
  history.observations[0]!.observation.unknown = 'Modified by reader'
  expect(journal.checkpointObservationHistory(project).observations[0]?.observation.unknown).toBe('Remaining pages')
  const beforeReopen = journal.checkpointObservationHistory(project)
  await journal.close()
  const reopened = await openSecurityJournal(ctx)
  try {
    expect(reopened.checkpointObservationHistory(project)).toEqual(beforeReopen)
    const engagement = reopened.view().records.find(item => item.kind === 'engagement' && item.value.id === project)
    if (engagement?.kind !== 'engagement') throw new Error('Missing archive project')
    await reopened.commit(randomUUID(), undefined, 'archive', () => [
      { kind: 'engagement', value: { ...engagement.value, archived: true } },
    ])
    await reopened.purge(randomUUID(), reopened.view().revision, project, async () => [])
    expect(reopened.checkpointObservationHistory(project)).toEqual(empty)
    expect(reopened.checkpointObservationHistory(other)).toMatchObject({ omitted: false,
      observations: [{ revision: separate, observation: { resultSeq: 8 } }] })
  } finally { await reopened.close() }
})

it('rejects concurrent edits and retains the newly saved note', async () => {
  const { send, journal, controller } = await harness()
  await send({ kind: 'remember', entry })
  const source = journal.view().records.filter(item => item.kind === 'knowledge')
  const entered = Promise.withResolvers<undefined>()
  const response = Promise.withResolvers<string>()
  const pending = refineKnowledge(journal, controller.binding('parent')!.engagementId, () => { entered.resolve(undefined); return response.promise }, limits, new AbortController().signal)
  const rejected = expect(pending).rejects.toThrow(/changed/)
  await entered.promise
  await send({ kind: 'remember', entry: { ...entry, title: 'New note' } })
  response.resolve(JSON.stringify({ entries: [{ sourceIds: [source[0]!.value.id], entry }], excludedSourceIds: [] }))
  await rejected
  expect(controller.view('parent').records.filter(item => item.kind === 'knowledge')).toHaveLength(2)
})

it('requires a new review after a shared lesson changes', async () => {
  const { send, journal, controller } = await harness()
  await send({ kind: 'remember', entry })
  const source = journal.view().records.filter(item => item.kind === 'knowledge')
  await send({ kind: 'publish', knowledgeId: source[0]!.value.id }, true)
  expect(controller.sharedKnowledge()).toHaveLength(1)
  await refineKnowledge(journal, controller.binding('parent')!.engagementId, async () => JSON.stringify({ entries: [{ sourceIds: [source[0]!.value.id], entry: { ...entry, summary: 'Check length before each read.' } }], excludedSourceIds: [] }), limits, new AbortController().signal)
  expect(controller.sharedKnowledge()).toHaveLength(0)
})

it('bounds framed input before dispatch and does not commit an aborted result', async () => {
  const { send, journal, controller } = await harness()
  await send({ kind: 'remember', entry })
  const source = journal.view().records.filter(item => item.kind === 'knowledge')
  const project = controller.binding('parent')!.engagementId
  const generate = vi.fn(async () => '')
  await expect(refineKnowledge(journal, project, generate,
    { ...limits, maxInputBytes: 1 }, new AbortController().signal)).rejects.toThrow(/input exceeds/)
  expect(generate).not.toHaveBeenCalled()
  const abort = new AbortController()
  await expect(refineKnowledge(journal, project, async () => {
    abort.abort(new Error('cancelled'))
    return JSON.stringify({ entries: [{ sourceIds: [source[0]!.value.id], entry }], excludedSourceIds: [] })
  }, limits, abort.signal)).rejects.toThrow('cancelled')
  expect(journal.view().records.filter(item => item.kind === 'knowledge')).toEqual(source)
  expect(() => refinementSchema.parse({ entries: [], evidence: [] })).toThrow()
})

it('keeps historical child summaries and file assets readable on reopen', async () => {
  const { controller, journal, ctx, assetId } = await harness()
  await bindDelegatedChild(controller, 'parent', 'source-reviewer', assetId, 'reviewer')
  const report = { summary: 'No complete validation evidence.', evidenceIds: [], uncertainty: 'Offline pending', nextSteps: ['Run an approved plan'] }
  const binding = controller.binding('source-reviewer')!
  await journal.commit(randomUUID(), undefined, { historicalReport: report }, () => [
    { kind: 'binding', value: { ...binding, report } },
  ])
  expect(controller.view('parent').records.filter(item => item.kind === 'binding').map(item => item.value.report)).toContainEqual(report)
  const records = journal.view()
  await journal.close()
  const reopened = await openSecurityJournal(ctx)
  try {
    expect(reopened.view()).toEqual(records)
    expect(reopened.view().records.find(item => item.kind === 'asset')?.value).toMatchObject({ id: assetId, format: 'pe' })
  } finally { await reopened.close() }
})

it('retains assignment scope across parent project changes and records coordinator disposition separately from findings', async () => {
  const { controller, send, assetId, journal } = await harness()
  const originalProject = controller.binding('parent')!.engagementId
  await send({ kind: 'checkpoint', phase: 'assessment', title: 'Length handling', reason: 'Inspect a plausible path',
    summary: '', next: 'Read the parser', evidenceIds: [], findingIds: [] })
  const checkpointId = controller.checkpointId('parent')
  const input = { assetId, role: 'reverse-analyst' as const, task: 'assessment' as const,
    question: 'Does the parser check the declared length?', criterion: 'Identify validation or the missing check', reason: 'Inspect an independent parser' }
  const assignment = await controller.admitDelegation('parent', 'parser-call', input)
  expect(await controller.admitDelegation('parent', 'parser-call', input)).toEqual(assignment)
  await expect(controller.admitDelegation('parent', 'parser-call', { ...input, question: 'Another question' })).rejects.toThrow('different input')
  await expect(send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'accepted', reason: 'Still running' })).rejects.toThrow('settle')
  await expect(controller.admitDelegation('parent', 'early-retry', { ...input, retryOf: assignment.id })).rejects.toThrow('settle')
  await send({ kind: 'create', title: 'Other task', objective: 'Inspect other data', environmentIds: ['local'], maxAttempts: 1 }, true)
  await controller.bindDelegationChild(assignment.id, 'parser-child')
  expect(controller.binding('parser-child')).toMatchObject({ engagementId: originalProject, checkpointId, role: 'reverse-analyst', assetIds: [assetId] })
  const report = { summary: 'The parser needs a closer read.', evidenceIds: [], uncertainty: 'Caller conditions unknown', nextSteps: ['Read caller'] }
  await controller.settleDelegation(assignment.id, { status: 'completed', report })
  expect(controller.view('parent').records.some(item => item.kind === 'delegation')).toBe(false)
  await expect(send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'accepted', reason: 'Outside scope' })).rejects.toThrow('foreign')
  await send({ kind: 'select', engagementId: originalProject }, true)
  await expect(send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'accepted', reason: 'Child cannot accept' }, false, 'parser-child')).rejects.toThrow('role')
  await send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'needs-more', reason: 'Caller conditions are unresolved' })
  const retry = await controller.admitDelegation('parent', 'caller-call', { ...input, question: 'Who supplies the length?', retryOf: assignment.id })
  expect(retry.id).not.toBe(assignment.id)
  expect(retry.retryOf).toBe(assignment.id)
  await send({ kind: 'delegation-disposition', delegationId: assignment.id, decision: 'accepted', reason: 'Use the limitation in planning' })
  expect(journal.view().records.filter(item => item.kind === 'delegation').map(item => item.value)).toMatchObject([
    { id: assignment.id, status: 'completed', report, disposition: { decision: 'accepted' } },
    { id: retry.id, status: 'pending' },
  ])
  expect(controller.view('parent').records.some(item => item.kind === 'finding' || item.kind === 'review')).toBe(false)
  expect(controller.binding('parser-child')?.report).toBeUndefined()
})

it('rejects foreign evidence and keeps failed and interrupted assignments available after reopening', async () => {
  const { controller, send, assetId, journal, ctx } = await harness()
  const input = { assetId, role: 'reconnaissance' as const, task: 'inventory' as const, question: 'List entry points', criterion: 'Return observed names' }
  const failed = await controller.admitDelegation('parent', 'failed-call', input)
  await controller.bindDelegationChild(failed.id, 'failed-child')
  await expect(controller.settleDelegation(failed.id, { status: 'completed', report: {
    summary: 'Foreign observation', evidenceIds: ['outside'], uncertainty: '', nextSteps: [],
  } })).rejects.toThrow('foreign')
  await controller.settleDelegation(failed.id, { status: 'failed', detail: 'Provider cleanup failed' })
  await expect(send({ kind: 'delegation-disposition', delegationId: failed.id, decision: 'accepted', reason: 'Invalid acceptance' })).rejects.toThrow('completed structured report')
  await send({ kind: 'delegation-disposition', delegationId: failed.id, decision: 'rejected', reason: 'No usable result' })
  const pending = await controller.admitDelegation('parent', 'pending-call', input)
  const running = await controller.admitDelegation('parent', 'running-call', input)
  await controller.bindDelegationChild(running.id, 'running-child')
  await controller.recover()
  expect(controller.delegationForCall('parent', 'pending-call')).toMatchObject({ id: pending.id, status: 'interrupted' })
  expect(controller.delegationForCall('parent', 'running-call')).toMatchObject({ id: running.id, status: 'interrupted', child: { childSessionId: 'running-child' } })
  expect(controller.delegationForCall('parent', 'failed-call')).toMatchObject({ status: 'failed', disposition: { decision: 'rejected' } })
  const saved = journal.view()
  await journal.close()
  const reopened = await openSecurityJournal(ctx)
  try { expect(reopened.view()).toEqual(saved) } finally { await reopened.close() }
})

it('keeps literal challenge output characters and digest-shaped results in the delivered report', async () => {
  const { send, controller, action } = await completionFixture()
  if (action.kind !== 'complete-task') throw new Error('Missing completion')
  action.results[0]!.result = '<flag>_' + 'a'.repeat(64)
  await send(action)
  await send({ kind: 'report' })
  const report = controller.view('parent').records.find(item => item.kind === 'report')!
  if (report.kind !== 'report') throw new Error('Missing report')
  const markdown = await controller.readReport(report.value.engagementId, report.value.id, 'markdown', new AbortController().signal)
  expect(markdown).toContain('a'.repeat(64))
  expect(markdown).toContain('flag')
  expect(markdown).toContain('>')
})

it('marks a same-operation delivery retry running and rejects changed retry inputs', async () => {
  const { controller, action, artifacts } = await completionFixture()
  await controller.command('parent', { operationId: 'saved-retry', expectedRevision: controller.view('parent').revision, action })
  const retry = (next: SecurityCommand['action'] = { kind: 'report' }) => controller.command('parent', {
    operationId: 'stable-completion', expectedRevision: controller.view('parent').revision, action: next,
  })
  const put = artifacts.put.bind(artifacts)
  vi.spyOn(artifacts, 'put').mockRejectedValueOnce(new Error('Write failed')).mockImplementationOnce((...args) => {
    expect(controller.projects()[0]!.completion?.status).toBe('running')
    return put(...args)
  })
  await expect(retry()).rejects.toThrow('Write failed')
  if (action.kind !== 'complete-task') throw new Error('Missing completion')
  await expect(retry({ ...action, limitations: 'Changed limits' })).rejects.toThrow('different input')
  await retry()
  expect(controller.projects()[0]!.completion?.status).toBe('completed')
})

it('fixes native citations before publication and retries without rereading the source Session', async () => {
  let workspaceRoot = ''
  let observed = 'original code'
  const reader = vi.fn(async () => ({ callId: 'read-1', resultSeq: 2, title: 'src/a.ts:1-1', workspaceRoot,
    bytes: Buffer.from(observed), incomplete: false,
    citation: { path: 'src/a.ts', startLine: 1, endLine: 1, text: observed, resultSeq: 2 } }))
  const { controller, journal, root, artifacts } = await harness(reader)
  workspaceRoot = root
  await controller.createWorkspaceTask(SessionId('source'), 'source-task', root, { title: 'Source' },
    async () => ({ environmentIds: ['local'], maxAttempts: 3 }))
  const action = { kind: 'complete-task', summary: 'Source result', results: [{ title: 'Result', result: 'Observed code',
    citations: [{ kind: 'source', path: 'src/a.ts', startLine: 1, endLine: 1 }] }], limitations: 'Static only' }
  const put = artifacts.put.bind(artifacts)
  const writer = vi.spyOn(artifacts, 'put').mockImplementation(async (bytes, mediaType) => {
    if (mediaType === 'text/markdown') throw new Error('Publication failed')
    return put(bytes, mediaType)
  })
  await controller.command('source', { operationId: 'source-save', expectedRevision: journal.view().revision, action })
  await expect(controller.command('source', { operationId: 'source-report', expectedRevision: journal.view().revision, action: { kind: 'report' } })).rejects.toThrow('Publication failed')
  expect(reader).toHaveBeenCalledOnce()
  observed = 'changed code'
  writer.mockRestore()
  await controller.command('source', { operationId: 'retry-source', expectedRevision: journal.view().revision, action: { kind: 'report' } })
  expect(reader).toHaveBeenCalledOnce()
  const report = controller.view('source').records.find(item => item.kind === 'report')!
  expect((await artifacts.read(report.value.markdown)).toString()).toContain('original code')
  expect(controller.view('source').records.filter(item => item.kind === 'evidence')).toHaveLength(1)
})

it('rejects source observations from another workspace or foreign project', async () => {
  const reader = vi.fn(async () => ({ callId: 'read-1', resultSeq: 2, title: 'src/a.ts:1', workspaceRoot: 'another-root',
    bytes: Buffer.from('text'), incomplete: false, citation: { path: 'src/a.ts', startLine: 1, endLine: 1, text: 'text', resultSeq: 2 } }))
  const { controller, journal, root } = await harness(reader)
  await controller.createWorkspaceTask(SessionId('source'), 'source-task', root, { title: 'Source' },
    async () => ({ environmentIds: ['local'], maxAttempts: 3 }))
  const submit = (sessionId?: string) => controller.command('source', { operationId: randomUUID(), expectedRevision: journal.view().revision,
    action: { kind: 'complete-task', results: [{ title: 'Result', result: 'Observed code', citations: [
      { kind: 'source', path: 'src/a.ts', startLine: 1, endLine: 1, ...(sessionId ? { sessionId } : {}) }],
    }], limitations: 'Static only' } })
  await expect(submit()).rejects.toThrow('different workspace')
  await expect(submit('parent')).rejects.toThrow('outside the task scope')
  expect(reader).toHaveBeenCalledOnce()
  expect(controller.view('source').records.some(item => item.kind === 'evidence')).toBe(false)
  expect(controller.view('source').records.find(item => item.kind === 'engagement')!.value.completion).toBeUndefined()
})

it('does not retry an older operation using a replacement report submission', async () => {
  const { controller, journal, action, artifacts } = await completionFixture()
  await controller.command('parent', { operationId: 'original-save', expectedRevision: journal.view().revision, action })
  vi.spyOn(artifacts, 'put').mockRejectedValueOnce(new Error('Write failed'))
  const first = { operationId: 'first-submission', expectedRevision: journal.view().revision, action: { kind: 'report' as const } }
  await expect(controller.command('parent', first)).rejects.toThrow('Write failed')
  if (action.kind !== 'complete-task') throw new Error('Outcome required')
  await controller.command('parent', { operationId: 'replacement', expectedRevision: journal.view().revision,
    action: { ...action, summary: 'Replacement summary' } })
  await expect(controller.command('parent', { ...first, expectedRevision: journal.view().revision })).rejects.toThrow('superseded')
  expect(controller.projects()[0]!.completion?.summary).toBe('Replacement summary')
})

it('retries a failed report operation against its saved submission', async () => {
  const { controller, journal, action, artifacts } = await completionFixture()
  await controller.command('parent', { operationId: 'save-result', expectedRevision: journal.view().revision, action })
  vi.spyOn(artifacts, 'put').mockRejectedValueOnce(new Error('Write failed')).mockRejectedValueOnce(new Error('Write failed'))
  const retry = () => controller.command('parent', { operationId: 'publish-result', expectedRevision: journal.view().revision, action: { kind: 'report' } })
  await expect(retry()).rejects.toThrow('Write failed')
  await expect(retry()).rejects.toThrow('Write failed')
  await retry()
  expect(controller.projects()[0]!.completion?.status).toBe('completed')
})

it('restricts child evidence references to its own or explicitly assigned observations', async () => {
  const { controller, send, assetId, action } = await completionFixture()
  if (action.kind !== 'complete-task') throw new Error('Outcome required')
  const parentEvidence = action.results[0]!.evidenceIds[0]!
  const assignment = await bindDelegatedChild(controller, 'parent', 'child', assetId, 'reverse-analyst')
  const finding = (evidenceId: string): SecurityCommand['action'] => ({ kind: 'finding', finding: {
    assetId, title: 'Observed path', explanation: 'Read observation', conditions: 'Static only',
    evidenceIds: [evidenceId], status: 'suspected', review: '',
  } })
  await expect(send(finding(parentEvidence), false, 'child')).rejects.toThrow('not assigned')
  await expect(controller.settleDelegation(assignment.id, { status: 'completed', report: {
    summary: 'Unassigned observation', evidenceIds: [parentEvidence], uncertainty: '', nextSteps: [],
  } })).rejects.toThrow('foreign evidence')
  const own = await controller.observe('child', { provider: 'binary', operation: 'hex', assetId,
    environmentId: 'local', parameters: {}, impact: 'observe' }, 'child-observation', new AbortController().signal)
  if (own.kind !== 'evidence') throw new Error('Evidence required')
  await send(finding(own.value.id), false, 'child')
  const assigned = await controller.admitDelegation('parent', 'assigned-input', { assetId, role: 'reverse-analyst', task: 'assessment',
    question: 'Inspect supplied observation', criterion: 'Report limits', inputEvidenceIds: [parentEvidence] })
  await controller.bindDelegationChild(assigned.id, 'assigned-child')
  await send(finding(parentEvidence), false, 'assigned-child')
  expect(controller.view('parent').records.filter(item => item.kind === 'finding')).toHaveLength(2)
})

it('counts all calls in a shared log once under the first item that cites it', async () => {
  const { ctx, journal, artifacts, controller: owner, assetId, send } = await harness()
  const activity = await SecurityActivityStore.open(ctx)
  const controller = new SecurityController(journal, artifacts, owner.options, activity)
  onTestFinished(async () => { await controller.dispose(); await activity.close() })
  const projectId = controller.binding('parent')!.engagementId
  const item = { key: 'rows', title: 'Rows', assetId, phase: 'assessment' as const, criterion: 'Count rows',
    required: true, dependsOn: [] }
  await send({ kind: 'requirements', items: [item, { ...item, key: 'labels', title: 'Labels' }] })
  const record = async (callId: string, checkpointId: string) => {
    const row = await activity.start({ projectId, sessionId: 'parent', callId, checkpointId,
      tools: ['script'], parameters: '{}', verified: false })
    await activity.finish(row.id, { status: 'completed', detail: '', incomplete: false })
  }
  await record('list', 'initial')
  await record('count', '')
  await record('unrelated', '')
  const log = await controller.captureAnalysis('parent', assetId, ['list', 'count'], Buffer.from('[]'), new AbortController().signal)
  if (log.kind !== 'evidence') throw new Error('Expected a saved log')
  const progress = (requirement: string, evidenceIds: string[]) => controller.command('parent', {
    operationId: randomUUID(), expectedRevision: journal.view().revision,
    action: { kind: 'progress', requirement, status: 'working', summary: 'Reading the table', next: 'Check totals', evidenceIds },
  })
  await progress('rows', [])
  expect(activity.invocation('parent', 'unrelated')?.checkpointId).toBe('')
  await progress('rows', [log.value.id])
  const first = controller.checkpointId('parent')
  const before = activity.progress(projectId, 'parent').cursor
  const view = await progress('labels', [log.value.id])
  expect(activity.progress(projectId, 'parent').cursor).toBe(before)
  expect(activity.page(projectId, first, 0, 10).items.map(row => row.callId)).toEqual(['count', 'list'])
  expect(activity.page(projectId, '', 0, 10).items.map(row => row.callId)).toEqual(['unrelated'])
  expect(view.records.filter(row => row.kind === 'checkpoint').map(row => row.value.evidenceIds))
    .toEqual([[log.value.id], [log.value.id]])
})
