/** Journal-derived reminders across corrections, failed attempts and bounded history. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ProjectReview } from '../src/analysis-review.ts'
import { investigationProgress } from '../src/investigation-progress.ts'
import { ResearchNotebook } from '../src/research-notebook.ts'
import { recordSchema, type EngagementId, type SecurityCheckpointId, type SecurityRecord } from '../src/workbench/model.ts'

const project = recordSchema.parse({ kind: 'engagement', value: {
  id: 'catalogue', title: 'Catalogue', objective: 'Identify the edition', environmentIds: [], stopped: false, maxAttempts: 1,
} })

function evidence(id: string, fields = {}) {
  return recordSchema.parse({ kind: 'evidence', value: {
    id, engagementId: 'catalogue', assetId: 'index', title: 'Printed entry', summary: 'Untrusted provider summary',
    artifact: { sha256: 'a'.repeat(64), mediaType: 'text/plain', size: 10 }, provider: 'fixture', operation: 'read page',
    toolVersion: '1', request: { private: 'private request' }, source: { sessionId: 'session', callId: id },
    incomplete: false, createdAt: 1, ...fields,
  } })
}

function check(id: string, fields = {}) {
  return recordSchema.parse({ kind: 'check', value: {
    id, engagementId: 'catalogue', assetId: 'index', title: id, phase: 'assessment', criterion: 'Read ' + id,
    dependencies: [], evidenceIds: [], status: 'planned', attempts: 0, rationale: 'Not started', ...fields,
  } })
}

function judgment(id: string, fields = {}) {
  return recordSchema.parse({ kind: 'judgment', value: {
    id, engagementId: 'catalogue', title: 'Hypothesis ' + id, status: 'active',
    evidenceIds: [], observations: [], dependsOn: [], ...fields,
  } })
}

function notebook(records: SecurityRecord[]) {
  return new ResearchNotebook().read(investigationProgress({ revision: 1, records: [project, ...records] }), 'restore')
}

it('recovers the open criterion, blockers, and usable sources separately from unsuccessful reads', () => {
  expect(notebook([])).toBe('')
  const text = notebook([
    check('imprint', { progress: { summary: 'Missing last page', blocked: true, next: 'Request complete copy' } }),
    check('introduction', { status: 'completed', evidenceIds: ['full'], rationale: 'Present', coverage: 'Pages 1–3' }),
    check('appendix', { dependencies: ['introduction'] }),
    evidence('full'), evidence('short', { incomplete: true }), evidence('error', { failure: 'Private failure detail' }),
  ])
  expect(text).toContain('"objective":"Identify the edition"')
  expect(text).toContain('"openCheck":{"checkId":"appendix"')
  expect(text).toContain('"blockedChecks":{"items":[{"checkId":"imprint"')
  expect(text).toContain('Missing last page')
  expect(text).toContain('Request complete copy')
  expect(text).toContain('"evidenceIds":["full"]')
  expect(text).toContain('Pages 1–3')
  expect(text).toContain('"failedAttempts":{"items":[{"evidenceId":"error","method":"read page"}]')
  expect(text).not.toMatch(/short|Private failure detail|private request|Untrusted provider summary/u)
})

it('keeps provisional checks separate even after their owner marked them complete', () => {
  const text = notebook([
    evidence('partial', { incomplete: true }), evidence('inventory', { observationKind: 'inventory' }),
    check('first', { status: 'completed', evidenceIds: ['partial'], rationale: 'Covered everything' }),
    check('second', { status: 'completed', evidenceIds: ['inventory'], rationale: 'Confirmed text' }),
  ])
  expect(text).toContain('"incompleteEvidence":true')
  expect(text).toContain('"inventoryOnly":true')
  expect(text.match(/"needsReview":true/gu)).toHaveLength(2)
  expect(text).not.toMatch(/Covered everything|Confirmed text/u)
})

it('uses the current working checkpoint and drops its interpretation on withdrawal', () => {
  const checkpoint = recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'copy', checkId: 'edition', engagementId: 'catalogue', title: 'Edition', phase: 'assessment',
    reason: 'First copy', summary: 'Earlier interpretation', next: 'Read cover', findings: [], evidenceIds: ['new'],
    createdAt: 1, updatedAt: 2,
  } })
  const records = [evidence('old'), evidence('new'), checkpoint, check('edition', { evidenceIds: ['old'],
    progress: { summary: 'Copy date only', reassessment: 'Dates may differ', next: 'Read cover', blocked: false } })]
  const text = notebook(records)
  expect(text).toContain('"evidenceIds":["new"]')
  expect(text).toContain('Dates may differ')
  expect(text).not.toMatch(/Earlier interpretation|"old"/u)
  const revised = notebook([...records, judgment('old', { status: 'withdrawn', reason: 'Misidentified copy',
    checkpoint: { id: 'copy', updatedAt: 2 } })])
  expect(revised).toContain('Misidentified copy')
  expect(revised).not.toMatch(/Read cover|Copy date only|Dates may differ|Earlier interpretation/u)
})

it('retains competing hypotheses and the comparison that contradicts a retired claim', () => {
  const text = notebook([
    evidence('date'), judgment('alpha'), judgment('beta', { dependsOn: ['alpha'] }),
    judgment('obsolete', { status: 'stale' }),
    judgment('counter', { comparison: { criterion: 'Printed in the same year', outcome: 'contradicts',
      result: 'Two distinct dates' }, evidenceIds: ['date'] }),
  ])
  expect(text).toContain('Hypothesis alpha')
  expect(text).toContain('Hypothesis beta')
  expect(text).toContain('"dependsOn":["alpha"]')
  expect(text).toContain('"state":"contradicts"')
  expect(text).toContain('Two distinct dates')
  expect(text).toContain('"firstEvidenceId":"date"')
  expect(text).toContain('"contradictedClaim":"Hypothesis counter"')
  expect(text).not.toMatch(/Hypothesis obsolete|"title":"Hypothesis counter"/u)
})

it('keeps recent counterexamples scoped without invalidating an independently updated checkpoint', () => {
  const observation = { sessionId: 'reader', resultSeq: 3, callId: 'label', quote: 'Second printing',
    scope: 'Copy B', unknown: 'Edition' }
  const records = Array.from({ length: 6 }, (_, i) => judgment('date-' + String(i), { observations: [observation],
    comparison: { criterion: observation.scope, outcome: 'contradicts', result: observation.quote } }))
  const page = recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'label', engagementId: 'catalogue', title: 'Imprint', phase: 'assessment', reason: 'Another copy',
    summary: 'Undated', next: 'Check the cover', observations: [observation], evidenceIds: [], findings: [], createdAt: 1, updatedAt: 2,
  } })
  const text = notebook([...records, page])
  expect(text).toContain('"state":"contradicts","count":6')
  expect(text.match(/"contradictedClaim"/gu)).toHaveLength(4)
  expect(text.match(/Second printing/gu)).toHaveLength(1)
  expect(text).toContain('Hypothesis date-2')
  expect(text).toContain('Hypothesis date-5')
  expect(text).not.toMatch(/date-1|checkpointNeedsReview/u)
  expect(text).toContain('Check the cover')
})

it('limits each selection and makes omissions visible without breaking Unicode characters', () => {
  const text = notebook(Array.from({ length: 7 }, (_, i) => check('section-' + String(i), {
    status: 'interrupted', criterion: 'a'.repeat(239) + '📚' + 'b'.repeat(300),
  })))
  expect(text).toContain('"omitted":3')
  expect(text).not.toContain('section-2')
  expect(text).toContain('section-6')
  expect(text).toContain('a'.repeat(239) + '…')
  expect(text).not.toContain('bbbb')
  expect(text).not.toContain('\\ud83d')
})

function checklist(...ids: string[]) {
  const items = ids.map(checkId => ({ key: checkId, checkId, required: true }))
  return recordSchema.parse({ kind: 'engagement', value: { ...project.value, requirements: { version: 1, items } } })
}

function direction(checkId: string, summary: string, next: string) {
  return recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'saved-' + checkId, checkId, engagementId: 'catalogue', title: checkId, phase: 'assessment',
    reason: 'Read ' + checkId, summary, next, findings: [], evidenceIds: ['copy'], createdAt: 1, updatedAt: 1,
  } })
}

it('restores native evidence only within the accepted item and keeps the original source partial', () => {
  const accepted = checklist('edition')
  const saved = recordSchema.parse({ kind: 'engagement', value: { ...accepted.value, completion: {
    results: [{ requirement: 'edition', title: 'Edition', result: 'First printing', evidenceIds: ['copy'] }],
    limitations: 'One copy', status: 'saved', detail: 'Saved', updatedAt: 2,
  } } })
  const records = [
    saved, evidence('copy', { provider: 'session-tool', incomplete: true }),
    check('edition', { status: 'completed', coverage: 'Cover only', evidenceIds: ['copy'], rationale: 'Imprint checked' }),
    direction('edition', 'Imprint checked', ''), judgment('other', { evidenceIds: ['copy'] }),
  ]
  const progress = investigationProgress({ revision: 2, records })
  const notes = new ResearchNotebook()
  const text = notes.read(progress, 'restore')
  expect(text).toContain('"priority":"result-saved"')
  expect(text.match(/"scopedEvidenceIds":\["copy"\]/gu)).toHaveLength(1)
  expect(text).toContain('"checkId":"edition","result":"First printing"')
  expect(text).toContain('"coverage":"Cover only"')
  expect(text).toContain('"completeEvidenceCount":0')
  expect(text).not.toMatch(/needsReview|checkpointNeedsReview|incompleteEvidence|"evidenceIds"/u)
  expect(progress.recorded.has('edition')).toBe(true)
  expect(progress.recorded.size).toBe(2)
  expect(notes.read(progress)).toBe('')
  const withdrawn = investigationProgress({ revision: 3, records: [...records, judgment('old', {
    status: 'withdrawn', checkpoint: { id: 'saved-edition', updatedAt: 1 },
  })] })
  const update = notes.read(withdrawn)
  expect(withdrawn.readyToSubmit).toBe(false)
  expect(withdrawn.reviewItems.map(item => item.key)).toEqual(['edition'])
  expect(update).toContain('"priority":"review"')
  expect(update).not.toMatch(/First printing|Imprint checked/u)
})

it('keeps scope with a saved result when its check is omitted and rejects a substituted source', () => {
  const accepted = checklist('first')
  const restore = (source: string) => {
    const saved = recordSchema.parse({ kind: 'engagement', value: { ...accepted.value, completion: {
      results: [{ requirement: 'first', title: 'Page', result: 'Printed', evidenceIds: [source] }],
      limitations: '', status: 'saved', detail: 'Saved', updatedAt: 2,
    } } })
    const records = [saved, evidence('copy', { provider: 'session-tool', incomplete: true }),
      evidence('other', { provider: 'session-tool', incomplete: true }), evidence('full'),
      check('first', { status: 'completed', evidenceIds: ['copy'], coverage: 'First page' }),
      ...['a', 'b', 'c', 'd'].map(id => check(id, { status: 'completed', evidenceIds: ['full'] }))]
    return new ResearchNotebook().read(investigationProgress({ revision: 2, records }), 'restore')
  }
  expect(restore('copy')).toContain('"scopedEvidenceIds":["copy"],"coverage":"First page","result":"Printed"')
  const other = restore('other')
  expect(other).toContain('"reviewEvidenceIds":["other"],"needsReview":true')
  expect(other).not.toContain('"result":"Printed"')
})

it('keeps covered member evidence local to its accepted workspace item and flags inventory alone', () => {
  const registered = checklist('edition', 'contents')
  const workspace = recordSchema.parse({ kind: 'engagement', value: { ...registered.value,
    workspaceMaterials: { root: '/catalogue', assetId: 'index' } } })
  const records = [workspace, recordSchema.parse({ kind: 'asset', value: {
    kind: 'workspace', id: 'index', engagementId: 'catalogue', label: 'Catalogue', root: '/catalogue' } }),
  recordSchema.parse({ kind: 'asset', value: {
    id: 'file', engagementId: 'catalogue', label: 'Cover', identity: 'measured', format: 'other',
    parentId: 'index', inputSource: { kind: 'path', path: '/catalogue/cover' },
    artifact: { sha256: 'a'.repeat(64), mediaType: 'text/plain', size: 10 } } }),
  evidence('scan', { assetId: 'file', incomplete: true }),
  evidence('list', { assetId: 'file', incomplete: true, observationKind: 'inventory' }),
  check('edition', { status: 'completed', coverage: 'First line', evidenceIds: ['scan'] }),
  check('contents', { status: 'completed', coverage: 'File names', evidenceIds: ['list'] })]
  const progress = investigationProgress({ revision: 1, records })
  expect(progress.classifyEvidence(['scan'], 'edition').scopedIds).toEqual(['scan'])
  expect(progress.classifyEvidence(['scan'], 'contents').reviewIds).toEqual(['scan'])
  expect([...progress.needsReview]).toEqual(['contents'])
})

it('does not transfer a coverage statement to another check, source, or failed observation', () => {
  const completed = { status: 'completed', evidenceIds: ['copy'], coverage: 'Cover only' }
  const records = [
    checklist('edition', 'no-scope', 'failed', 'missing', 'foreign'),
    evidence('copy', { provider: 'session-tool', incomplete: true }),
    evidence('error', { provider: 'session-tool', incomplete: true, failure: 'Failed' }),
    evidence('other', { provider: 'session-tool', incomplete: true, assetId: 'different' }),
    check('edition', completed), check('unregistered', completed), check('no-scope', { ...completed, coverage: undefined }),
    check('failed', { ...completed, evidenceIds: ['error'] }), check('missing', { ...completed, evidenceIds: ['missing'] }),
    check('foreign', { ...completed, evidenceIds: ['other'] }),
  ]
  const progress = investigationProgress({ revision: 1, records })
  expect([...progress.needsReview]).toEqual(['unregistered', 'no-scope', 'failed', 'missing', 'foreign'])
  expect(progress.readyToSubmit).toBe(false)
  expect(progress.classifyEvidence(['copy']).reviewIds).toEqual(['copy'])
})

it('resumes the current direction when two checklist items are in progress', () => {
  const working = (id: string) => check(id, { progress: { summary: id, next: 'Compare ' + id, blocked: false } })
  const progress = investigationProgress({ revision: 2, records: [
    checklist('cover', 'imprint'), working('cover'), working('imprint'), evidence('copy'),
    direction('cover', 'cover', 'Compare cover'), direction('imprint', 'imprint', 'Compare imprint'),
  ] })
  expect(progress.openCheckId).toBe('imprint')
})

it('resumes a reopened prerequisite without restoring the dependent item’s former progress', () => {
  const progress = investigationProgress({ revision: 3, records: [
    checklist('edition', 'date'), check('edition', { dependencies: ['date'], evidenceIds: ['copy'], rationale: 'Reopened' }),
    check('date', { rationale: 'Reopened', evidenceIds: ['copy'] }), evidence('copy'),
    direction('date', 'First printing', ''), direction('edition', 'Edition settled', 'Publish entry'),
  ] })
  expect(progress.openCheckId).toBe('date')
  const obsolete = /First printing|Edition settled|Publish entry/u
  expect(new ResearchNotebook().read(progress)).not.toMatch(obsolete)
  expect(new ResearchNotebook().read(progress, 'restore')).not.toMatch(obsolete)
  expect([...progress.recorded].join(' ')).not.toMatch(obsolete)
})

it('preserves blocked and interrupted states over earlier progress and omits raw failures', () => {
  const text = notebook([
    check('cover', { status: 'blocked', rationale: 'Private exception' }),
    check('index', { status: 'interrupted', rationale: 'Private exception',
      progress: { summary: 'Read headings', next: 'Read entries', blocked: false } }),
  ])
  expect(text).toContain('"state":"blocked"')
  expect(text).toContain('"state":"interrupted"')
  expect(text).not.toMatch(/Private exception|"state":"working"/u)
})

it('withholds the completion summary on a normal handoff when its source failed', () => {
  const progress = investigationProgress({ revision: 2, records: [
    project, check('edition', { status: 'completed', evidenceIds: ['copy'], rationale: 'Edition verified' }),
    direction('edition', 'Edition verified', ''), evidence('copy', { incomplete: true, failure: 'Read failed' }),
  ] })
  const text = new ResearchNotebook().read(progress)
  expect(text).toContain('"checkId":"edition"')
  expect(text).not.toContain('Edition verified')
})

it('updates changed sections, clears obsolete claims and resets the comparison on recovery or project change', () => {
  const notes = new ResearchNotebook()
  const current = (time: number, records: SecurityRecord[] = []) => investigationProgress({ revision: time, records: [
    project, evidence('copy'), recordSchema.parse({ kind: 'checkpoint', value: {
      id: 'copy', title: 'Index', engagementId: 'catalogue', phase: 'assessment', reason: 'Index page',
      summary: '完整目录', next: 'Check page counts', findings: [], evidenceIds: ['copy'],
      observations: [{ callId: 'copy', sessionId: 'session', resultSeq: 3, quote: '第 1 页', scope: '首页', unknown: '总页数' }],
      createdAt: 1, updatedAt: time,
    } }), ...records,
  ] })
  const full = notes.read(current(1))
  expect(full).toContain('完整目录')
  expect(full).toContain('perform that saved check before broadening the search')
  expect(notes.read(current(2))).toBe('')
  const disputed = current(2, [judgment('date', { checkpoint: { id: 'copy', updatedAt: 2 },
    status: 'withdrawn', reason: '封面不能证明目录完整' })])
  const change = notes.read(disputed)
  expect(change).toContain('Research notebook update.')
  expect(change).toContain('"priority":"review"')
  expect(change).toContain('"checkpointUpdatedAt":2')
  expect(change).toContain('封面不能证明目录完整')
  expect(change).toContain('"clear":["checkpoint"]')
  expect(change).not.toMatch(/完整目录|Check page counts|第 1 页|Identify the edition/u)
  expect(change.length).toBeLessThan(full.length)
  expect(notes.read(disputed)).toBe('')
  const recovery = notes.read(disputed, 'restore')
  expect(recovery).toContain('Research notebook.')
  expect(recovery).toContain('第 1 页')
  expect(recovery).not.toContain('完整目录')
  expect(notes.read(disputed)).toBe('')
  const other = recordSchema.parse({ kind: 'engagement', value: { ...project.value, id: 'another', objective: 'Count entries' } })
  const another = notes.read(investigationProgress({ revision: 1, records: [other,
    check('index', { engagementId: 'another' })] }))
  expect(another).toContain('Research notebook.')
  expect(another).toContain('Count entries')
  expect(another).not.toMatch(/封面|目录|第 1 页|Check page counts|"clear"/u)
})

it('distinguishes a passed check, a blocker and a saved result without inferring completion from a report', () => {
  const done = [evidence('copy'), check('index', { status: 'completed', evidenceIds: ['copy'] })]
  expect(notebook(done)).toContain('"priority":"verify-coverage"')
  expect(notebook([check('index', { progress: { blocked: true, summary: 'Missing page', next: 'Obtain a scan' } })]))
    .toContain('"priority":"unblock"')
  const saved = recordSchema.parse({ kind: 'engagement', value: { ...project.value, completion: {
    results: [{ title: 'Page', result: 'Page found', evidenceIds: ['copy'] }], limitations: '', status: 'failed',
    detail: 'Report rendering error', checkpointId: 'index', updatedAt: 1,
  } } })
  const text = new ResearchNotebook().read(investigationProgress({ revision: 1, records: [saved, ...done] }))
  expect(text).toContain('"priority":"result-saved"')
  expect(text).toContain('"savedResults":{"items":[{"title":"Page","evidenceIds":["copy"],"result":"Page found"}]')
  expect(text).not.toContain('Report rendering error')
  const afterCorrection = (id: string) => new ResearchNotebook().read(investigationProgress({ revision: 2, records: [
    saved, ...done, judgment('page', { status: 'withdrawn', checkpoint: { id, updatedAt: 1 } }),
  ] }))
  expect(afterCorrection('unrelated')).toContain('Page found')
  expect(afterCorrection('index')).toContain('"priority":"review"')
  expect(afterCorrection('index')).not.toContain('Page found')
  const partial = new ResearchNotebook().read(investigationProgress({ revision: 2, records: [saved, evidence('copy', { incomplete: true })] }))
  expect(partial).toContain('"reviewEvidenceIds":["copy"],"needsReview":true')
  expect(partial).not.toMatch(/Page found|"evidenceIds"/u)
})

it('keeps pending review ahead of delivery when the affected result falls outside the displayed list', () => {
  const results = ['earlier', 'one', 'two', 'three', 'four'].map(title => ({
    title, result: 'Checked', evidenceIds: [title],
  }))
  const saved = recordSchema.parse({ kind: 'engagement', value: { ...project.value, completion: {
    results, limitations: '', status: 'saved', detail: 'Saved', updatedAt: 1,
  } } })
  const records = results.map(row => evidence(row.title, { incomplete: row.title === 'earlier' }))
  const text = new ResearchNotebook().read(investigationProgress({ revision: 1, records: [saved, ...records] }))
  expect(text).toContain('"priority":"review"')
  expect(text).toContain('"omitted":1')
  expect(text).not.toContain('earlier')
})

it('reminds once about repeated failures before a checkpoint without counting stalled reviews', () => {
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: 1, records: [project] }),
  })
  const batch = { scheduled: true, busy: false, restoring: false, repeatedFailure: true }
  expect(review.afterBatch(batch)).toEqual([])
  expect(review.afterBatch({ ...batch, repeatedFailure: false })).toEqual([])
  expect(review.afterBatch({ ...batch, busy: true })).toEqual([])
  expect(review.afterBatch({ ...batch, restoring: true })).toEqual([])
  expect(review.afterBatch(batch).join(' ')).toContain('contradicts a premise')
  expect(review.afterBatch(batch)).toEqual([])
  expect(review.stalledReviews).toBe(0)
})

it('counts scheduled idle reviews, delays a blocked hint and preserves the count through busy or restore batches', () => {
  const records = [project]
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: records.length, records }),
  })
  const batch = { scheduled: true, busy: false, restoring: false }
  review.afterBatch(batch)
  review.afterBatch(batch)
  expect(review.stalledReviews).toBe(0)
  records.push(recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'imprint', title: 'Imprint', engagementId: 'catalogue', phase: 'assessment', reason: 'Read a page',
    summary: 'Tentative date', next: 'Check the cover', evidenceIds: [], findings: [], createdAt: 1, updatedAt: 1,
  } }))
  review.changed('checkpoint')
  const sourceWarning = review.afterBatch(batch).join(' ')
  expect(sourceWarning).toContain('no linked usable source')
  expect(sourceWarning).not.toContain('contradicts a premise')
  expect(review.afterBatch({ ...batch, scheduled: false }).join(' ')).toContain('contradicts a premise')
  expect(review.afterBatch(batch).join(' ')).not.toContain('contradicts a premise')
  expect(review.stalledReviews).toBe(2)
  review.afterBatch({ ...batch, busy: true })
  expect(review.stalledReviews).toBe(2)
  review.afterBatch(batch)
  review.afterBatch({ ...batch, restoring: true })
  expect(review.stalledReviews).toBe(3)
  review.afterBatch(batch)
  expect(review.stalledReviews).toBe(4)
  review.changed('update')
  expect(review.stalledReviews).toBe(4)
})

it('keeps the stall count across rewritten checklist notes until a new source or state is recorded', () => {
  const records = [checklist('edition')]
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: 1, records }),
  })
  const batch = { scheduled: true, busy: false, restoring: false }
  const write = (next: string, evidenceIds: string[], blocked = false) => {
    const summary = 'Preliminary reading ' + next
    records[1] = check('edition', { progress: { summary, next, blocked } })
    records[2] = recordSchema.parse({ kind: 'checkpoint', value: { ...direction('edition', summary, next).value, evidenceIds } })
    review.changed('progress')
    review.afterBatch({ ...batch, scheduled: false })
    return review.afterBatch(batch).join(' ')
  }
  write('Check the title', [])
  expect(write('Read the cover', [])).toContain('no cited evidence')
  expect(review.stalledReviews).toBe(1)
  expect(write('Revisit the cover', [])).not.toContain('no cited evidence')
  expect(review.stalledReviews).toBe(2)
  records.push(evidence('copy'))
  write('Compare the index', ['copy'])
  expect(review.stalledReviews).toBe(0)
  records.push(evidence('alias', { source: { sessionId: 'session', callId: 'copy' } }))
  write('Repeat the comparison', ['alias'])
  expect(review.stalledReviews).toBe(1)
  records.push(evidence('repeat'))
  write('Repeat with a new call', ['repeat'])
  expect(review.stalledReviews).toBe(2)
  records.push(evidence('new-content', { artifact: { sha256: 'b'.repeat(64), mediaType: 'text/plain', size: 11 } }))
  write('Compare changed content', ['new-content'])
  expect(review.stalledReviews).toBe(0)
  write('Request the missing pages', ['copy'], true)
  expect(review.stalledReviews).toBe(0)
})

it('repeats the process-document reminder for every scheduled mining batch in the same turn', () => {
  const mining = recordSchema.parse({ kind: 'engagement', value: { ...project.value,
    moduleSelection: { mode: 'manual', modules: ['mining'], reason: '' },
  } })
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: 1, records: [mining] }),
  })
  const batch = { scheduled: true, busy: false, restoring: false }
  for (const notices of [review.afterBatch(batch), review.afterBatch(batch)]) {
    expect(notices.filter(text => text.includes('analysisDirectory/process/'))).toHaveLength(1)
    expect(notices.join(' ')).toContain('Before further reading')
    expect(notices.join(' ')).toContain('completion counts')
  }
  expect(review.afterBatch({ ...batch, scheduled: false })).toEqual([])
})

it('keeps a checkpoint citation warning when the same batch also changes the notebook', () => {
  const checkpoint = recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'imprint', title: 'Imprint', engagementId: 'catalogue', phase: 'assessment', reason: 'Read a page',
    summary: 'Tentative date', next: 'Check the cover', evidenceIds: [], findings: [], createdAt: 1, updatedAt: 1,
  } })
  const records = [project, checkpoint]
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: records.length, records }),
  })
  expect(review.read('resume')).toContain('Tentative date')
  const batch = { scheduled: false, busy: false, restoring: false }
  records.push(judgment('imprint'))
  review.changed('checkpoint')
  review.changed('update')
  const notices = review.afterBatch(batch)
  expect(notices).toHaveLength(2)
  expect(notices[0]).toContain('no linked usable source')
  expect(notices[1]).toContain('Research notebook update.')
  expect(notices[1]).not.toContain('Tentative date')
  records.push(evidence('miss', { failure: 'Missing cover' }))
  review.changed('checkpoint')
  expect(review.afterBatch(batch)).toEqual([])
  expect(review.read('closing')).toBe('')
  expect(review.read('restore')).not.toContain('Tentative date')
  expect(review.read('closing')).toBe('')
})

it('leaves linked evidence in the journal until recovery without requesting a duplicate excerpt', () => {
  const checkpoint = recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'imprint', title: 'Imprint', singleObjective: true, engagementId: 'catalogue', phase: 'assessment',
    reason: 'Read a page', summary: 'Tentative date', next: 'Compare copies', evidenceIds: ['copy'],
    findings: [], createdAt: 1, updatedAt: 1,
  } })
  const records = [project, evidence('copy'), evidence('miss', { failure: 'Missing page' }), checkpoint]
  const review = new ProjectReview(brandString<EngagementId>('catalogue'), SessionId('reader'), {
    view: () => ({ revision: 1, records }),
  })
  review.changed('checkpoint')
  const batch = { scheduled: true, busy: false, restoring: false }
  expect(review.afterBatch(batch)).toEqual([])
  expect(review.afterBatch(batch).join(' ')).not.toContain('Research notebook')
  expect(review.read('closing')).toBe('')
  const restored = review.read('restore')
  expect(restored).toContain('"linkedEvidenceIds":["copy"]')
  expect(restored).toContain('Compare copies')
  expect(restored).not.toMatch(/Tentative date|Read a page/u)
  expect(review.read('closing')).toBe('')
})

it('shows one distinct quote per earlier direction when the journal sample has a gap', () => {
  const page = (resultSeq: number) => ({ sessionId: SessionId('reader'), callId: 'page-' + String(resultSeq),
    resultSeq, quote: 'Page ' + String(resultSeq), scope: 'One copy', unknown: 'Other editions' })
  const earlier = brandString<SecurityCheckpointId>('earlier')
  const history = { omitted: true, observations: [1, 2, 8, 9].map(revision => ({
    revision, checkpointId: earlier, observation: page(revision),
  })) }
  const prior = recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'pages', title: 'Pagination', engagementId: 'catalogue', phase: 'assessment', reason: 'Read index',
    summary: 'Old estimate', next: 'Read cover', observations: [page(5), page(6), page(7), page(9)],
    evidenceIds: [], findings: [], createdAt: 3, updatedAt: 4,
  } })
  const restore = (previousCheckpointId: string, extra: SecurityRecord[] = []) => {
    const current = recordSchema.parse({ kind: 'checkpoint', value: {
      id: 'cover', previousCheckpointId, title: 'Cover', engagementId: 'catalogue', phase: 'assessment',
      reason: 'Check date', summary: 'New estimate', next: 'Compare copies', observations: [page(8), page(9)],
      evidenceIds: [], findings: [], createdAt: 5, updatedAt: 6,
    } })
    const progress = investigationProgress({ revision: 9, records: [project, prior, current, ...extra], observationHistory: history })
    return new ResearchNotebook().read(progress, 'restore')
  }
  const notes = restore('pages')
  expect(notes.match(/"resultSeq":\d+/gu)).toEqual([8, 9, 5, 2].map(seq => '"resultSeq":' + String(seq)))
  expect(notes).toContain('"historyTruncated":true')
  expect(notes).not.toMatch(/New estimate|Old estimate|Read cover/u)
  expect(restore('missing')).not.toContain('Page 5')
  expect(restore('pages', [judgment('old', { checkpoint: { id: 'pages', updatedAt: 4 }, status: 'withdrawn' })]))
    .not.toContain('Page 5')
})
