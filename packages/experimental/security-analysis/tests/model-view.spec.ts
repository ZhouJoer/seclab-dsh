/** Model pages preserve durable identities without repeating source bodies. @module */
import { expect, it } from 'vitest'
import { modelPage, recordDetail, commandReceipt, sourceEvidenceLines } from '../src/workbench/model-view.ts'
import { assetSchema, checkpointSchema, delegationSchema, engagementSchema, evidenceSchema, taskCompletionSchema, type WorkbenchView } from '../src/workbench/model.ts'
it('pages mixed material kinds and target scopes without copying artifact bodies', () => {
  const artifact = { sha256: 'a'.repeat(64), size: 4000, mediaType: 'application/octet-stream' }
  const values = [
    ...(['pe', 'elf', 'other'] as const).map(format => ({ id: format, format, artifact, identity: 'measured' })),
    { id: 'source', kind: 'source', artifact, identity: 'measured' },
    { id: 'web', kind: 'web', environmentId: 'lab', origin: 'http://fixture.invalid', pathPrefix: '/app', instanceId: 'lab' },
    { id: 'external', kind: 'external-web', environmentId: 'local', origin: 'https://fixture.invalid', pathPrefix: '/api', allowedAddresses: ['192.0.2.1'] },
  ]
  const view: WorkbenchView = { revision: 1, records: values.map(value => ({ kind: 'asset',
    value: assetSchema.parse({ engagementId: 'project', label: 'Mixed material', ...value }) })) }
  const summaries = []
  let offset = 0
  do {
    const page = modelPage(view, { kind: 'asset', offset }, 420)
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(420)
    summaries.push(...page.records.map(record => record.value))
    if (!page.hasMore) break
    offset = page.nextOffset!
  } while (true)
  expect(summaries).toMatchObject([
    { assetKind: 'file', format: 'pe' }, { assetKind: 'file', format: 'elf' }, { assetKind: 'file', format: 'other' },
    { assetKind: 'source' },
    { assetKind: 'web', origin: 'http://fixture.invalid', pathPrefix: '/app', environmentId: 'lab' },
    { assetKind: 'external-web', origin: 'https://fixture.invalid', pathPrefix: '/api', environmentId: 'local' },
  ])
  expect(JSON.stringify(summaries)).not.toContain(artifact.sha256)
})
function fixture(): WorkbenchView {
  return { revision: 7, records: Array.from({ length: 20 }, (_, index) => ({ kind: 'evidence' as const,
    value: evidenceSchema.parse({ id: 'e' + String(index), engagementId: 'project', assetId: 'source', title: 'read',
      summary: 'x'.repeat(10000), artifact: { sha256: 'a'.repeat(64), size: 10000, mediaType: 'text/plain' },
      provider: 'source', operation: 'read', toolVersion: 'fixture', request: {}, source: { sessionId: 'owner', callId: 'c' + String(index) },
      incomplete: false, createdAt: 1 }) })) }
}
it('lists assignment questions and dispositions while paging the full report separately', () => {
  const assignment = delegationSchema.parse({ id: 'assignment', engagementId: 'project', assetId: 'asset', checkpointId: 'direction',
    parentSessionId: 'parent', callId: 'call', role: 'web-analyst', task: 'assessment', question: 'Inspect authorization',
    criterion: 'Resolve the entry check', createdAt: 1, status: 'completed',
    report: { summary: '中文😀'.repeat(3000), evidenceIds: [], uncertainty: 'Caller unknown', nextSteps: [] },
    disposition: { decision: 'needs-more', reason: 'Read the caller', sessionId: 'parent', createdAt: 2 } })
  const view: WorkbenchView = { revision: 1, records: [{ kind: 'delegation', value: assignment }] }
  const page = modelPage(view, { kind: 'delegation', offset: 0 }, 1024)
  expect(page.records[0]?.value).toMatchObject({ id: 'assignment', title: 'Inspect authorization', role: 'web-analyst',
    status: 'completed', disposition: 'needs-more', checkpointId: 'direction' })
  expect(JSON.stringify(page)).not.toContain(assignment.report?.summary)
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(1024)
  expect(recordDetail(view, 'delegation', assignment.id, 0, 1, 1024).hasMore).toBe(true)
})
it('paginates large evidence projects within the byte budget without losing identities', () => {
  const view = fixture()
  const ids: string[] = []
  let offset = 0
  do {
    const page = modelPage(view, { offset }, 2048)
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(2048)
    expect(page.revision).toBe(7)
    ids.push(...page.records.map(item => item.value.id))
    if (!page.hasMore) break
    expect(page.nextOffset).toBeGreaterThan(offset)
    offset = page.nextOffset!
  } while (true)
  expect(ids).toEqual(view.records.map(item => item.kind === 'binding' ? item.value.sessionId : item.value.id))
  expect(modelPage(view, { kind: 'finding', offset: 0 }, 2048).records).toEqual([])
})
it('lists source evidence by file and read range without loading record details', () => {
  const view = fixture()
  const evidence = view.records[0]
  if (evidence?.kind !== 'evidence') throw new Error('Missing evidence')
  evidence.value.request = { path: 'apps/wifi_setup/transport.py', startLine: 101, limit: 50 }
  evidence.value.incomplete = true
  const page = modelPage(view, { kind: 'evidence', offset: 0 }, 2048)
  expect(page.records[0]?.value).toMatchObject({
    id: evidence.value.id, assetId: 'source', provider: 'source', operation: 'read',
    sourcePath: 'apps/wifi_setup/transport.py', startLine: 101, limit: 50, incomplete: true,
  })
  expect(JSON.stringify(page)).not.toContain(evidence.value.summary)
})
it('acknowledges committed mutations without including unrelated evidence', () => {
  const before = fixture()
  const after = { revision: 8, records: before.records.slice(0, 19) }
  after.records.push({ ...before.records[19]!, value: { ...before.records[19]!.value, id: 'new' } } as typeof before.records[number])
  expect(commandReceipt(before, after, 2048)).toEqual({ revision: 8, committed: true, changed: [{ kind: 'evidence', id: 'new' }], totalChanged: 1, hasMore: false })
  expect(commandReceipt(after, after, 2048).changed).toEqual([])
})

