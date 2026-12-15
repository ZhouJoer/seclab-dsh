import { describe, expect, it } from 'vitest'
import { auditSessionObservations } from './session-observation-audit.ts'

const text = (value: string) => ({ type: 'text', text: value })
const user = (kind: string, value: string) => ({ source: { kind }, content: [text(value)] })
const event = (seq: number, type: string, data: object) => ({ seq, type, data })
const call = (seq: number, callId: string, args: object) => event(seq, 'tool/call', {
  name: 'security_checkpoint', callId, arguments: JSON.stringify({ phase: 'assessment', title: 'Archive', ...args }),
})
const result = (seq: number, toolCallId: string, value: string, isError = false) => event(seq, 'tool/result', {
  message: { role: 'tool', toolCallId, isError, content: [text(value)] },
})
const assistant = (seq: number, ...content: object[]) => event(seq, 'assistant/message', {
  message: { role: 'assistant', content },
})
const receipt = JSON.stringify({ committed: true, changed: [{ kind: 'checkpoint', id: 'directory' }] })
const start = [event(1, 'turn/start', { turn: 1 }), event(2, 'user/message', user('user', 'Read the nested archive.'))]
const end = (seq: number, turn: number) => event(seq, 'turn/end', { turn, reason: { kind: 'completed' } })

describe('session observation audit', () => {
  it('locates public observations in the original results and a delivered answer', () => {
    const notes = [event(0, 'session/end-seed', {}), ...start,
      result(3, 'read', 'Manifest entry: appendix.'),
      event(4, 'compaction/prune', { shadowedSeqs: [3] }),
      { ...result(5, 'read', 'replacement-only'), surfaceOp: { op: 'replace', startSeq: 3, endSeq: 3 } },
      event(6, 'compaction/summary', { summary: [text('summary-only')] }),
      event(7, 'user/message', user('user', 'Analysis exploration is ending for this turn. Counted usage: 4 / 5 tokens')),
      event(8, 'user/message', user('plugin:security-analysis-budget',
        'Analysis exploration is ending for this turn. Counted usage: 55 / 50 tokens (excluding cache reads).')),
      assistant(9, { type: 'reasoning', text: 'private-only' }, text('The manifest names an appendix.')),
      end(10, 1)]
    const literals = ['appendix', 'replacement-only', 'summary-only', 'private-only']
    const [report] = auditSessionObservations(notes, literals)
    expect(report).toEqual({ turn: 1, userSeq: 2, checkpoints: [],
      firstToolResultSeq: { appendix: 3, 'replacement-only': null, 'summary-only': null, 'private-only': null },
      budget: { seq: 8, used: 55, limit: 50 }, final: { seq: 9, matchedLiterals: ['appendix'] } })
    expect(auditSessionObservations(notes, literals, 7)[0]).toMatchObject({ budget: null, final: null })
    expect(auditSessionObservations(notes, literals, 9)[0]?.final).toBeNull()
  })

  it('attributes retained observation text only to matching successful saves', () => {
    const notes = [...start, call(3, 'first', { evidenceIds: ['id-only'], observations: [
      { callId: 'id-only', quote: 'appendix', scope: 'directory only', unknown: 'unread pages' },
    ] }), result(4, 'first', receipt),
    call(5, 'denied', { summary: 'not saved', observations: [] }), result(6, 'denied', receipt, true),
    call(7, 'rejected', { observations: [] }), result(8, 'rejected', '{"committed":false}'),
    call(9, 'second', { next: 'read chapter' }), result(10, 'foreign', receipt), result(11, 'second', receipt),
    call(12, 'third', { observations: [] }), result(13, 'third', receipt),
    call(14, 'pending', { summary: 'not saved' }), end(15, 1)]
    const literals = ['appendix', 'directory only', 'unread pages', 'id-only', 'not saved', 'read chapter']
    expect(auditSessionObservations(notes, literals)[0]?.checkpoints).toEqual([
      { callSeq: 3, resultSeq: 4, matchedLiterals: literals.slice(0, 3) },
      { callSeq: 9, resultSeq: 11, matchedLiterals: [...literals.slice(0, 3), 'read chapter'] },
      { callSeq: 12, resultSeq: 13, matchedLiterals: [] },
    ])
  })

  it.each([true, false])('reads a checkpoint from a command with legacy encoding %s', (legacy) => {
    const action = { kind: 'checkpoint', phase: 'recon', title: 'Archive', summary: 'Preface present' }
    const entries = [...start, event(3, 'tool/call', { callId: 'note', name: 'security_command',
      arguments: JSON.stringify(legacy ? { command: JSON.stringify({ action }) } : { action }) }), result(4, 'note', receipt)]
    expect(auditSessionObservations(entries, ['Preface'])[0]?.checkpoints)
      .toEqual([{ callSeq: 3, resultSeq: 4, matchedLiterals: ['Preface'] }])
  })

  it('finds the rest of a selected line only in the result identified by its receipt', () => {
    const notes = [...start, result(3, 'source', 'page 1\r\nappendix lists four pages\r\npage 6'),
      result(4, 'other', 'appendix lists five pages'), call(5, 'save', { observations: [{ quote: 'appendix', wholeLine: true }] }),
      result(6, 'save', JSON.stringify({ committed: true, changed: [{ kind: 'checkpoint', id: 'archive' }], observationResultSeqs: [3] }))]
    expect(auditSessionObservations(notes, ['four pages', 'five pages', 'page 6'])[0]?.checkpoints[0]?.matchedLiterals).toEqual(['four pages'])
  })

  it('excludes seeded history, internal turns and messages that still request a tool', () => {
    const entries = [{ type: 'session', isSeeded: true }, ...start, end(3, 1), event(4, 'session/end-seed', {}),
      event(5, 'turn/start', { turn: 2 }), event(6, 'user/message', user('compact-checkpoint', 'internal')),
      assistant(7, text('internal')), end(8, 2), event(9, 'turn/start', { turn: 3 }),
      event(10, 'user/message', user('user', 'Inspect pages')), assistant(11, text('Checking the index.')),
      assistant(12, text('Inspecting'), { type: 'tool-call', name: 'read' }), end(13, 3),
      event(14, 'turn/start', { turn: 4 }), event(15, 'user/message', user('user', 'Show the index')),
      assistant(16, text('Index found')), end(17, 4)]
    const audit = auditSessionObservations(entries, ['Index'])
    expect(audit.map(turn => [turn.turn, turn.final])).toEqual([[3, null], [4, { seq: 16, matchedLiterals: ['Index'] }]])
  })
})
