/** Select committed native analysis interactions without trusting output as authority. @module */
import assert from 'node:assert/strict'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { isSecurityBrowserTool } from './browser-tools.ts'
import { adapterToolId } from './tool-adapter-catalog.ts'

const capturableTools = new Set(['bash', 'pwsh', 'job_output', 'read', 'read_image', 'glob', 'grep'])

type Call = Extract<SessionEvent, { type: 'tool/call' }>
type Result = Extract<SessionEvent, { type: 'tool/result' }>
type AnalysisResult = { call: Call; result: Result; jobId: string | undefined }

function jobOutputId(call: Call) {
  return z.object({ job_id: z.string().min(1) }).parse(JSON.parse(call.data.arguments)).job_id
}

function jobLookup(events: readonly SessionEvent[], inherited: number) {
  const registrations = new Map<ToolCallId, SessionEvent<'job/registered'> | undefined>()
  for (const event of events) {
    if (event.seq < inherited || event.type !== 'job/registered' || !event.data.toolCall) continue
    const id = event.data.toolCall.callId
    registrations.set(id, registrations.has(id) ? undefined : event)
  }
  return (call: Call, result: Result | undefined): string | undefined => {
    if ((call.data.name !== 'pwsh' && call.data.name !== 'bash') || !result || result.data.message.isError) return undefined
    const blocks = result.data.message.content
    if (blocks.length !== 1 || blocks[0]?.type !== 'text') return undefined
    const text = blocks[0].text.trim()
    const prefix = 'started background job '
    const id = call.data.callId
    // Older explicit background starts have no registration. A promotion always needs a matching runtime record.
    if (!registrations.has(id)) return text.startsWith(prefix) ? text.slice(prefix.length) : undefined
    const job = registrations.get(id)
    if (!job || job.seq <= call.seq || job.seq >= result.seq || job.data.kind !== call.data.name) return undefined
    const promoted = /(?:^|\n)\[still running after \d+ms; moved to background job ([^\]\r\n]+)\]$/u.exec(text)
    if (text === prefix + job.data.jobId || promoted?.[1] === job.data.jobId) return job.data.jobId
  }
}

function* recordedResults(events: readonly SessionEvent[], inherited: number, checkpointProjectId?: string):
Generator<AnalysisResult & { supported: boolean }> {
  const results = new Map<ToolCallId, Result | undefined>()
  const startedJob = jobLookup(events, inherited)
  const calls = new Set<ToolCallId>()
  for (const event of events) {
    if (event.seq < inherited) continue
    if (checkpointProjectId !== undefined && event.type === 'tool/call') {
      // A reused ID cannot bind a quote or a diagnostic to a single original project.
      if (calls.has(event.data.callId)) results.set(event.data.callId, undefined)
      calls.add(event.data.callId)
    }
    if (event.type !== 'tool/result' || event.surfaceOp !== 'append') continue
    const id = event.data.message.toolCallId
    if (!results.has(id)) results.set(id, event)
    else if (checkpointProjectId !== undefined) results.set(id, undefined)
  }
  let project: string | null = null
  const starts = new Map<string, { project: string | null; seq: number }>()
  const incompleteJobs = new Set<string>()
  let malformed: { seq: number; error: Error } | undefined
  for (const call of events) {
    if (call.seq < inherited) continue
    if (call.type === 'user/message' && call.surfaceOp === 'append' && call.data.source.kind === 'security-task-context') {
      project = call.data.source.projectId
    }
    if (call.type !== 'tool/call') continue
    const name = call.data.name
    const dedicated = checkpointProjectId !== undefined && (name === 'security_static' || adapterToolId(name) !== undefined)
    const result = results.get(call.data.callId)
    if (!dedicated && !capturableTools.has(name) && !isSecurityBrowserTool(name)) {
      if (checkpointProjectId !== undefined && project === checkpointProjectId && result && result.seq > call.seq) {
        yield { call, result, jobId: undefined, supported: false }
      }
      continue
    }
    let jobId: string | undefined
    if (call.data.name === 'job_output') {
      try { jobId = jobOutputId(call) }
      catch (error) {
        if (!(error instanceof SyntaxError || error instanceof z.ZodError) || (checkpointProjectId === undefined && result)) throw error
        // A later background result cannot establish continuity across an unreadable job ID.
        malformed = { seq: call.seq, error }
        continue
      }
    }
    const job = jobId === undefined ? undefined : starts.get(jobId)
    if (!result || result.seq <= call.seq) {
      if (jobId !== undefined && job) incompleteJobs.add(jobId)
      continue
    }
    const start = startedJob(call, result)
    if (start !== undefined) {
      if (!starts.has(start)) starts.set(start, { project, seq: call.seq })
      continue
    }
    if (checkpointProjectId !== undefined && project !== checkpointProjectId) {
      if (jobId !== undefined && job) incompleteJobs.add(jobId)
      continue
    }
    if (jobId !== undefined && (!job || incompleteJobs.has(jobId)
      || (checkpointProjectId !== undefined && job.project !== checkpointProjectId))) continue
    if (job && malformed && malformed.seq > job.seq) {
      if (checkpointProjectId === undefined) throw malformed.error
      continue
    }
    yield { call, result, jobId, supported: true }
  }
}

