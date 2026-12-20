/** Resolve report references from committed native observations, without filesystem reads. @module */
import { relative, resolve, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { checkpointQuoteLimit, type Citation } from './workbench/model.ts'
import { analysisLog, checkpointSources } from './analysis-log.ts'

type CheckpointQuote = {
  kind: 'checkpoint-quote'
  projectId: string
  callId?: string | undefined
  quote: string
  wholeLine?: boolean | undefined
  requireSuccess?: boolean
}

/** Host requests for an observed source window, tool interaction or project-scoped checkpoint excerpt. */
export type CitationRequest = Citation | CheckpointQuote

/** A correctable excerpt selection error that can be reported alongside other rejected notes. */
export class CheckpointQuoteError extends Error {}

/** Fixed bytes and quality of one already observed source window or tool interaction. */
export interface ResolvedCitation {
  callId: string
  resultSeq: number
  title: string
  bytes: Buffer
  incomplete: boolean
  checkpointQuote?: string
  workspaceRoot?: string
  citation?: { path: string; startLine: number; endLine: number; text: string; resultSeq: number }
}
const readMeta = z.object({ path: z.string(), lines: z.array(z.object({ number: z.number().int(), text: z.string() })),
  truncatedLines: z.array(z.number().int()).optional() })

function checkpointResult(events: readonly SessionEvent[], inherited: number, reference: CheckpointQuote) {
  let match: SessionEvent<'tool/result'> | undefined
  const unsupported: { tool: string; result: SessionEvent<'tool/result'> }[] = []
  const containsQuote = (result: SessionEvent<'tool/result'>) =>
    result.data.message.content.some(part => part.type === 'text' && part.text.includes(reference.quote))
  for (const { call, result, supported } of checkpointSources(events, inherited, reference.projectId)) {
    if (reference.callId !== undefined && call.data.callId !== reference.callId) continue
    if (!supported) {
      unsupported.push({ tool: call.data.name, result })
      continue
    }
    if (reference.callId !== undefined) return result
    if (!containsQuote(result)) continue
    if (match) throw new CheckpointQuoteError(`Multiple results contain this excerpt, including ${match.data.message.toolCallId} and ${result.data.message.toolCallId}. Supply a callId or a more specific excerpt.`)
    match = result
  }
  if (match) return match
  const other = unsupported.find(item => containsQuote(item.result))
  if (other) {
    throw new CheckpointQuoteError(`The excerpt appears in result #${other.result.seq} from ${JSON.stringify(other.tool)}. This tool is unsupported for checkpoint quotes. Cite an original native result, security_static or a registered analysis adapter, or describe the limitation in the summary.`)
  }
  if (reference.callId !== undefined) {
    throw new CheckpointQuoteError('No citable committed result for this callId with a complete recording and binding to this project. Omit callId to locate the exact excerpt.')
  }
  throw new CheckpointQuoteError('No citable result in this project and Session contains that exact excerpt. Read the exact result with security_evidence and retry with a literal excerpt, or omit observations and retain the evidenceId in the checkpoint summary.')
}

function resolveCheckpointQuote(events: readonly SessionEvent[], inherited: number, reference: CheckpointQuote): ResolvedCitation {
  const result = checkpointResult(events, inherited, reference)
  if (reference.requireSuccess && result.data.message.isError)
    throw new CheckpointQuoteError('A failed tool call cannot support contradicts. Keep the limitation in unknown.')
  const text = result.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : [])
  let quote = reference.quote
  if (reference.wholeLine) {
    if (/[\r\n]/u.test(quote)) throw new CheckpointQuoteError('Select a whole line with a single-line excerpt')
    let matched: string | undefined
    for (const block of text) {
      for (const line of block.split(/\r\n|[\r\n]/u)) {
        if (!line.includes(quote)) continue
        if (matched !== undefined) throw new CheckpointQuoteError('Multiple lines contain this excerpt. Supply a more specific excerpt or omit wholeLine.')
        matched = line
      }
    }
    if (matched === undefined) throw new CheckpointQuoteError('Checkpoint quote must match text in the cited tool result exactly')
    if (matched.length > checkpointQuoteLimit) throw new CheckpointQuoteError(`The selected line exceeds ${checkpointQuoteLimit} characters. Omit wholeLine to save an exact excerpt.`)
    quote = matched
  } else if (!text.some(block => block.includes(quote))) {
    throw new CheckpointQuoteError('Checkpoint quote must match text in the cited tool result exactly')
  }
  return { callId: result.data.message.toolCallId, resultSeq: result.seq, title: 'Quoted tool result',
    checkpointQuote: quote, bytes: Buffer.from(quote), incomplete: true }
}
/** Select a single committed observation; paths are compared without consulting today's files.
 * @param events - persisted events of the authorized Session.
 * @param inherited - inherited prefix excluded from local observations.
 * @param cwd - recorded Session working directory.
 * @param reference - requested source window or native call.
 * @returns fixed original evidence, with explicit uncertainty for older read metadata.
 */
