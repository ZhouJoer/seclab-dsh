/** Citations resolve only exact, already committed read windows. @module */
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { EngagementId } from '../src/workbench/model.ts'
import { CheckpointQuoteError, resolveCitation } from '../src/citations.ts'
import { analysisCallPage, analysisResults } from '../src/analysis-log.ts'
import { toolAdapters } from '../src/tool-adapter-catalog.ts'
const cwd = resolve('nonexistent-workspace')
function read(id: string, seq: number, text: string, truncatedLines: number[] | null = []):
[SessionEvent<'tool/call'>, SessionEvent<'tool/result'>] {
  return [{ type: 'tool/call', seq: SessionSeq(seq), time: 0,
    data: { turn: 1, step: 1, callId: ToolCallId(id), name: 'read', arguments: '{}' } },
  { type: 'tool/result', seq: SessionSeq(seq + 1), time: 0, surfaceOp: 'append', data: { turn: 1, step: 1,
    message: createToolResultMessage({ callId: ToolCallId(id), content: [{ type: 'text', text }], isError: false }),
    meta: { path: resolve(cwd, 'src/login.ts'), lines: [{ number: 3, text }], ...(truncatedLines === null ? {} : { truncatedLines }) } } }]
}
const reference = { kind: 'source' as const, path: 'src/login.ts', startLine: 3, endLine: 3 }
function project(seq: number, id: string): SessionEvent<'user/message'> {
  return { type: 'user/message', seq: SessionSeq(seq), time: 0,
    surfaceOp: 'append', data: createUserMessage({ source: { kind: 'security-task-context', form: 'snapshot',
      sections: [], projectId: brandString<EngagementId>(id), context: null }, content: [{ type: 'text', text: 'Task' }] }) }
}
it('binds a checkpoint excerpt to the public output of one local call in the recorded project', () => {
  const events = [project(0, 'one'), ...read('read-table', 1, 'rows=16'), project(3, 'two'), ...read('read-list', 4, 'entries=5')]
  const note = { kind: 'checkpoint-quote' as const, callId: 'read-table', projectId: 'one', quote: 'rows=16' }
  expect(resolveCitation(events, 0, cwd, note)).toMatchObject({ callId: 'read-table', resultSeq: 2, incomplete: true })
  for (const quote of ['entries=5', 'src/login.ts', '{}', ' rows=16']) {
    expect(() => resolveCitation(events, 0, cwd, { ...note, quote })).toThrow('match text in the cited tool result')
  }
  expect(() => resolveCitation(events, 0, cwd, { ...note, projectId: 'two' })).toThrow('binding')
  expect(() => resolveCitation(events, 1, cwd, note)).toThrow('binding')
  expect(() => resolveCitation(events, 3, cwd, note)).toThrow('committed result')
})

it('keeps a failed read as a limitation but rejects it as a counterexample', () => {
  const [call, result] = read('missing', 1, 'Cannot read')
  const failure = { ...result, data: { ...result.data, message: { ...result.data.message, isError: true } } }
  const reference = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'Cannot read' }
  const events = [project(0, 'one'), call, failure]
  expect(resolveCitation(events, 0, cwd, reference).checkpointQuote).toBe(reference.quote)
  expect(() => resolveCitation(events, 0, cwd, { ...reference, requireSuccess: true })).toThrow(CheckpointQuoteError)
})

it('selects an original result in the bound project with a unique literal and preserves the entire requested line', () => {
  const events = [project(0, 'other'), ...read('foreign', 1, 'entries=5'),
    project(3, 'one'), ...read('list', 4, 'header\r\n  entries=5, nested=2  \r\nend')]
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'entries=' }
  expect(resolveCitation(events, 0, cwd, note)).toMatchObject({ callId: 'list', resultSeq: 5, checkpointQuote: 'entries=' })
  expect(resolveCitation(events, 0, cwd, { ...note, wholeLine: true })).toMatchObject({ callId: 'list', resultSeq: 5,
    checkpointQuote: '  entries=5, nested=2  ' })
  expect(() => resolveCitation(events, 4, cwd, note)).toThrow('No citable result')
  for (const quote of ['Task', 'src/login.ts', '{}', 'Entries=', 'entries=7']) {
    expect(() => resolveCitation(events, 0, cwd, { ...note, quote })).toThrow('No citable result')
  }
  expect(() => resolveCitation([...events, ...read('again', 6, 'entries=5')], 0, cwd, note)).toThrow('list and again')
  expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'foreign' })).toThrow('binding')
  expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'absent' })).toThrow('committed result')
})

