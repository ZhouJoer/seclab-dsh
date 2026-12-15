/** Locate literal text in recorded user turns without replaying tools or exposing their output. @module */

/** Event positions refer to the original input log. A match establishes only that the text appeared. */
export interface TurnObservationAudit {
  turn: number
  userSeq: number
  firstToolResultSeq: Record<string, number | null>
  checkpoints: { callSeq: number; resultSeq: number; matchedLiterals: string[] }[]
  final: { seq: number; matchedLiterals: string[] } | null
  budget: { seq: number; used: number; limit: number } | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonObject(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== 'string') return undefined
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  return isRecord(value) ? value : undefined
}

function blocks(content: unknown): Record<string, unknown>[] {
  return Array.isArray(content) ? content.filter(isRecord) : []
}

function visibleText(content: readonly Record<string, unknown>[]): string[] {
  return content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
}

function matches(literals: readonly string[], text: readonly string[]): string[] {
  return literals.filter(literal => text.some(part => part.includes(literal)))
}

function checkpointArgs(call: Record<string, unknown>): Record<string, unknown> | undefined {
  const input = jsonObject(call.arguments)
  if (call.name === 'security_checkpoint') return input
  if (call.name !== 'security_command') return undefined
  const action = (typeof input?.command === 'string' ? jsonObject(input.command) : input)?.action
  return isRecord(action) && action.kind === 'checkpoint' ? action : undefined
}

/**
 * Audit user-initiated turns in chronological Session event order. Checkpoint matches use its
 * descriptive fields and the observations retained by that save. A prefix ending within a turn has no final reply.
 * @param events - Parsed Session JSONL entries, including the optional header.
 * @param literals - Nonempty, case-sensitive text supplied by the caller.
 * @param throughSeq - Inclusive last original event sequence to read.
 * @returns One audit per observed turn containing a user-authored message.
 */
export function auditSessionObservations(events: readonly unknown[], literals: readonly string[],
  throughSeq?: number): TurnObservationAudit[] {
  if (literals.includes('')) throw new RangeError('An audit literal must contain at least one character')
  const needles = [...new Set(literals)]
  const turns: TurnObservationAudit[] = []
  const pending = new Map<string, {
    callSeq: number
    direction: string
    text: string[]
    observations: Record<string, unknown>[] | undefined
  }>()
  const originalResults = new Map<number, Record<string, unknown>>()
  let checkpoint: { id: string | undefined; direction: string; observations: string[] } | undefined
  let turn: number | undefined
  let current: TurnObservationAudit | undefined
  let lastReply: TurnObservationAudit['final'] = null
  let inherited = false
  for (const event of events) {
    if (!isRecord(event)) continue
    if (event.type === 'session') {
      inherited = event.isSeeded === true
      continue
    }
    const { seq, data } = event
    if (typeof seq !== 'number' || !isRecord(data)) continue
    if (throughSeq !== undefined && seq > throughSeq) break
    if (event.type === 'session/end-seed') inherited = false
    if (inherited || (isRecord(event.surfaceOp) && event.surfaceOp.op === 'replace')) continue
    if (event.type === 'tool/result' && isRecord(data.message) && data.message.role === 'tool') originalResults.set(seq, data.message)
    if (event.type === 'turn/start') {
      turn = typeof data.turn === 'number' ? data.turn : undefined
      current = undefined
      pending.clear()
      lastReply = null
      continue
    }
    if (turn === undefined || (data.turn !== undefined && data.turn !== turn)) continue
    if (event.type === 'turn/end') {
      if (current && isRecord(data.reason) && data.reason.kind === 'completed') current.final = lastReply
      turn = undefined
      continue
    }
    if (event.type === 'user/message' && isRecord(data.source)) {
      if (data.source.kind === 'user' && !current) {
        current = { turn, userSeq: seq, firstToolResultSeq: Object.fromEntries(needles.map(key => [key, null])),
          checkpoints: [], final: null, budget: null }
        turns.push(current)
      }
      if (current && data.source.kind === 'plugin:security-analysis-budget') {
        const usage = /Analysis exploration is ending for this turn\. Counted usage: (\d+) \/ (\d+) tokens/u
          .exec(visibleText(blocks(data.content)).join('\n'))
        if (usage) current.budget = { seq, used: Number(usage[1]), limit: Number(usage[2]) }
      }
      continue
    }
    if (!current) continue
    if (event.type === 'tool/call') {
      lastReply = null
      if ((data.name === 'security_checkpoint' || data.name === 'security_command') && typeof data.callId === 'string') {
        const args = checkpointArgs(data)
        if (args) {
          const text = [args.title, args.reason, args.summary, args.next].filter((part): part is string => typeof part === 'string')
          const observations = Array.isArray(args.observations) ? args.observations.filter(isRecord) : undefined
          pending.set(data.callId, { callSeq: seq, direction: JSON.stringify([args.phase, args.title]), text, observations })
        }
      }
      continue
    }
    if (!isRecord(data.message)) continue
    const message = data.message
    const content = blocks(message.content)
    const text = visibleText(content)
    if (event.type === 'assistant/message' && message.role === 'assistant') {
      lastReply = text.some(part => part.trim()) && !content.some(part => part.type === 'tool-call')
        ? { seq, matchedLiterals: matches(needles, text) } : null
    }
    if (event.type !== 'tool/result' || message.role !== 'tool') continue
    for (const literal of matches(needles, text)) {
      if (current.firstToolResultSeq[literal] === null) current.firstToolResultSeq[literal] = seq
    }
    if (typeof message.toolCallId !== 'string') continue
    const saved = pending.get(message.toolCallId)
    pending.delete(message.toolCallId)
    if (saved && !message.isError) {
      const receipt = text.map(jsonObject).find(part => part?.committed === true)
      if (!receipt) continue
      const changed = blocks(receipt.changed).find(item => item.kind === 'checkpoint')
      const id = typeof changed?.id === 'string' ? changed.id : undefined
      const prior: typeof checkpoint = checkpoint?.direction === saved.direction && (!id || !checkpoint.id || checkpoint.id === id)
        ? checkpoint : undefined
      const resultSeqs: unknown[] = Array.isArray(receipt.observationResultSeqs) ? receipt.observationResultSeqs : []
      const observations: string[] = saved.observations?.flatMap((note, index) => {
        let excerpt = note.quote
        const sourceSeq = resultSeqs[index]
        const source = typeof sourceSeq === 'number' && sourceSeq < saved.callSeq ? originalResults.get(sourceSeq) : undefined
        if (note.wholeLine === true && typeof note.quote === 'string' && source && (note.callId === undefined || note.callId === source.toolCallId)) {
          const fragment = note.quote
          const lines = visibleText(blocks(source.content))
            .flatMap(part => part.split(/\r\n|\n|\r/u)).filter(line => line.includes(fragment))
          if (lines.length === 1) excerpt = lines[0]
        }
        return [excerpt, note.scope, note.unknown].filter((part): part is string => typeof part === 'string')
      }) ?? prior?.observations ?? []
      checkpoint = { id: id ?? prior?.id, direction: saved.direction, observations }
      current.checkpoints.push({ callSeq: saved.callSeq, resultSeq: seq,
        matchedLiterals: matches(needles, [...saved.text, ...observations]) })
    }
  }
  return turns
}
