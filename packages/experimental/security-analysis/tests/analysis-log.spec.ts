/** Captures only committed caller-owned native interactions. @module */
import { expect, it } from 'vitest'
import { SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { analysisCallPage, analysisLog } from '../src/analysis-log.ts'

function call(seq: number, id: string, name = 'pwsh', args: object = {}): SessionEvent<'tool/call'> {
  return { type: 'tool/call', seq: SessionSeq(seq), time: 0,
    data: { turn: 0, step: 0, callId: ToolCallId(id), name, arguments: JSON.stringify(args) } }
}
function result(seq: number, id: string, text: string, isError = false): SessionEvent<'tool/result'> {
  return { type: 'tool/result', seq: SessionSeq(seq), time: 0, surfaceOp: 'append',
    data: { turn: 0, step: 0, message: createToolResultMessage({ callId: ToolCallId(id), content: [{ type: 'text', text }], isError }) } }
}
it('preserves logged failures and spill text without reading paths', () => {
  const events = [call(0, 'run'), result(1, 'run', 'failed; spilled to C:/private/secret', true)]
  expect(analysisLog(events, 0, ['run'])).toEqual(events)
  expect(() => analysisLog(events, 2, ['run'])).toThrow('committed')
  expect(() => analysisLog(events, 0, ['foreign'])).toThrow('committed')
  expect(() => analysisLog([call(0, 'pending')], 0, ['pending'])).toThrow('committed')
  expect(() => analysisLog([call(0, 'write', 'write'), result(1, 'write', 'ok')], 0, ['write'])).toThrow('Only native')
})
it('captures background start and earlier output up to an immutable cutoff', () => {
  const events = [call(0, 'start', 'bash', { run_in_background: true }), result(1, 'start', 'started background job job-1'),
    call(2, 'first', 'job_output', { job_id: 'job-1' }), result(3, 'first', 'first output'),
    call(4, 'second', 'job_output', { job_id: 'job-1' }), result(5, 'second', 'second output'),
    call(6, 'other', 'job_output', { job_id: 'job-2' }), result(7, 'other', 'foreign output')]
  expect(analysisLog(events, 0, ['second'])).toEqual(events.slice(0, 6))
  expect(analysisLog(events, 0, ['first', 'first'])).toEqual(events.slice(0, 4))
  expect(() => analysisLog(events, 0, ['start'])).toThrow('collecting')
  expect(() => analysisLog(events, 0, ['start', 'other'])).toThrow('collecting')
  expect(() => analysisLog(events, 0, ['other'])).toThrow('own recorded shell start')
  const failed = [call(0, 'failed', 'bash', { run_in_background: true }), result(1, 'failed', 'Execution denied', true)]
  expect(analysisLog(failed, 0, ['failed'])).toEqual(failed)
})
it('links timeout promotion to later output only for the exact registered shell job', () => {
  const start = call(0, 'start', 'pwsh')
  const registration: SessionEvent<'job/registered'> = { type: 'job/registered', seq: SessionSeq(1), time: 1,
    data: { jobId: JobId('owned'), owner: SessionId('reader'), kind: 'pwsh', label: 'Read pages', startedAt: 1,
      toolCall: { callId: start.data.callId, rootCallId: start.data.callId } } }
  const receipt = result(2, 'start', 'Page one\n[still running after 100ms; moved to background job owned]')
  const output = [call(3, 'read', 'job_output', { job_id: 'owned' }), result(4, 'read', 'Page two')]
  const events = [start, registration, receipt, ...output]
  expect(analysisCallPage(events, 0, 0, 2048, 'owned').calls).toMatchObject([{ callId: 'read', jobId: 'owned' }])
  expect(analysisLog(events, 0, ['read'])).toEqual([start, receipt, ...output])
  expect(() => analysisLog(events, 0, ['start'])).toThrow('collecting')
  expect(() => analysisLog([start, receipt, ...output], 0, ['read'])).toThrow('own recorded shell start')
  const other = { ...registration, data: { ...registration.data, jobId: JobId('other') } }
  expect(() => analysisLog([start, other, receipt, ...output], 0, ['read'])).toThrow('own recorded shell start')
})

it('exposes capturable call IDs separately from background job identities', () => {
  const events = [call(0, 'inherited'), result(1, 'inherited', 'parent output'),
    call(2, 'start', 'pwsh'), result(3, 'start', 'started background job pwsh-13'),
    call(4, 'opaque-output-id', 'job_output', { job_id: 'pwsh-13' }), result(5, 'opaque-output-id', 'output'),
    call(6, 'pending'), call(7, 'foreign-job', 'job_output', { job_id: 'pwsh-14' }), result(8, 'foreign-job', 'output'),
    call(9, 'failed'), result(10, 'failed', 'denied', true),
    call(11, 'write', 'write'), result(12, 'write', 'ok')]
  expect(analysisCallPage(events, 2, 0, 4096)).toEqual({ calls: [
    { callId: 'opaque-output-id', tool: 'job_output', sequence: 4, isError: false, jobId: 'pwsh-13' },
    { callId: 'failed', tool: 'pwsh', sequence: 9, isError: true },
  ], nextOffset: null })
  expect(analysisCallPage(events, 2, 0, 4096, 'pwsh-13').calls.map(item => item.callId)).toEqual(['opaque-output-id'])
  expect(analysisCallPage(events, 4, 0, 4096, 'pwsh-13').calls).toEqual([])
  expect(analysisCallPage(events, 2, 0, 4096, 'missing').calls).toEqual([])
  const page = analysisCallPage(events, 2, 0, 160)
  expect(page.calls.map(item => item.callId)).toEqual(['opaque-output-id'])
  expect(page.nextOffset).toBe(1)
  expect(analysisCallPage(events, 2, page.nextOffset!, 160).calls.map(item => item.callId)).toEqual(['failed'])
  expect(() => analysisCallPage(events, 2, 0, 20)).toThrow('output budget')
  expect(analysisCallPage(events, 2, 10, 4096)).toEqual({ calls: [], nextOffset: null })
})

it('reports malformed committed job arguments instead of hiding the interaction', () => {
  const malformed = call(2, 'output', 'job_output', {})
  const events = [call(0, 'start'), result(1, 'start', 'started background job job-1'), malformed, result(3, 'output', 'output')]
  expect(() => analysisCallPage(events, 0, 0, 4096)).toThrow()
  malformed.data.arguments = '{'
  expect(() => analysisCallPage(events, 0, 0, 4096)).toThrow(SyntaxError)
  expect(() => analysisLog(events, 0, ['output'])).toThrow(SyntaxError)
  malformed.data.arguments = '{}'
  const later = [...events, call(4, 'later', 'job_output', { job_id: 'job-1' }), result(5, 'later', 'more output')]
  expect(() => analysisLog(later, 0, ['later'])).toThrow()
})

it('omits later background output when an earlier collection of that job has no committed result', () => {
  const events = [call(0, 'start'), result(1, 'start', 'started background job a'),
    call(2, 'missing', 'job_output', { job_id: 'a' }), call(3, 'later', 'job_output', { job_id: 'a' }),
    result(4, 'later', 'rows=4'), call(5, 'ordinary'), result(6, 'ordinary', 'rows=4')]
  expect(analysisCallPage(events, 0, 0, 4096).calls.map(item => item.callId)).toEqual(['ordinary'])
  expect(() => analysisLog(events, 0, ['later'])).toThrow('committed result')
})

it('captures exact Playwright call/result pairs including failures, but rejects unadmitted tools and inherited calls', () => {
  const events = [call(0, 'page', 'mcp__playwright-mcp__browser_navigate', { url: 'https://example.test' }),
    result(1, 'page', 'Page snapshot'), call(2, 'failed', 'mcp__playwright-mcp__browser_click'), result(3, 'failed', 'Stale reference', true)]
  expect(analysisLog(events, 0, ['page', 'failed'])).toEqual(events)
  expect(analysisCallPage(events, 0, 0, 4096).calls).toMatchObject([{ callId: 'page', isError: false }, { callId: 'failed', isError: true }])
  expect(() => analysisLog(events, 2, ['page'])).toThrow('committed')
  expect(() => analysisLog([call(0, 'code', 'mcp__playwright-mcp__browser_run_code'), result(1, 'code', 'ok')], 0, ['code'])).toThrow('Only native')
  const text = [call(0, 'snapshot', 'mcp__playwright-mcp__browser_snapshot'), result(1, 'snapshot', 'started background job untrusted-page')]
  expect(analysisLog(text, 0, ['snapshot'])).toEqual(text)
})


it.each(['read', 'read_image', 'glob', 'grep'])('retains committed %s observations without rereading files', (tool) => {
  const events = [call(0, 'observed', tool), result(1, 'observed', 'Recorded observation')]
  expect(analysisLog(events, 0, ['observed'])).toEqual(events)
  expect(analysisCallPage(events, 0, 0, 4096).calls).toMatchObject([{ callId: 'observed', tool }])
  expect(() => analysisLog(events, 2, ['observed'])).toThrow('committed')
})