export function resolveCitation(events: readonly SessionEvent[], inherited: number, cwd: string | undefined,
  reference: CitationRequest): ResolvedCitation {
  if (reference.kind === 'checkpoint-quote') return resolveCheckpointQuote(events, inherited, reference)
  if (reference.kind !== 'source') {
    const selected = analysisLog(events, inherited, [reference.callId])
    const result = selected.find(event => event.type === 'tool/result' && event.data.message.toolCallId === reference.callId)
    if (result?.type !== 'tool/result') throw new Error('Tool citation has no committed result')
    return { callId: reference.callId, resultSeq: result.seq, title: 'Native analysis output',
      bytes: Buffer.from(JSON.stringify(selected)), incomplete: true }
  }
  if (reference.endLine < reference.startLine || !cwd) throw new Error('Source citation requires a working directory and an ordered line range')
  const target = resolve(cwd, reference.path)
  const calls = new Map(events.filter(event => event.type === 'tool/call').filter(event => event.seq >= inherited)
    .map(event => [event.data.callId, event]))
  for (const event of [...events].reverse()) {
    if (event.type !== 'tool/result' || event.seq < inherited || event.data.message.isError) continue
    const call = calls.get(event.data.message.toolCallId)
    if (!call || call.data.name !== 'read' || (reference.callId && reference.callId !== call.data.callId)) continue
    const parsed = readMeta.safeParse(event.data.meta)
    if (!parsed.success || resolve(parsed.data.path) !== target) continue
    const lines = parsed.data.lines.filter(line => line.number >= reference.startLine && line.number <= reference.endLine)
    if (lines.length !== reference.endLine - reference.startLine + 1 ||
      lines.some((line, index) => line.number !== reference.startLine + index)) continue
    if (parsed.data.truncatedLines?.some(line => line >= reference.startLine && line <= reference.endLine))
      throw new Error('Source citation contains truncated lines; read an untruncated observation first')
    const path = relative(cwd, target)
    if (path === '..' || path.startsWith('..\\') || path.startsWith('../') || isAbsolute(path))
      throw new Error('Source citation is outside the recorded workspace')
    const citation = { path: path.replaceAll('\\', '/'), startLine: reference.startLine, endLine: reference.endLine,
      text: lines.map(line => line.text).join('\n'), resultSeq: event.seq }
    return { callId: call.data.callId, resultSeq: event.seq, title: `${citation.path}:${citation.startLine}-${citation.endLine}`,
      workspaceRoot: cwd, bytes: Buffer.from(JSON.stringify(citation)), incomplete: parsed.data.truncatedLines === undefined, citation }
  }
  throw new Error(`No committed read covers ${reference.path}:${reference.startLine}-${reference.endLine}. `
    + 'Each source citation must fit within one successful read result; separate pages are not merged. '
    + 'Submit a separate citation for each observed page, or read this exact range in one call before retrying.')
}
