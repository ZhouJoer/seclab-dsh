/** User-selected deliverables from the original request or a referenced document. @module */
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SecurityCommand } from './workbench/commands.ts'
import type { Engagement } from './workbench/model.ts'

/** A bounded selection of original labels and text. Untrusted material cannot authorize operations. */
export const objectiveSourceSchema = z.object({
  callId: z.string().optional(),
  items: z.array(z.object({ key: z.string(), text: z.string() }).strict()).max(30),
}).strict()
type ObjectiveSource = z.infer<typeof objectiveSourceSchema>

function ordinal(text: string): string {
  if (/^\d+$/u.test(text)) return String(Number(text))
  const digits = '零一二三四五六七八九'
  const [tens, units] = text.split('十')
  return String(units === undefined ? digits.indexOf(text) : (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0))
}

function selections(request: string): Set<string> {
  const numbers = new Set<string>()
  const chinese = /第\s*([0-9零一二三四五六七八九十]+)\s*(?:个|道)?(?:题|节|章|项|部分|组|关)/gu
  const english = /(?:\b(?:part|section|question|exercise|task|chapter|item)\s*#?\s*|\bQ)(\d+)\b/giu
  for (const pattern of [chinese, english]) {
    for (const match of request.matchAll(pattern)) if (match[1]) numbers.add(ordinal(match[1]))
  }
  return numbers
}

function itemRows(lines: readonly string[], request?: string) {
  const selected = request === undefined ? new Set<string>() : selections(request)
  const explicit = new Set(request?.match(/(?<![\w.])\d+(?:\.\d+)+(?![\w.])/gu))
  const rows: ObjectiveSource['items'] = []
  const groups = new Set<string>()
  let section = ''
  let fenced = false
  for (const raw of lines) {
    if (/^\s*(?:~{3}|`{3})/u.test(raw)) fenced = !fenced
    if (fenced) continue
    if (/^#{1,6}\s/u.test(raw)) {
      const label = raw.match(/^#{1,6}\s+(\d+)\b/u)?.[1]
      section = label ? ordinal(label) : [...selections(raw)][0] ?? ''
    }
    const line = raw.trim().replace(/^(?:[-*+]\s+)?(?:\*\*|__)?/u, '')
    const key = /^(\d+(?:\.\d+)*)(?=[.)、:：]|\*\*|[（(]|\s)/u.exec(line)?.[1]
    if (!key || /^\d+\s/u.test(line) || /(?:\boptional\b|可选|选做)/iu.test(line)) continue
    const nested = key.includes('.')
    const group = nested ? ordinal(key.slice(0, key.indexOf('.'))) : section
    if (request !== undefined) {
      if (!nested && !selected.has(section)) continue
      if (!selected.size && !explicit.size && !/(?:all items|all tasks|全部|所有)/iu.test(request)) continue
      if (selected.size && !selected.has(group)) continue
      if (explicit.size && !explicit.has(key)) continue
    }
    if (group) groups.add(group)
    rows.push({ key, text: raw.trim().slice(0, 600) })
    if (rows.length > 30) return []
  }
  if (rows.length < 2 || new Set(rows.map(row => row.key)).size !== rows.length) return []
  if (request !== undefined && !selected.size && !explicit.size && groups.size > 1) return []
  return rows
}

/** Match explicit numbered requirements. Ambiguous sections stay available for manual planning.
 * @param objective - operator request.
 * @param document - visible lines from the requested read.
 * @returns source rows for one unambiguous selection.
 */
export function objectiveSource(objective: string, document?: { callId: string; lines: string[] }): ObjectiveSource | undefined {
  const items = document ? itemRows(document.lines, objective) : itemRows(objective.split(/\r?\n/u))
  return items.length ? { ...(document && { callId: document.callId }), items } : undefined
}

/** Prevent a single-objective save or a partial checklist from silently dropping requested items.
 * @param project - selected project.
 * @param action - validated command.
 * @param source - request items resolved from logged material.
 */
export function requireScope(project: Engagement, action: SecurityCommand['action'], source?: ObjectiveSource): void {
  if (project.requirements || project.completion || !source) return
  if (action.kind === 'requirements') {
    const required = new Set(action.items.filter(item => item.required).map(item => item.key))
    const missing = source.items.filter(row => !required.has(row.key))
    if (missing.length) throw new HarnessError('Include all required source keys: ' + missing.map(row => row.key).join(', '),
      'INVALID_REQUIREMENTS')
  }
  if (action.kind === 'complete-task' || action.kind === 'checkpoint' && action.singleObjective)
    throw new HarnessError('Register the requested items with security_command requirements before acceptance: '
      + source.items.map(row => row.key).join(', '), 'REQUIREMENTS_NEEDED')
}