it('requires one bounded original line for whole-line selection and supports exact excerpts of long lines', () => {
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'rows', wholeLine: true }
  const match = (text: string, wholeLine = true, quote = note.quote) =>
    resolveCitation([project(0, 'one'), ...read('list', 1, text)], 0, cwd, { ...note, quote, wholeLine })
  expect(() => match('rows\nrows')).toThrow('Multiple lines')
  expect(() => match('rows\ncount', true, 'rows\ncount')).toThrow('single-line')
  expect(match('x'.repeat(236) + 'rows').checkpointQuote).toHaveLength(240)
  expect(() => match('x'.repeat(237) + 'rows')).toThrow('exceeds 240')
  expect(match('x'.repeat(237) + 'rows', false).checkpointQuote).toBe('rows')
})

it('keeps literal matching within one original public text block of an admitted call', () => {
  const [call, result] = read('source', 1, 'rows=')
  result.data.message = createToolResultMessage({ callId: call.data.callId,
    content: [...result.data.message.content, { type: 'text', text: 'five' }], isError: false })
  const [write, receipt] = read('write', 3, 'five')
  write.data.name = 'write'
  const replacement: SessionEvent<'tool/result'> = { ...result, seq: SessionSeq(5),
    surfaceOp: { op: 'replace', startSeq: result.seq, endSeq: result.seq },
    data: { ...result.data, message: createToolResultMessage({ callId: call.data.callId, content: [{ type: 'text', text: 'rows=five' }], isError: false }) } }
  const events = [project(0, 'one'), call, result, write, receipt, replacement]
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'rows=five' }
  expect(() => resolveCitation(events, 0, cwd, note)).toThrow('No citable result')
  expect(resolveCitation(events, 0, cwd, { ...note, quote: 'five' })).toMatchObject({ callId: 'source', resultSeq: 2 })
  const other = project(0, 'other')
  const replaced = { ...project(1, 'one'), surfaceOp: { op: 'replace' as const, startSeq: other.seq, endSeq: other.seq } }
  const replay = [other, replaced, ...read('source', 2, 'rows=five')]
  expect(() => resolveCitation(replay, 0, cwd, note)).toThrow('No citable result')
  expect(() => resolveCitation(replay, 0, cwd, { ...note, callId: 'source' })).toThrow('binding')
})

it('requires the background start and earlier output calls to belong to the quoted project', () => {
  const [start, started] = read('start', 1, 'started background job work-1')
  start.data.name = 'pwsh'
  const [earlier, page] = read('earlier', 4, 'first page')
  const [last, result] = read('last', 7, 'second page')
  for (const call of [earlier, last]) {
    call.data.name = 'job_output'
    call.data.arguments = JSON.stringify({ job_id: 'work-1' })
  }
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'second page' }
  const prior = (owner: string, collector: string) => [project(0, owner), start, started, project(3, collector), earlier, page,
    project(6, 'one'), last, result]
  for (const events of [prior('other', 'one'), prior('one', 'other')]) {
    expect(() => resolveCitation(events, 0, cwd, note)).toThrow('No citable result')
    expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'last' })).toThrow('binding')
  }
  expect(resolveCitation(prior('one', 'one'), 0, cwd, note)).toMatchObject({ callId: 'last', resultSeq: 8 })
  const malformed = { ...earlier, data: { ...earlier.data, arguments: '{' } }
  const interrupted = [project(0, 'one'), start, started, project(3, 'other'), malformed, page, project(6, 'one'),
    last, result, ...read('listing', 9, 'second page')]
  expect(resolveCitation(interrupted, 0, cwd, note)).toMatchObject({ callId: 'listing', resultSeq: 10 })
})

it.each(['security_static', ...toolAdapters.map(adapter => adapter.toolName)])('quotes only visible %s text without admitting native evidence capture', (name) => {
  const [call, result] = read('observed', 1, '{"incomplete":true,"nextItemOffset":1,"items":["index page"]}')
  call.data.name = name
  const events = [project(0, 'one'), call, result]
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'index page' }
  expect(resolveCitation(events, 0, cwd, note)).toMatchObject({ callId: 'observed', resultSeq: 2, incomplete: true })
  expect(resolveCitation(events, 0, cwd, { ...note, callId: 'observed' }).checkpointQuote).toBe(note.quote)
  expect(() => resolveCitation(events, 0, cwd, { ...note, quote: 'next page' })).toThrow('No citable result')
  expect(() => resolveCitation(events, 0, cwd, { ...note, projectId: 'other' })).toThrow('No citable result')
  expect(analysisCallPage(events, 0, 0, 4096).calls).toEqual([])
  expect(() => resolveCitation(events, 0, cwd, { kind: 'tool', callId: 'observed' })).toThrow('Only native')
})

