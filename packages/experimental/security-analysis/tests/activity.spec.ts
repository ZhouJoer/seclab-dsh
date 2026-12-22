/** Real storage recovery, stream lifecycle and invocation accounting. @module */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { expect, it, onTestFinished } from 'vitest'
import { SecurityActivityStore } from '../src/workbench/activity.ts'
import { parseToolPack } from '../src/tool-definitions.ts'
import { analysisJobOutcome, analysisToolCandidates } from '../src/activity-observer.ts'
import { openSecurityJournal } from '../src/workbench/journal.ts'
import { closingBrief } from '../src/turn-brief.ts'
import { checkpointSchema } from '../src/workbench/model.ts'

async function harness() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-security-activity-'))
  const ctx = new Context()
  await ctx.plugin(Storage)
  const backend = new JsonStorageBackend(root)
  ctx.storage.backend.register('test', backend)
  const facility = new DomainFacility(ctx, { backend: 'test' })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  let activity = await SecurityActivityStore.open(ctx)
  onTestFinished(async () => {
    await activity.close(); await facility.closeAll(); await backend.close(); await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  return { ctx, activity, reopen: async () => {
    await activity.close(); activity = await SecurityActivityStore.open(ctx); return activity
  } }
}
const invocation = (callId: string, projectId = 'project', checkpointId = 'recon') => ({
  projectId, sessionId: 'session', callId, checkpointId, tools: ['ghidra-headless'], verified: true, parameters: '{}',
})
it('retains progress coverage across restart, retries, aliases and late results', async () => {
  const { activity, reopen } = await harness()
  const first = await activity.start({ ...invocation('first'), tools: ['radare2', 'unicorn'] })
  await activity.start(invocation('foreign', 'other-project'))
  await activity.start({ ...invocation('child'), sessionId: 'child' })
  expect(activity.progress('project', 'session').pending).toBe(1)
  const checkpoint = checkpointSchema.parse({ id: 'recon', engagementId: 'project', phase: 'recon',
    title: 'Inspect headers', reason: '', summary: '', next: '', evidenceIds: [], findings: [],
    createdAt: 0, updatedAt: 0, activityCursor: activity.progress('project', 'session').cursor })
  await activity.start(invocation('second'))
  await activity.start(invocation('second'))
  await activity.finish(first.id, { status: 'completed', incomplete: false, detail: 'Late result' })
  const recovered = await reopen()
  expect(recovered.progress('project', 'session', checkpoint)).toMatchObject({
    pending: 1, latest: { callId: 'second', status: 'unknown', incomplete: true },
  })
  expect(recovered.progress('project', 'session', { ...checkpoint, activityCursor: recovered.progress('project', 'session').cursor }).latest).toBeUndefined()
  const { activityCursor: _cursor, ...legacy } = checkpoint
  expect(recovered.progress('project', 'session', { ...legacy, updatedAt: first.startedAt - 1 }).pending).toBe(2)
  expect(recovered.progress('project', 'session', { ...legacy, updatedAt: Number.MAX_SAFE_INTEGER }).pending).toBe(0)
})
it('removes deleted task calls and briefs durably without removing another task', async () => {
  const { activity, reopen } = await harness()
  await activity.start(invocation('first'))
  await activity.start(invocation('other', 'other-project'))
  await activity.updateBrief({ projectId: 'project', checkpointId: 'recon', text: '待清理摘要', next: '', updatedAt: 1 })
  await activity.removeProject('project')
  await activity.removeProject('project')
  expect(activity.page('project', 'recon', 0, 10).items).toEqual([])
  const recovered = await reopen()
  expect(recovered.usage('project')).toEqual([])
  expect(recovered.page('other-project', 'recon', 0, 10).items).toHaveLength(1)
})

it('keeps closing conclusions and next actions separate from model-declared tools', () => {
  expect(closingBrief('工具：source 999 次\n**结论**：两个入口仍待评估。\n下一步／阻碍：检查调用者。'))
    .toEqual({ text: '两个入口仍待评估。', next: '检查调用者。' })
  expect(closingBrief('Tools: source\nConclusion: Needs review\nNext action / blocker: Read caller'))
    .toEqual({ text: 'Needs review', next: 'Read caller' })
  expect(closingBrief('Unstructured visible note\nMore details')).toEqual({ text: 'Unstructured visible note', next: '' })
})

it('counts retries once and keeps late completions in their original research direction', async () => {
  const { activity, ctx } = await harness()
  const journal = await openSecurityJournal(ctx)
  onTestFinished(() => journal.close())
  const first = await activity.start(invocation('call'))
  await Promise.all(Array.from({ length: 10 }, () => activity.start({ ...invocation('call'), checkpointId: 'assessment' })))
  await activity.start(invocation('child:ptc:1', 'project', 'assessment'))
  await activity.finish(first.id, { status: 'failed', incomplete: true, detail: 'provider failed' })
  await activity.finish(first.id, { status: 'completed', incomplete: false, detail: 'duplicate settlement' })
  expect(activity.usage('project')).toEqual([
    expect.objectContaining({ checkpointId: 'recon', total: 1, failed: 1, incomplete: 1 }),
    expect.objectContaining({ checkpointId: 'assessment', total: 1, running: 1 }),
  ])
  expect(journal.view().revision).toBe(0)
  await expect(activity.start({ ...invocation('call'), projectId: 'foreign' })).rejects.toThrow('identity')
})

it('counts a recovered call once while retaining every candidate in its details', async () => {
  const { activity, reopen } = await harness()
  await activity.start({ ...invocation('script'), tools: ['radare2', 'unicorn'], verified: false })
  const recovered = await reopen()
  expect(recovered.usage('project')).toEqual([
    expect.objectContaining({ tool: '', verified: false, total: 1, unknown: 1, running: 0 }),
  ])
  expect(recovered.page('project', 'recon', 0, 10).items[0]?.tools).toEqual(['radare2', 'unicorn'])
  expect(recovered.page('project', 'recon', 0, 10).items[0]?.detail).toContain('restarted')
  expect(recovered.usage('foreign')).toEqual([])
})

it('keeps interpreters and output diagnostics distinct after recovery without counting candidates', async () => {
  const { activity, reopen } = await harness()
  const start = (id: string, shell: 'pwsh' | 'bash') => activity.start({
    ...invocation(id), tools: ['reader', 'writer'], verified: false, shell,
  })
  const complete = await start('ran', 'pwsh')
  await activity.finish(complete.id, { status: 'completed', incomplete: true, detail: '', outputIssue: 'truncated', hasStderr: true })
  const failure = await start('failed', 'pwsh')
  await activity.finish(failure.id, { status: 'failed', incomplete: false, detail: '', hasStderr: true })
  const rejected = await start('rejected', 'bash')
  await activity.finish(rejected.id, { status: 'failed', incomplete: true, detail: '', outputIssue: 'request-error' })
  const recovered = await reopen()
  expect(recovered.usage('project')).toMatchObject([
    { shell: 'pwsh', tool: '', verified: false, total: 2, completed: 1, failed: 1, incomplete: 1, truncated: 1, withStderr: 1 },
    { shell: 'bash', tool: '', verified: false, total: 1, failed: 1, requestErrors: 1, incomplete: 1 },
  ])
  expect(recovered.invocation('session', 'ran')?.tools).toEqual(['reader', 'writer'])
})

it('groups literal shell requests on read and keeps one outer status per call after recovery', async () => {
  const { activity, reopen } = await harness()
  const requests = [
    ['pwsh', 'node report.js', 'node'],
    ['pwsh', '& "C:\\Program Files\\nodejs\\node.exe" report.js', 'node'],
    ['pwsh', ' $env:TMP="C:\\tmp"; $env:TEMP=$env:TMP; python -m example', 'python'],
    ['pwsh', 'PY.EXE -3 check.py', 'python'],
    ['pwsh', 'wsl.exe --list', 'wsl'],
    ['bash', '/usr/bin/python3.12 report.py', 'python'],
    ['bash', 'node report.js', 'node'],
    ['pwsh', 'Write-Output "node report.js"', undefined],
    ['pwsh', '"python" -eq $name', undefined],
    ['pwsh', '$env:TMP=$(work); python report.py', undefined],
    ['pwsh', '$f = "report.js"; node $f', undefined],
    ['pwsh', 'node-helper.exe report.js', undefined],
    ['bash', 'echo hello && python check.py', undefined],
  ] as const
  for (const [shell, parameters] of requests) {
    const call = await activity.start({ ...invocation(shell + parameters), verified: false, tools: ['reader', 'writer'], shell, parameters })
    await activity.finish(call.id, { status: parameters.startsWith('&') ? 'failed' : 'completed', incomplete: false, detail: '' })
  }
  const recovered = await reopen()
  const rows = recovered.usage('project')
  expect(rows.reduce((total, row) => total + row.total, 0)).toBe(requests.length)
  expect(rows.every(row => !row.verified && !row.tool)).toBe(true)
  expect(rows).toMatchObject([
    { shell: 'pwsh', requestedProgram: 'node', total: 2, completed: 1, failed: 1 },
    { shell: 'pwsh', requestedProgram: 'python', total: 2 },
    { shell: 'pwsh', requestedProgram: 'wsl', total: 1 },
    { shell: 'bash', requestedProgram: 'python', total: 1 },
    { shell: 'bash', requestedProgram: 'node', total: 1 },
    { shell: 'pwsh', total: 5 },
    { shell: 'bash', total: 1 },
  ])
  const { items } = recovered.page('project', 'recon', 0, requests.length)
  expect(items.map(row => row.requestedProgram)).toEqual(requests.map(row => row[2]).reverse())
  expect(items.every(row => row.tools.join() === 'reader,writer')).toBe(true)
})

it('keeps failed mentions out of confirmed tool totals across assignments and reloads', async () => {
  const { activity, reopen } = await harness()
  const mention = await activity.start({ ...invocation('mention'), tools: ['reader', 'writer', 'exporter'], verified: false })
  const script = await activity.start({ ...invocation('plain'), tools: ['script'], verified: false })
  const direct = await activity.start({ ...invocation('direct'), tools: ['reader'] })
  await activity.finish(mention.id, { status: 'failed', incomplete: true, detail: 'exit code: 1' })
  await activity.finish(script.id, { status: 'completed', incomplete: false, detail: 'exit code: 0' })
  await activity.finish(direct.id, { status: 'completed', incomplete: false, detail: 'ok' })
  expect(activity.usage('project')).toEqual([
    expect.objectContaining({ tool: '', verified: false, total: 2, completed: 1, failed: 1, incomplete: 1 }),
    expect.objectContaining({ tool: 'reader', verified: true, total: 1, completed: 1, failed: 0 }),
  ])
  await activity.assignProgress('project', 'session', 'saved', 0, direct.startCursor, ['direct'])
  const recovered = await reopen()
  expect(recovered.usage('project')).toEqual([
    expect.objectContaining({ checkpointId: 'recon', tool: '', total: 2, failed: 1 }),
    expect.objectContaining({ checkpointId: 'saved', tool: 'reader', total: 1, failed: 0 }),
  ])
  expect(recovered.invocation('session', 'mention')?.tools).toEqual(['reader', 'writer', 'exporter'])
})

it('counts a confirmed multi-tool request once and keeps both names on the same outcome', async () => {
  const { activity } = await harness()
  const request = await activity.start({ ...invocation('batch'), tools: ['reader', 'writer'] })
  await activity.finish(request.id, { status: 'cancelled', incomplete: true, detail: 'stopped' })
  expect(activity.usage('project')).toEqual([
    expect.objectContaining({ tool: 'reader, writer', verified: true, total: 1, cancelled: 1, incomplete: 1 }),
  ])
  expect(activity.page('project', 'recon', 0, 1).items[0]?.tools).toEqual(['reader', 'writer'])
})

it('shows the recorded environment only for complete verified provider requests', async () => {
  const { activity } = await harness()
  const parameters = JSON.stringify({ provider: 'source', operation: 'read', environmentId: 'local', assetId: 'example',
    parameters: { path: 'notes.txt' }, impact: 'observe' })
  await activity.start({ ...invocation('provider'), parameters })
  await activity.start({ ...invocation('text'), parameters, verified: false })
  await activity.start({ ...invocation('incomplete'), parameters: parameters.slice(0, -1) })
  await activity.start({ ...invocation('unresolved'), parameters: '{"environmentId":"kali"}' })
  expect(activity.page('project', 'recon', 0, 10).items.map(item => [item.callId, item.requestEnvironmentId])).toEqual([
    ['unresolved', undefined], ['incomplete', undefined], ['text', undefined], ['provider', 'local'],
  ])
})

it('paginates at a stable creation cutoff while older calls settle and new calls arrive', async () => {
  const { activity } = await harness()
  const first = await activity.start(invocation('1'))
  await activity.start(invocation('2'))
  const page = activity.page('project', 'recon', 0, 1)
  await activity.start(invocation('3'))
  await activity.start(invocation('foreign', 'other'))
  await activity.finish(first.id, { status: 'cancelled', incomplete: true, detail: 'operator stop' })
  const second = activity.page('project', 'recon', page.next!, 1, page.through)
  expect(page.items.map(item => item.callId)).toEqual(['2'])
  expect(second.items.map(item => item.callId)).toEqual(['1'])
  expect(second.items[0]?.status).toBe('cancelled')
  expect(second.next).toBeNull()
})

it('moves only calls started in the saved interval and publishes one update across retries', async () => {
  const { activity } = await harness()
  const earlier = await activity.start(invocation('earlier'))
  const first = await activity.start(invocation('first'))
  await activity.start(invocation('unrelated', 'another'))
  await activity.start({ ...invocation('first'), sessionId: 'child' })
  const second = await activity.start(invocation('second'))
  await activity.finish(earlier.id, { status: 'completed', incomplete: false, detail: 'Late result' })
  await activity.finish(first.id, { status: 'completed', incomplete: false, detail: 'Late result' })
  await activity.start(invocation('later'))
  const notices: string[] = []
  const off = activity.subscribe((project) => { notices.push(project) })
  const move = () => activity.assignProgress('project', 'session', 'comparison', earlier.startCursor, second.startCursor)
  const cursor = () => activity.progress('project', 'session').cursor
  const before = cursor()
  await Promise.all([move(), move()])
  expect(notices).toEqual(['project'])
  expect(cursor()).toBe(before + 2)
  expect(activity.page('project', 'comparison', 0, 10).items.map(row => row.callId)).toEqual(['second', 'first'])
  expect(activity.invocation('session', 'earlier')?.checkpointId).toBe('recon')
  expect(activity.invocation('session', 'later')?.checkpointId).toBe('recon')
  expect(activity.invocation('session', 'unrelated')?.checkpointId).toBe('recon')
  expect(activity.invocation('child', 'first')?.checkpointId).toBe('recon')
  off()
})

it('retains only explicitly cited calls across earlier intervals and ignores out-of-scope references', async () => {
  const { activity, reopen } = await harness()
  const first = await activity.start(invocation('first', 'project', ''))
  await activity.start(invocation('second', 'project', 'prior'))
  await activity.start({ ...invocation('other-session', 'project', ''), sessionId: 'other' })
  await activity.start(invocation('other-project', 'foreign', ''))
  const through = await activity.start(invocation('classified', 'project', 'prior'))
  await activity.start(invocation('later', 'project', 'prior'))
  await activity.assignProgress('project', 'session', 'later', 0, through.startCursor, [])
  expect(activity.page('project', 'later', 0, 10).items).toHaveLength(0)
  await activity.assignProgress('project', 'session', 'initial', first.startCursor, through.startCursor,
    ['first', 'second', 'first', 'other-session', 'other-project', 'later', 'missing'])
  await activity.attachEvidence('project', 'session', ['first', 'second', 'other-project', 'missing'], 'evidence')
  await activity.attachEvidence('project', 'session', ['first', 'second'], 'evidence')
  await activity.finish(first.id, { status: 'completed', incomplete: false, detail: 'completed after stage saved' })
  const recovered = await reopen()
  const rows = recovered.page('project', 'initial', 0, 10).items
  expect(rows).toHaveLength(2)
  expect(rows.every(row => row.evidenceIds.length === 1 && row.evidenceIds[0] === 'evidence')).toBe(true)
  expect(rows.find(row => row.callId === 'first')).toMatchObject({ status: 'completed', incomplete: false })
  expect(recovered.page('project', '', 0, 10).items.map(row => row.sessionId)).toEqual(['other'])
  expect(recovered.page('foreign', '', 0, 10).items[0]?.evidenceIds).toEqual([])
  expect(recovered.page('project', 'prior', 0, 10).items.map(row => row.callId)).toEqual(['later', 'classified'])
})

it('surfaces a failed direction assignment without publishing an uncommitted change', async () => {
  const { activity, ctx } = await harness()
  const first = await activity.start(invocation('first'))
  const updates: string[] = []
  const off = activity.subscribe((project) => { updates.push(project) })
  await ctx.storageDomain.closeAll()
  await expect(activity.assignProgress('project', 'session', 'next', 0, first.cursor)).rejects.toMatchObject({ code: 'closed' })
  expect(activity.invocation('session', 'first')).toEqual(first)
  expect(updates).toEqual([])
  off()
})

it('streams committed starts and results, reconnects with a baseline and closes idle followers', async () => {
  const { activity } = await harness()
  const abort = new AbortController()
  onTestFinished(() =>{  abort.abort() })
  const stream = activity.follow('project', () => ({ revision: 0, records: [] }), () => () => {}, abort.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ type: 'snapshot', calls: [] })
  const pending = stream.next()
  await activity.start(invocation('foreign', 'other'))
  const row = await activity.start({ ...invocation('call'), tools: ['first', 'second'], verified: false })
  const start = { checkpointId: 'recon', total: 1, latestStart: row.startCursor, latestChange: row.cursor }
  expect((await pending).value).toMatchObject({ type: 'activity', calls: [start], usage: [{ running: 1, verified: false, tool: '' }] })
  await activity.finish(row.id, { status: 'completed', incomplete: false, detail: 'observed' })
  const settled = { ...start, latestChange: row.cursor + 1 }
  expect((await stream.next()).value).toMatchObject({ type: 'activity', calls: [settled], usage: [{ completed: 1, running: 0 }] })
  const closed = stream.next(); abort.abort()
  expect((await closed).done).toBe(true)
  const retry = new AbortController()
  const next = activity.follow('project', () => ({ revision: 0, records: [] }), () => () => {}, retry.signal)[Symbol.asyncIterator]()
  expect((await next.next()).value).toMatchObject({ type: 'snapshot', calls: [settled], usage: [{ total: 1 }] })
  retry.abort(); await next.return?.()
})

