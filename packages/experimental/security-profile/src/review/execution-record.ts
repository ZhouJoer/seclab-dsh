/** Execution facts kept outside the model conversation. @module */
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { z } from 'zod'

/** Only executor-owned fields determine whether a check finished. */
export const executionSchema = z.object({ status: z.enum(['completed', 'unavailable']), issues: z.array(z.string()),
  exitCode: z.number().int().nullable().optional(), signal: z.string().nullable().optional(),
  timedOut: z.boolean().optional(), aborted: z.boolean().optional(), stdoutTruncated: z.boolean().optional(),
  stderrTruncated: z.boolean().optional() })
const receipt = z.object({ kind: z.literal('premise-execution'), version: z.literal(1),
  callId: z.string(), toolName: z.string(), contentSha256: z.string(), execution: executionSchema })
/** Earlier model-visible receipts may include navigation hints. */
export const receiptSchema = receipt.extend({
  locator: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), locatorTruncated: z.boolean().optional(),
}).strict()
const executionRecord = receipt.extend({ callSeq: z.number().int().nonnegative() }).strict()
type ExecutionRecord = z.infer<typeof executionRecord>
const recordType = 'plugin:security-profile/execution'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Execution facts pending a matching committed tool result. */
    'plugin:security-profile/execution': ExecutionRecord
  }
}

/** Record the execution before final result delivery. Readers must still check the call and content digest.
 * @param session Session containing the original tool call.
 * @param data Call identity, execution facts and digest of the accepted content.
 */
export function recordExecution(session: Session, data: Omit<ExecutionRecord, 'version' | 'kind'>): void {
  appendPluginRecord(session, recordType, { ...data, kind: 'premise-execution', version: 1 })
}

/** Read execution records or earlier deferred notices without trusting arbitrary plugin data.
 * @param event Committed Session event.
 * @returns Parsed facts, or undefined for unrelated or unusable records.
 */
export function readReceipt(event: SessionEvent): ExecutionRecord | z.infer<typeof receiptSchema> | undefined {
  const record = pluginRecordOf(event)
  if (record?.type === recordType) return executionRecord.safeParse(record.data).data
  if (event.type !== 'user/message' || event.data.source.kind !== 'helper-checkpoint'
    || event.data.source.summary !== 'Premise execution receipt') return undefined
  const text = event.data.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
  let payload: unknown
  try { payload = JSON.parse(text) }
  catch (_error) { return undefined /* A malformed notice contributes no execution facts. */ }
  return receiptSchema.safeParse(payload).data
}
