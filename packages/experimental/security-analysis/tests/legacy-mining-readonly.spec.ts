/** Historical Workbench mining stays readable while every execution and mutation path is closed. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { defineDomain, domainTable, DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { moduleSelectionSchema } from '../src/analysis-modules.ts'
import { ArtifactStore } from '../src/workbench/artifacts.ts'
import { SecurityController } from '../src/workbench/controller.ts'
import { openSecurityJournal, type SecurityJournal } from '../src/workbench/journal.ts'
import { bindingSchema, engagementSchema } from '../src/workbench/model.ts'

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture(): Promise<{ controller: SecurityController; journal: SecurityJournal }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-legacy-mining-readonly-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)

  const seed = await ctx.storageDomain.open(defineDomain({
    name: 'security_workbench', version: 2, compatibleVersions: [1], tables: { commits: domainTable(z.json()) },
  }))
  const project = engagementSchema.parse({
    id: 'legacy-project', title: 'Legacy mining', objective: 'Audit the parser', environmentIds: ['local'],
    stopped: true, maxAttempts: 2,
    moduleSelection: moduleSelectionSchema.parse({ mode: 'manual', modules: ['mining'], reason: 'Historical task' }),
  })
  const binding = bindingSchema.parse({
    sessionId: 'legacy-session', engagementId: project.id, role: 'coordinator', assetIds: [],
  })
  await seed.table('commits').put('1', z.json().parse({
    revision: 1, operationId: 'historical-create', fingerprint: 'historical',
    records: [{ kind: 'engagement', value: project }, { kind: 'binding', value: binding }],
  }))
  await seed.close()

  const journal = await openSecurityJournal(ctx)
  const controller = new SecurityController(journal, new ArtifactStore(root, 65536), {
    taskContextMaxBytes: 4096,
    importRoots: [root],
    environments: [{ id: 'local', kind: 'local', label: 'Local', cwd: root, tools: [] }],
    maxDurationMs: 1000,
    maxOutputBytes: 32768,
    approvalTtlMs: 60000,
    sessionSelfApprove: false,
    maxArtifactBytes: 65536,
    maxDerivedAssets: 10,
    reportMaxFindings: 5,
  })
  return { controller, journal }
}

it('keeps historical records readable and rejects every guarded mutation with one stable code', async () => {
  const { controller, journal } = await fixture()
  expect(controller.projectView('legacy-project').records).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'engagement', value: expect.objectContaining({ title: 'Legacy mining' }) }),
  ]))

  expect(() => controller.assertSessionWritable('legacy-session')).toThrow(expect.objectContaining({
    code: 'LEGACY_MINING_READ_ONLY',
  }))
  await expect(controller.command('legacy-session', {
    operationId: 'resume-legacy', expectedRevision: 1, action: { kind: 'resume' },
  }, true)).rejects.toMatchObject({ code: 'LEGACY_MINING_READ_ONLY' })
  await expect(controller.manageProject('legacy-project', {
    operationId: 'archive-legacy', expectedRevision: 1, action: { kind: 'archive' },
  })).rejects.toMatchObject({ code: 'LEGACY_MINING_READ_ONLY' })
  await expect(journal.commit('direct-bypass', undefined, {}, view => [{ kind: 'engagement', value: {
    ...view.records.find(item => item.kind === 'engagement')!.value, stopped: false,
  } }])).rejects.toMatchObject({ code: 'LEGACY_MINING_READ_ONLY' })
})

it('blocks a custom provider before execution while ordinary task creation remains available', async () => {
  const { controller, journal } = await fixture()
  const run = vi.fn(async () => ({ bytes: Buffer.from('unexpected'), mediaType: 'text/plain', summary: 'unexpected',
    incomplete: false, toolVersion: 'fixture' }))
  controller.providers.register({ id: 'mining', operations: ['build'], resolve: request => request, run })
  await expect(controller.observe('legacy-session', {
    provider: 'mining', operation: 'build', assetId: 'missing', environmentId: 'local', parameters: {}, impact: 'observe',
  }, 'legacy-observe', new AbortController().signal)).rejects.toMatchObject({ code: 'LEGACY_MINING_READ_ONLY' })
  expect(run).not.toHaveBeenCalled()

  await controller.command('ordinary-session', {
    operationId: 'ordinary-create', expectedRevision: journal.view().revision,
    action: { kind: 'create', title: 'Ordinary analysis', objective: 'Inspect an owned sample',
      environmentIds: ['local'], maxAttempts: 2,
      moduleSelection: { mode: 'manual', modules: ['reverse.native'], reason: 'Native input' } },
  }, true)
  expect(controller.binding('ordinary-session')).toBeDefined()
  await expect(controller.command('another-session', {
    operationId: 'retired-create', expectedRevision: journal.view().revision,
    action: { kind: 'create', title: 'Retired mining', objective: 'Do not create', environmentIds: ['local'], maxAttempts: 2,
      moduleSelection: { mode: 'manual', modules: ['mining'], reason: 'Retired' } },
  }, true)).rejects.toThrow('unavailable for new tasks')
})