it('does not promote command names or Python imports into confirmed execution', () => {
  expect(analysisToolCandidates('python -c "import unicorn; print(1)"')).toEqual(['unicorn'])
  expect(analysisToolCandidates('echo r2; r2 -q sample')).toEqual(['radare2'])
  expect(analysisToolCandidates('python analysis.py')).toEqual(['script'])
  const pack = parseToolPack({ version: 1, id: 'custom', label: 'Custom', tools: [
    { id: 'module-alias', label: 'Module alias', dependency: 'python', invocation: 'python',
      probe: { kind: 'python-module', module: 'other_module', distribution: 'other-dist' } },
  ] })
  expect(analysisToolCandidates('python -c "import other_module"', pack.tools)).toEqual(['module-alias'])
  const job = { id: JobId('pwsh-1'), kind: 'pwsh' as const, label: 'script', status: 'completed' as const,
    detail: 'exit code: 3', startedAt: 1, output: { total: 0, earliest: 0 } }
  expect(analysisJobOutcome(job).status).toBe('failed')
  expect(analysisJobOutcome({ ...job, detail: 'exit code: 0' }).status).toBe('completed')
  expect(analysisJobOutcome({ ...job, detail: 'unobserved' }).status).toBe('unknown')
  expect(analysisJobOutcome({ ...job, status: 'killed' }).status).toBe('cancelled')
})
