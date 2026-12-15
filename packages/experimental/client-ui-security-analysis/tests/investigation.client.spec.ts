/** Investigation cards preserve the meaning and uncertainty of saved records. @module */
import { expect, it } from 'vitest'
import { recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import { investigation, investigationBranch } from '../src/client/investigation.ts'
import { investigationFixture, inventoryFixture } from './investigation-fixture.client.ts'

it('derives cards and structural edges from recorded references, not time or shared assets', () => {
  const graph = investigation(investigationFixture())
  expect(graph.cards.map(card => card.id)).toEqual([
    'asset:input', 'check:read', 'check:verify', 'finding:finding', 'checkpoint:first', 'checkpoint:second',
  ])
  expect(graph.cards.map(card => card.stage)).toEqual([
    'material', 'assessment', 'assessment', 'conclusion', 'conclusion', 'conclusion',
  ])
  expect(graph.edges).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'asset:input', target: 'check:read', relation: 'graphExamines' }),
    expect.objectContaining({ source: 'asset:input', target: 'check:verify', relation: 'graphExamines' }),
    expect.objectContaining({ source: 'check:read', target: 'check:verify', relation: 'graphDepends' }),
    expect.objectContaining({ source: 'check:read', target: 'finding:finding', relation: 'graphBasis', evidenceIds: ['source'] }),
    expect.objectContaining({ source: 'finding:finding', target: 'checkpoint:second', relation: 'graphCitedFinding' }),
  ]))
  const finding = graph.cards.find(card => card.id === 'finding:finding')!
  expect(finding).toMatchObject({ title: 'Missing ownership check', state: 'suspected' })
  expect(finding.counts).toMatchObject({ reviews: 1, observations: 1 })
  expect(graph.cards.find(card => card.id === 'check:verify')).toMatchObject({ attention: true, state: 'blocked' })
  expect(graph.direction?.record.value).toMatchObject({ id: 'second' })
  expect(graph.missing.get('finding:finding')).toBe(1)
})

it('folds member assets, observations and reviews into their owning cards', () => {
  const view = investigationFixture()
  const artifact = { sha256: 'c'.repeat(64), size: 10, mediaType: 'text/plain' }
  view.records.push(recordSchema.parse({ kind: 'asset', value: { id: 'member', engagementId: 'project', label: 'handler.c',
    artifact, format: 'other', identity: 'measured', parentId: 'input' } }))
  const graph = investigation(view)
  expect(graph.cards.map(card => card.id)).toEqual([
    'asset:input', 'check:read', 'check:verify', 'finding:finding', 'checkpoint:first', 'checkpoint:second',
  ])
  const material = graph.cards.find(card => card.id === 'asset:input')!
  expect(material.members.map(member => member.id)).toEqual(['asset:member'])
  expect(material.counts).toMatchObject({ members: 1 })
  const read = graph.cards.find(card => card.id === 'check:read')!
  expect(read.members.map(member => member.id)).toEqual(['evidence:source'])
  expect(read.counts).toMatchObject({ observations: 1 })
  const finding = graph.cards.find(card => card.id === 'finding:finding')!
  expect(finding.members.map(member => member.id)).toEqual(['evidence:partial', 'review:review'])
  const partial = finding.members.find(member => member.id === 'evidence:partial')!
  expect(partial).toMatchObject({ attention: true, state: 'failed' })
  expect(finding.attention).toBe(true)
})

it('keeps the current research direction as a banner while preserving checkpoint cards', () => {
  const graph = investigation(investigationFixture())
  expect(graph.cards.filter(card => card.record.kind === 'checkpoint').map(card => card.id))
    .toEqual(['checkpoint:first', 'checkpoint:second'])
  expect(graph.direction?.title).toBe('Inspect authorization')
  const updated = investigationFixture()
  const later = updated.records.find(record => record.kind === 'checkpoint' && record.value.id === 'first')
  if (later?.kind !== 'checkpoint') throw new Error('Fixture failed to expose the earlier checkpoint')
  later.value.updatedAt = 5
  expect(investigation(updated).direction?.title).toBe('Locate entry point')
})

it('retains separate identities for equal titles and does not mutate committed records', () => {
  const view = investigationFixture()
  const before = structuredClone(view)
  const graph = investigation(view)
  const check = graph.cards.find(card => card.id === 'check:verify')
  const finding = graph.cards.find(card => card.id === 'finding:finding')!
  expect(check).toMatchObject({ attention: true, state: 'blocked' })
  expect(finding.members.find(member => member.id === 'review:review')?.title).toBe(finding.title)
  expect(graph.cards.find(card => card.id === 'finding:finding')?.members.find(member => member.id === 'review:review')?.title)
    .toBe('Missing ownership check')
  expect(view).toEqual(before)
})