it.each(['security_checkpoint', 'security_execute', 'security_evidence', 'security_unregistered'])('identifies an unsupported visible %s result without granting citation eligibility', (name) => {
  const [call, result] = read('other', 1, 'index page')
  call.data.name = name
  const events: SessionEvent[] = [project(0, 'one'), call, result]
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'index page' }
  const message = `result #2 from "${name}". This tool is unsupported`
  expect(() => resolveCitation(events, 0, cwd, note)).toThrow(message)
  expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'other' })).toThrow(message)
  expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'absent' })).toThrow('No citable committed result')
  expect([...analysisResults(events, 0, 'one')]).toEqual([])
  expect(analysisCallPage(events, 0, 0, 4096).calls).toEqual([])
  expect(() => resolveCitation(events, 0, cwd, { kind: 'tool', callId: 'other' })).toThrow('Only native')
  events.push(...read('original', 3, 'index page'))
  expect(resolveCitation(events, 0, cwd, note).callId).toBe('original')
  expect(() => resolveCitation(events, 0, cwd, { ...note, callId: 'other' })).toThrow(message)
  events.push(...read('another', 5, 'index page'))
  expect(() => resolveCitation(events, 0, cwd, note)).toThrow('original and another')
})

it('gives the same rejection as an absent result for hidden, inherited, replaced or foreign text', () => {
  const note = { kind: 'checkpoint-quote' as const, projectId: 'one', quote: 'private marker' }
  const [call, result] = read('other', 1, note.quote)
  call.data.name = 'security_evidence'
  call.data.arguments = JSON.stringify({ query: note.quote })
  const hidden: SessionEvent<'tool/result'> = { ...result, data: { ...result.data, message: createToolResultMessage({
    callId: call.data.callId, content: [{ type: 'text', text: 'public' }, { type: 'reasoning', text: note.quote }], isError: false }) } }
  const replacement: SessionEvent<'tool/result'> = { ...result, seq: SessionSeq(3),
    surfaceOp: { op: 'replace', startSeq: hidden.seq, endSeq: hidden.seq } }
  const own = project(0, 'one')
  const prior = project(0, 'other')
  const [reused, foreign] = read('other', 3, note.quote)
  for (const request of [note, { ...note, callId: 'other' }]) {
    const rejection = (events: SessionEvent[], inherited = 0) => {
      try { resolveCitation(events, inherited, cwd, request) }
      catch (error) {
        if (error instanceof CheckpointQuoteError) return error.message
        throw error
      }
      throw new Error('Expected an unavailable checkpoint source')
    }
    const absent = rejection([])
    expect(rejection([own, call, hidden, replacement])).toBe(absent)
    expect(rejection([own, call, result], 3)).toBe(absent)
    expect(rejection([prior, call, result, project(3, 'one')])).toBe(absent)
    expect(rejection([own, call, project(2, 'other'), reused, foreign])).toBe(absent)
  }
})
it('selects the most recent single observation without opening the file', () => {
  const events = [...read('first', 0, 'old'), ...read('second', 2, 'new')]
  expect(resolveCitation(events, 0, cwd, reference)).toMatchObject({ callId: 'second', incomplete: false, citation: { text: 'new' } })
  expect(resolveCitation(events, 0, cwd, { ...reference, callId: 'first' }).citation?.text).toBe('old')
})
it('rejects missing ranges, inherited observations, pending calls and truncated lines', () => {
  const events = read('first', 0, 'line')
  expect(() => resolveCitation(events, 0, cwd, { ...reference, endLine: 4 })).toThrow('No committed read')
  expect(() => resolveCitation(events, 2, cwd, reference)).toThrow('No committed read')
  expect(() => resolveCitation(events.slice(0, 1), 0, cwd, reference)).toThrow('No committed read')
  expect(() => resolveCitation(read('first', 0, 'short', [3]), 0, cwd, reference)).toThrow('truncated')
})
it('retains uncertainty for legacy read metadata', () => {
  const events = read('first', 0, 'old', null)
  expect(resolveCitation(events, 0, cwd, reference).incomplete).toBe(true)
})

it('explains how to cite separate read windows without combining possibly different file versions', () => {
  const first = read('first', 0, 'before')
  const second = read('second', 2, 'after').map(event => event.type === 'tool/result'
    ? { ...event, data: { ...event.data, meta: { path: resolve(cwd, 'src/login.ts'), lines: [{ number: 4, text: 'after' }], truncatedLines: [] } } }
    : event)
  expect(() => resolveCitation([...first, ...second], 0, cwd, { ...reference, endLine: 4 }))
    .toThrow('src/login.ts:3-4. Each source citation must fit within one successful read result')
  expect(resolveCitation([...first, ...second], 0, cwd, reference).citation?.text).toBe('before')
  expect(resolveCitation([...first, ...second], 0, cwd, { ...reference, startLine: 4, endLine: 4 }).citation?.text).toBe('after')
})
