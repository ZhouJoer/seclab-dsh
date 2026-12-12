import { describe, expect, it } from 'vitest'
import { completionArguments, completionPacket, parseCompletionReview } from './completion.mjs'

const config = { excludedTools: [], checkTools: ['pwsh'], completionMaxRequestBytes: 64000 }
const manifest = { summary: 'Recovered report', limitations: 'Live changes are outside the static backup objective.',
  results: [{ title: 'Totals', result: 'A=9 B=12', toolCallIds: ['verify'], evidenceIds: [] }] }
const view = { records: [{ kind: 'engagement', value: { objective: 'Recover both catalog and depot totals from the supplied static backup.' } }] }
function fixture(output = 'verified all rows; A=9 B=12', isError = false, callId = 'verify') {
  return { id: 'session', snapshotEvents: () => [
    { seq: 1, type: 'tool/call', data: { name: 'read_data', callId, arguments: '{"path":"report"}' } },
    { seq: 2, type: 'tool/result', data: { message: { toolCallId: callId, isError, content: [{ type: 'text', text: output }] } } },
  ] }
}

describe('completion scope evidence', () => {
  const keyed = { title: 'Totals', result: 'A=9 B=12', requirement: 'totals', evidenceIds: [] as string[] }
  const item = { key: 'totals', required: true, checkId: 'check-totals' }
  const check = { id: item.checkId, status: 'completed', criterion: 'Count the selected rows', evidenceIds: ['saved'], coverage: 'Selected rows only' }
  const saved = { id: 'saved', provider: 'session-tool', incomplete: true, source: { sessionId: 'session', callId: 'verify' } }
  function checklist(items = [item], accepted: object = check, record: object = saved) {
    return { records: [
      { kind: 'engagement', value: { objective: 'Count the selected rows.', requirements: { items } } },
      { kind: 'check', value: accepted }, { kind: 'evidence', value: record },
    ] }
  }
  it('reuses the accepted evidence and coverage without rewriting the submitted declaration', () => {
    const input = { ...manifest, results: [keyed] }
    const selected = checklist([item, { key: 'extra', required: false, checkId: 'check-extra' }])
    const packet = completionPacket(input, fixture(), {}, config, selected)
    expect(packet.status).toBe('ready')
    expect(JSON.parse(packet.context)).toMatchObject({
      manifest: { results: [{ requirement: 'totals', evidenceIds: ['saved'] }] },
      acceptedChecks: [{ key: 'totals', checkId: item.checkId, coverage: check.coverage, criterion: check.criterion }],
      observations: [{ callId: 'verify' }], savedEvidence: [saved],
    })
    expect(input.results[0]?.evidenceIds).toEqual([])
    for (const evidenceIds of [undefined, ['saved']]) {
      const explicit = { ...input, results: [{ ...keyed, evidenceIds }] }
      expect(completionPacket(explicit, fixture(), {}, config, selected).reason).toBe(packet.reason)
    }
    expect(completionPacket(input, fixture(), {}, config, checklist([item], { ...check, coverage: 'Other rows' })).reason)
      .not.toBe(packet.reason)
  })
  it('returns missing, duplicate, undeclared, pending and unsupported items before resolving any calls', () => {
    const session = { snapshotEvents: () => { throw new Error('No need to inspect the call log') } }
    const submit = (results: object[], selected = checklist()) => completionPacket({ ...manifest, results }, session, {}, config, selected)
    for (const results of [[manifest.results[0]!], [keyed, keyed], [{ ...keyed, requirement: 'extra' }]])
      expect(submit(results)).toMatchObject({ status: 'unreviewed', issue: 'invalid-requirement' })
    expect(submit([keyed], checklist([item, { key: 'labels', required: true, checkId: 'other' }])))
      .toMatchObject({ status: 'unreviewed', issue: 'missing-requirements', missing: ['labels'] })
    expect(submit([keyed], checklist([item], { ...check, status: 'planned' })))
      .toMatchObject({ status: 'unreviewed', issue: 'pending-requirement', requirement: 'totals' })
    expect(submit([{ ...keyed, evidenceIds: ['other'] }])).toMatchObject({ status: 'unreviewed', issue: 'unmatched-evidence' })
  })
  it('retains the requirement for complete raw observations and successful execution even with scoped acceptance', () => {
    const result = { ...manifest, results: [keyed] }
    for (const selected of [
      checklist([item], { ...check, coverage: ' ' }),
      checklist([item], check, { ...saved, provider: 'other' }),
      checklist([item], check, { ...saved, failure: 'No rows returned' }),
      checklist([item], check, { ...saved, request: { callIds: ['verify', 'missing'] } }),
      checklist([item], { ...check, evidenceIds: ['verify'] }, { ...saved, id: 'verify', source: { ...saved.source, sessionId: 'other' } }),
    ]) expect(completionPacket(result, fixture(), {}, config, selected).status).toBe('unreviewed')
    expect(completionPacket(result, fixture('failed', true), {}, config, checklist()).status).toBe('unreviewed')
    expect(completionPacket(result, fixture(), {}, { ...config, checkTools: ['read_data'] }, checklist()))
      .toMatchObject({ status: 'unreviewed', unavailable: [{ execution: { status: 'unavailable' } }] })
    expect(completionPacket({ ...manifest, results: [{ ...keyed, evidenceIds: ['saved'] }] }, fixture(), {}, config,
      { records: [...view.records, { kind: 'evidence', value: saved }] }).status).toBe('unreviewed')
  })
  it('offers a source to inspect for a mistyped call ID and requires an exact resubmission', () => {
    const exact = 'call_abc12345aaa'
    const typo = 'call_abc12345aab'
    const source = fixture('A=9', false, exact)
    const withRef = (ref: string) => ({ ...manifest, results: [{ ...manifest.results[0], toolCallIds: [ref] }] })
    const lookup = completionPacket(withRef(typo), source, {}, config, view)
    expect(lookup).toMatchObject({ status: 'unreviewed', missing: [typo], referenceIssues: [
      { inspectCandidate: { callId: exact, ref: 'r2', tool: 'read_data' } },
    ] })
    expect(completionPacket(withRef(exact), source, {}, config, view).status).toBe('ready')
    const other = fixture('B=12', false, 'call_abc12345bbb')
    const both = { ...source, snapshotEvents: () => [...source.snapshotEvents(),
      ...other.snapshotEvents().map(event => ({ ...event, seq: event.seq + 2 }))] }
    expect(completionPacket(withRef(typo), both, {}, config, view).referenceIssues[0]).not.toHaveProperty('inspectCandidate')
    expect(completionPacket(withRef('call_abc'), source, {}, config, view).referenceIssues[0]).not.toHaveProperty('inspectCandidate')
  })
  it('resolves a saved evidence ID through its original completed call rather than trusting the saved summary', () => {
    const selected = { ...manifest, results: [{ ...manifest.results[0], toolCallIds: [], evidenceIds: ['saved-total'] }] }
    const records = [...view.records, { kind: 'evidence', value: { id: 'saved-total', source: { sessionId: 'session', callId: 'verify' }, summary: 'Reported totals.' } }]
    const packet = completionPacket(selected, fixture(), {}, config, { records })
    expect(packet.status).toBe('ready')
    const answer = { decision: 'allow', rationale: 'The original result reports both totals.', evidenceRefs: ['saved-total', 'r2'], nextCheck: '' }
    expect(parseCompletionReview(JSON.stringify(answer), packet)).toMatchObject({ status: 'reviewed', evidenceRefs: ['verify'],
      referenceBindings: [{ inputRef: 'saved-total', ref: 'verify' }, { inputRef: 'r2', ref: 'verify' }] })
    expect(completionPacket(selected, fixture(), {}, config, { records: [...view.records,
      { kind: 'evidence', value: { id: 'saved-total', source: { sessionId: 'other-session', callId: 'verify' } } }] }))
      .toMatchObject({ status: 'unreviewed', missing: ['saved-total'] })
  })

  it('retains local citation diagnostics and next-check advice without accepting a completion claim', () => {
    const packet = completionPacket(manifest, fixture(), {}, config, view)
    expect(parseCompletionReview(JSON.stringify({ decision: 'missing-required-check', rationale: 'The sample is incomplete.',
      evidenceRefs: ['verify', 'planned-call'], nextCheck: 'Count all rows.' }), packet)).toMatchObject({ status: 'unreviewed',
      evidenceRefs: ['verify'], submittedEvidenceRefs: ['verify', 'planned-call'], nextCheck: 'Count all rows.',
      referenceIssues: [{ inputRef: 'planned-call', issue: 'not-in-review-packet' }] })
  })

  it('resolves full older evidence without treating a later continue as the objective', () => {
    const output = 'x'.repeat(6100) + '\nverified A=9 B=12\n' + 'y'.repeat(6100)
    const packet = completionPacket(manifest, fixture(output), { sinceSeq: 100, evidence: [] }, config, view)
    expect(packet.status).toBe('ready')
    expect(JSON.parse(packet.context).observations[0].output).toBe(output)
    expect(JSON.parse(packet.context).objective).toBe(view.records[0].value.objective)
    expect(JSON.parse(packet.context).manifest.limitations).toContain('outside')
  })
  it('does not review a missing objective, missing source, failed tool, or oversized packet', () => {
    expect(completionPacket(manifest, fixture(), {}, config, { records: [] }).status).toBe('unreviewed')
    expect(completionPacket({ ...manifest, results: [{ ...manifest.results[0], toolCallIds: ['missing'] }] }, fixture(), {}, config, view).missing).toEqual(['missing'])
    expect(completionPacket(manifest, fixture('error', true), {}, config, view).status).toBe('unreviewed')
    expect(completionPacket(manifest, fixture('x'.repeat(65000)), {}, config, view).status).toBe('unreviewed')
  })
  it('retains partial saved evidence as an explicit completion gap', () => {
    const selected = { ...manifest, results: [{ ...manifest.results[0], evidenceIds: ['e1'] }] }
    expect(completionPacket(selected, fixture(), {}, config, { records: [...view.records,
      { kind: 'evidence', value: { id: 'e1', incomplete: true } }] }).status).toBe('unreviewed')
  })
  it('identifies the largest serialized sources of an oversized packet without copying their contents', () => {
    const ids = ['first', 'second', 'third', 'fourth']
    const rows = ids.flatMap((id, index) => [
      { seq: index * 2 + 1, type: 'tool/call', data: { name: 'read_data', callId: id, arguments: '{}' } },
      { seq: index * 2 + 2, type: 'tool/result', data: { message: { toolCallId: id, isError: false,
        content: [{ type: 'text', text: '数据"\n'.repeat(20 * (index + 1)) }] } } },
    ])
    const session = { id: 'session', snapshotEvents: () => rows }
    const saved = { id: 'saved-first', source: { sessionId: session.id, callId: 'first' }, summary: '记录'.repeat(500) }
    const records = [...view.records, { kind: 'evidence', value: saved }]
    const selection = { ...manifest, results: [{ ...manifest.results[0], toolCallIds: ids, evidenceIds: [saved.id] }] }
    const ready = completionPacket(selection, session, {}, config, { records })
    const packet = JSON.parse(ready.context)
    const bytes = (value: object) => Buffer.byteLength(JSON.stringify(value))
    const requestBytes = Buffer.byteLength(ready.context)
    const report = completionPacket(selection, session, {}, { ...config, completionMaxRequestBytes: requestBytes - 1 }, { records })
    expect(report).toMatchObject({ status: 'unreviewed', issue: 'packet-over-budget', requestBytes, maxRequestBytes: requestBytes - 1,
      manifestBytes: bytes(packet.manifest), sourceCount: 4 })
    expect(report.largestSources).toEqual([
      { ref: 'r2', callId: 'first', bytes: bytes(packet.observations[0]) + bytes(packet.savedEvidence[0]) },
      { ref: 'r8', callId: 'fourth', bytes: bytes(packet.observations[3]) },
      { ref: 'r6', callId: 'third', bytes: bytes(packet.observations[2]) },
    ])
    expect(report).not.toHaveProperty('context')
    expect(JSON.stringify(report)).not.toContain('数据')
    expect(JSON.stringify(report)).not.toContain(saved.summary)
    expect(completionPacket(selection, session, {}, { ...config, completionMaxRequestBytes: requestBytes }, { records })).toEqual(ready)
  })
  it('uses the same manifest for both completion entry paths', () => {
    const command = { ...manifest, results: [{ ...manifest.results[0], toolCallIds: undefined, citations: [{ kind: 'tool', callId: 'verify' }] }] }
    expect(completionArguments('security_complete', manifest)).toEqual(manifest)
    expect(completionArguments('security_command', { command: JSON.stringify({ action: { kind: 'complete-task', ...command } }) })).toEqual(command)
    expect(completionArguments('security_command', { command: '{' })).toBeUndefined()
    expect(completionArguments('security_checkpoint', {})).toBeUndefined()
  })
  it('changes its review identity when the objective, evidence, or submitted decision changes', () => {
    const packet = completionPacket(manifest, fixture(), {}, config, view)
    expect(completionPacket(manifest, fixture(), {}, config, view).reason).toBe(packet.reason)
    expect(completionPacket({ ...manifest, summary: 'Catalog only' }, fixture(), {}, config, view).reason).not.toBe(packet.reason)
    expect(completionPacket(manifest, fixture('different measurement'), {}, config, view).reason).not.toBe(packet.reason)
    expect(completionPacket(manifest, fixture(), {}, config, { records: [{ kind: 'engagement', value: { objective: 'Catalog only' } }] }).reason).not.toBe(packet.reason)
  })
  it('accepts source-linked reviews but rejects incomplete or invented references', () => {
    const packet = completionPacket(manifest, fixture(), {}, config, view)
    const allowed = { decision: 'allow', rationale: 'All requested static totals verified.', evidenceRefs: ['verify'], nextCheck: '' }
    expect(parseCompletionReview(JSON.stringify(allowed), packet)).toMatchObject({ status: 'reviewed', decision: 'allow', scientificallyVerified: false })
    expect(parseCompletionReview(JSON.stringify({ ...allowed, decision: 'missing-required-check', nextCheck: 'Decode and aggregate the second member.' }), packet).decision).toBe('missing-required-check')
    for (const invalid of ['', '{"decision":', JSON.stringify({ ...allowed, evidenceRefs: ['invented'] }), JSON.stringify({ ...allowed, decision: 'missing-required-check' })])
      expect(parseCompletionReview(invalid, packet).status).toBe('unreviewed')
  })
})