/** Iterate local results eligible for capture or citation, in call order.
 * @param events - Committed Session events in sequence order.
 * @param inherited - Event count belonging to the parent Session.
 * @param checkpointProjectId - For checkpoint quotes, include dedicated observations and require the original project binding.
 * @returns Original calls and their results, with the job ID for collected background output.
 */
export function* analysisResults(events: readonly SessionEvent[], inherited: number,
  checkpointProjectId?: string): Generator<AnalysisResult> {
  for (const { supported, call, result, jobId } of recordedResults(events, inherited, checkpointProjectId)) {
    if (supported) yield { call, result, jobId }
  }
}

/** Include unsupported same-project tools solely to explain rejected checkpoint excerpts.
 * @param events - Committed Session events in sequence order.
 * @param inherited - Event count belonging to the parent Session.
 * @param projectId - Required original project binding.
 * @returns Local pairs with an explicit citation eligibility flag.
 */
export function checkpointSources(events: readonly SessionEvent[], inherited: number,
  projectId: string): ReturnType<typeof recordedResults> {
  return recordedResults(events, inherited, projectId)
}

/** Metadata for one caller-owned interaction that can be captured by itself. */
interface AnalysisCall {
  callId: ToolCallId
  tool: string
  sequence: number
  isError: boolean
  jobId?: string
}

/** List committed native interactions without disclosing command or output bodies. Malformed job arguments are rejected.
 * @param events - immutable Session observation.
 * @param inherited - fork prefix excluded from caller-owned analysis.
 * @param offset - continuation position within the filtered interactions.
 * @param maxBytes - complete serialized response budget.
 * @param jobId - optional background job identity used only to filter results.
 * @returns capturable call IDs in log order and an explicit continuation.
 */
export function analysisCallPage(events: readonly SessionEvent[], inherited: number, offset: number,
  maxBytes: number, jobId?: string): { calls: AnalysisCall[]; nextOffset: number | null } {
  const calls: AnalysisCall[] = []
  for (const { call: event, result, jobId: job } of analysisResults(events, inherited)) {
    if (jobId !== undefined && job !== jobId) continue
    calls.push({ callId: event.data.callId, tool: event.data.name, sequence: event.seq,
      isError: result.data.message.isError ?? false, ...(job === undefined ? {} : { jobId: job }) })
  }
  const page: { calls: AnalysisCall[]; nextOffset: number | null } = { calls: [], nextOffset: null }
  for (let index = offset; index < calls.length; index++) {
    const call = calls[index]
    assert(call, 'Page index must address an existing analysis call')
    page.calls.push(call)
    page.nextOffset = index + 1 < calls.length ? index + 1 : null
    if (Buffer.byteLength(JSON.stringify(page)) > maxBytes) {
      page.calls.pop()
      if (!page.calls.length) throw new Error('One analysis call exceeds the output budget')
      page.nextOffset = index
      break
    }
  }
  return page
}

/** Select complete local call/result pairs, including recorded background increments.
 * @param events - immutable Session observation.
 * @param inherited - fork prefix excluded from caller-owned analysis.
 * @param callIds - requested native call identities.
 * @returns original events in log order; spill paths are never dereferenced.
 */
export function analysisLog(events: readonly SessionEvent[], inherited: number, callIds: readonly string[]): SessionEvent[] {
  const startedJob = jobLookup(events, inherited)
  const calls = events.filter(event => event.type === 'tool/call').filter(event => event.seq >= inherited)
  const results = events.filter(event => event.type === 'tool/result').filter(event => event.seq >= inherited)
  const selected = new Set<number>()
  const pair = (id: string) => {
    const call = calls.find(event => event.data.callId === id)
    const result = results.find(event => event.data.message.toolCallId === id)
    if (!call || !result || result.seq <= call.seq) throw new Error('Analysis call must have a committed result in this Session; omit callIds to list capturable call IDs. Background job IDs are not call IDs')
    if (!(capturableTools.has(call.data.name) || isSecurityBrowserTool(call.data.name)))
      throw new Error('Only native read, shell, job output and admitted Playwright calls can be captured')
    selected.add(call.seq); selected.add(result.seq)
    return { call, result }
  }
  for (const id of callIds) {
    const { call, result } = pair(id)
    if (call.data.name === 'job_output') {
      const job = jobOutputId(call)
      const start = calls.find((candidate) => {
        if (!['bash', 'pwsh'].includes(candidate.data.name) || candidate.seq >= call.seq) return false
        const output = results.find(item => item.data.message.toolCallId === candidate.data.callId)
        return startedJob(candidate, output) === job
      })
      if (!start) throw new Error('Background output requires its own recorded shell start')
      pair(start.data.callId)
      for (const candidate of calls) {
        if (candidate.data.name !== 'job_output' || candidate.seq > call.seq || candidate.seq < start.seq) continue
        const args = z.object({ job_id: z.string() }).parse(JSON.parse(candidate.data.arguments))
        if (args.job_id === job) pair(candidate.data.callId)
      }
    } else if (['bash', 'pwsh'].includes(call.data.name)) {
      const job = startedJob(call, result)
      if (job !== undefined && !callIds.some((other) => {
        const candidate = calls.find(item => item.data.callId === other)
        if (candidate?.data.name !== 'job_output' || candidate.seq <= result.seq) return false
        const args = z.object({ job_id: z.string() }).parse(JSON.parse(candidate.data.arguments))
        return job === args.job_id
      })) throw new Error('Capture background output after collecting it with job_output')
    }
  }
  return events.filter(event => selected.has(event.seq))
}