it('bounds successful mutation receipts when many records change', () => {
  const result = commandReceipt({ revision: 0, records: [] }, fixture(), 256)
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(256)
  expect(result).toMatchObject({ committed: true, revision: 7, totalChanged: 20, hasMore: true })
  expect(result.changed.length).toBeGreaterThan(0)
})

it('acknowledges the selected result event within the checkpoint receipt budget', () => {
  const before: WorkbenchView = { revision: 1, records: [] }
  const value = checkpointSchema.parse({ id: 'chapter', engagementId: 'archive', phase: 'recon', title: 'Index',
    reason: '', summary: '', next: '', evidenceIds: [], findings: [], createdAt: 1, updatedAt: 1,
    observations: [{ sessionId: 'reader', callId: 'read-index', resultSeq: 14, quote: 'chapter', scope: 'Index', unknown: 'Length' }] })
  const after: WorkbenchView = { revision: 2, records: [{ kind: 'checkpoint', value }] }
  const receipt = commandReceipt(before, after, 1024)
  expect(receipt.observationResultSeqs).toEqual([14])
  const limit = Buffer.byteLength(JSON.stringify(receipt)) - 1
  const compact = commandReceipt(before, after, limit)
  expect(compact.observationResultSeqs).toBeUndefined()
  expect(compact.hasMore).toBe(true)
  expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThanOrEqual(limit)
  const manyChanges = commandReceipt(before, { ...after, records: [...fixture().records, ...after.records] }, 512)
  expect(manyChanges.changed[0]).toEqual({ kind: 'checkpoint', id: value.id })
  expect(manyChanges.checkpointUpdatedAt).toBe(value.updatedAt)
  expect(manyChanges.hasMore).toBe(true)
  expect(Buffer.byteLength(JSON.stringify(manyChanges))).toBeLessThanOrEqual(512)
})

it('carries a saved completion advisory and drops it once published', () => {
  const completion = (status: 'saved' | 'completed') => taskCompletionSchema.parse({ status, updatedAt: 1,
    detail: status === 'saved' ? 'Record the established weakness as a finding before completing.' : '',
    results: [{ title: 'Result', result: 'Observed.', evidenceIds: ['e0'] }], limitations: '' })
  const project = (status: 'saved' | 'completed') => engagementSchema.parse({ id: 'project', title: 'Vulnerability review',
    objective: 'find the weakness', environmentIds: [], stopped: false, maxAttempts: 3, completion: completion(status) })
  const saved: WorkbenchView = { revision: 2, records: [{ kind: 'engagement', value: project('saved') }, ...fixture().records.slice(0, 1)] }
  expect(commandReceipt({ revision: 1, records: [] }, saved, 2048)).toMatchObject({
    advisory: 'Record the established weakness as a finding before completing.',
  })
  const completed: WorkbenchView = { revision: 3, records: [{ kind: 'engagement', value: project('completed') }, ...fixture().records.slice(0, 1)] }
  expect(commandReceipt(saved, completed, 2048).advisory).toBeUndefined()
})

it('reads a long record in exact revision-bound UTF-8 pages', () => {
  const view = fixture()
  const record = view.records[0]!
  if (record.kind !== 'evidence') throw new Error('Missing evidence')
  record.value.summary = '中文😀"\\'.repeat(2000)
  let offset = 0
  let text = ''
  do {
    const page = recordDetail(view, 'evidence', record.value.id, offset, 7, 512)
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(512)
    text += page.text
    if (!page.hasMore) break
    expect(page.nextOffset).toBeGreaterThan(offset)
    offset = page.nextOffset
  } while (true)
  expect(JSON.parse(text)).toEqual(record)
  expect(() => recordDetail({ ...view, revision: 8 }, 'evidence', record.value.id, offset, 7, 512)).toThrow(/revision/)
  expect(() => recordDetail(view, 'evidence', 'other', 0, 7, 512)).toThrow(/scope/)
})

it('selects original source lines under the complete JSON response budget', () => {
  const items = Array.from({ length: 100 }, (_, index) => ({
    path: 'wifi_setup.html', line: index + 1, text: '中文😀"\\ line ' + String(index + 1),
  }))
  const bytes = Buffer.from(JSON.stringify({ operation: 'read', items }))
  const collected: number[] = []
  let startLine = 40
  do {
    const page = sourceEvidenceLines(bytes, 'e1', 'wifi_setup.html', false, startLine, 51 - startLine, 300)
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(300)
    expect(page.lines.length).toBeGreaterThan(0)
    collected.push(...page.lines.map(item => item.line))
    if (!page.hasMore || page.nextLine >= 51) break
    expect(page.nextLine).toBeGreaterThan(startLine)
    startLine = page.nextLine
  } while (true)
  expect(collected).toEqual(Array.from({ length: 11 }, (_, index) => index + 40))
  expect(() => sourceEvidenceLines(bytes, 'e1', 'other.html', false, 40, 1, 300)).toThrow(/path/)
  expect(() => sourceEvidenceLines(bytes, 'e1', 'wifi_setup.html', false, 40, 1, 100)).toThrow(/budget/)
})