it('folds saved outcomes and reports into one conclusion card', () => {
  const view = investigationFixture()
  const artifact = { sha256: 'a'.repeat(64), size: 100, mediaType: 'text/plain' }
  view.records.push(recordSchema.parse({ kind: 'engagement', value: { id: 'project', title: 'Inspection', objective: 'Read the handler',
    environmentIds: ['local'], maxAttempts: 1, stopped: false, completion: { status: 'saved', detail: '', updatedAt: 3,
      summary: 'Handler inspected', results: [{ title: 'Behavior', result: 'Returns input', evidenceIds: ['source'] }],
      limitations: 'Caller unverified', checkpointId: 'second' } } }))
  const graph = investigation(view)
  const conclusion = graph.cards.find(card => card.id === 'engagement:project')!
  expect(conclusion).toMatchObject({ summary: 'Handler inspected', state: 'completed', stage: 'conclusion' })
  const withReport = investigationFixture()
  withReport.records.push(view.records.find(record => record.kind === 'engagement')!)
  withReport.records.push(recordSchema.parse({ kind: 'report', value: { id: 'result', engagementId: 'project', revision: 5,
    checkpointId: 'second', evidenceIds: ['source'], markdown: artifact, json: artifact, createdAt: 3 } }))
  const delivered = investigation(withReport)
  const deliveredCard = delivered.cards.find(card => card.id === 'engagement:project')!
  expect(deliveredCard.members.map(member => member.id)).toEqual(['report:result'])
  const report = deliveredCard.members.find(member => member.id === 'report:result')!
  expect(report).toMatchObject({ state: 'reportDelivered', running: false })
  expect(delivered.cards.some(card => card.id === 'report:result')).toBe(false)
})

it('links historical statements to their material and submission context without asserting an item check', () => {
  const view = inventoryFixture(false)
  const graph = investigation(view)
  expect(graph.cards.map(card => card.id)).toEqual(['asset:catalog', 'engagement:project', 'checkpoint:last'])
  expect(graph.edges).toEqual([
    expect.objectContaining({ source: 'checkpoint:last', target: 'engagement:project', relation: 'graphAtSubmission' }),
    expect.objectContaining({ source: 'asset:catalog', target: 'engagement:project', relation: 'graphBasis' }),
  ])
  const outcome = graph.cards.find(card => card.id === 'engagement:project')!
  expect(outcome.state).toBe('graphSaved')
  expect(outcome.results.map(row => row.check)).toEqual([undefined, undefined])
  expect(graph.missing.size).toBe(0)
  const engagement = view.records.find(row => row.kind === 'engagement')!.value
  delete engagement.completion!.checkpointId
  view.records = view.records.filter(row => row.kind !== 'evidence')
  const incomplete = investigation(view)
  expect(incomplete.edges).toEqual([])
  expect(incomplete.missing.has('engagement:project')).toBe(true)
  expect(incomplete.cards.find(card => card.id === 'engagement:project')?.attention).toBe(true)
})

it('keeps shared evidence distinct from check dependencies and separates direction order from support', () => {
  const graph = investigation(inventoryFixture(true))
  const reading = graph.cards.find(card => card.id === 'evidence:catalog-read')!
  expect(graph.edges.filter(edge => edge.source === reading.id).map(edge => edge.target).sort())
    .toEqual(['check:check-0', 'check:check-1', 'checkpoint:last', 'engagement:project'])
  expect(graph.edges.filter(edge => edge.relation === 'graphDepends')).toHaveLength(1)
  expect(graph.edges).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'asset:catalog', target: reading.id, relation: 'graphSubject' }),
    expect.objectContaining({ source: 'check:check-1', target: 'checkpoint:last', relation: 'graphProgress' }),
    expect.objectContaining({ source: 'checkpoint:previous', target: 'checkpoint:last', relation: 'graphNextDirection' }),
    expect.objectContaining({ source: 'check:check-0', target: 'engagement:project', relation: 'graphSubmitted' }),
  ]))
  const outcome = graph.cards.find(card => card.id === 'engagement:project')!
  expect(outcome.results.map(row => row.check?.id)).toEqual(['check:check-0', 'check:check-1'])
  expect(graph.missing.size).toBe(0)
})

it('keeps original citations when shared observations collapse onto the same material', () => {
  const view = inventoryFixture(true)
  const first = view.records.find(row => row.kind === 'evidence')!
  const checkpoint = view.records.find(row => row.kind === 'checkpoint' && row.value.id === 'last')
  if (checkpoint?.kind !== 'checkpoint') throw new Error('Missing checkpoint')
  checkpoint.value.evidenceIds.push('other')
  const other = recordSchema.parse({ ...first, value: { ...first.value, id: 'other' } })
  const updated = { ...view, records: [...view.records, other] }
  const graph = investigation(updated, [], { groupShared: true })
  expect(graph.cards.some(card => card.record.kind === 'evidence')).toBe(false)
  expect(graph.cards.find(card => card.id === 'asset:catalog')?.counts.observations).toBe(2)
  const citations = graph.edges.filter(edge => edge.source === 'asset:catalog' && edge.target === 'checkpoint:last')
  expect(citations).toMatchObject([{ relation: 'graphBasis', evidenceIds: ['catalog-read', 'other'] }])
  const focused = investigation(updated, [], { groupShared: true, focus: 'evidence:other' })
  const branch = investigationBranch(focused.edges, 'evidence:other')
  expect(branch.cards).toEqual(new Set([
    'asset:catalog', 'evidence:other', 'checkpoint:last', 'engagement:project',
  ]))
  expect(focused.edges.filter(edge => branch.edges.has(edge.id)).map(edge => edge.relation).sort())
    .toEqual(['graphAtSubmission', 'graphBasis', 'graphSubject'])
  expect(graph.missing.size).toBe(0)
})

it('follows both directions through a focused record without collecting siblings of its sources', () => {
  const graph = investigation(investigationFixture())
  const branch = investigationBranch(graph.edges, 'finding:finding')
  expect(branch.cards).toEqual(new Set(['asset:input', 'check:read', 'finding:finding', 'checkpoint:second']))
})
