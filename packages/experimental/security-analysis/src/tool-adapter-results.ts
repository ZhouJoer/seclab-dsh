/** Retained adapter observations and byte-bounded evidence pages. @module */
import { z } from 'zod'
import { windowsStatusDiagnostic } from '@deepseek-ai/dsh-subprocess'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ProcessResult } from './workbench/process.ts'
import { ghidraReceipt } from './ghidra-evidence.ts'
import { fitAdapterItems } from './adapter-item-budget.ts'

/** Versioned artifact payload, independent of Session and activity record formats. */
export const adapterResultSchema = z.object({ format: z.literal('security-tool-result-v1'),
  tool: z.string(), operation: z.string(), environmentId: z.string(), toolVersion: z.string(), inputSha256: z.string(),
  items: z.array(z.json()), incomplete: z.boolean(), diagnostics: z.string(), raw: z.json(),
}).strict()
/** Parsed retained adapter output. */
export type AdapterResult = z.infer<typeof adapterResultSchema>

const wasmCoverage = z.object({ importedFunctions: z.number().int().nonnegative(), definedFunctions: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(), offset: z.number().int().nonnegative() })

function wasmReceipt(result: AdapterResult) {
  if (result.tool !== 'wasm') return {}
  const coverage = wasmCoverage.parse(result.raw)
  const next = coverage.offset + result.items.length
  return { coverage, nextQueryOffset: result.items.length && next < coverage.total ? next : null }
}

function readResult(bytes: Uint8Array): AdapterResult {
  return adapterResultSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')))
}

function textLines(text: string): string[] {
  const lines = text.split(/\r\n?|\n/u)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function largestTextField(item: JsonValue, itemOffset: number) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return
  let itemField = ''
  let text = ''
  for (const [key, value] of Object.entries(item)) {
    if (key && typeof value === 'string' && value.length > text.length && /[\r\n]/u.test(value)) {
      itemField = key
      text = value
    }
  }
  if (itemField) return { itemOffset, itemField, totalLines: textLines(text).length }
}

/** Read a text field in place, keeping original line numbers even for literal matches.
 * @param bytes - stored adapter artifact.
 * @param selection - scoped evidence, zero-based item and one-based line selection.
 * @param maxBytes - UTF-8 limit for the complete reply.
 * @returns original lines and the next matching line, independent of collection completeness.
 */
export function adapterTextPage(bytes: Uint8Array, selection: {
  evidenceId: string
  incomplete: boolean
  itemOffset: number
  itemField: string
  itemMatch?: string
  startLine: number
  lineCount: number
}, maxBytes: number): JsonValue {
  const { evidenceId, itemOffset, itemField, itemMatch, startLine, lineCount } = selection
  z.number().int().nonnegative().parse(itemOffset)
  z.number().int().positive().parse(startLine)
  z.number().int().positive().parse(lineCount)
  const result = readResult(bytes)
  const item = result.items[itemOffset]
  if (!item || typeof item !== 'object' || Array.isArray(item) || !Object.hasOwn(item, itemField)
    || typeof item[itemField] !== 'string') throw new Error('Select a retained itemOffset and a top-level text itemField')
  const lines = textLines(item[itemField])
  if (startLine > lines.length + 1) throw new Error('startLine exceeds the retained text field')
  const matches: { line: number; text: string }[] = []
  for (let i = startLine - 1; matches.length <= lineCount; i++) {
    const text = lines[i]
    if (text === undefined) break
    if (!itemMatch || text.includes(itemMatch)) matches.push({ line: i + 1, text })
  }
  const cursor = (count: number) => matches[count]?.line ?? null
  const page = { evidenceId, itemOffset, itemField, startLine, ...(itemMatch ? { itemMatch } : {}),
    incomplete: selection.incomplete || result.incomplete, totalLines: lines.length, lines: [] as JsonValue[], nextLine: cursor(0) }
  const available = maxBytes - Buffer.byteLength(JSON.stringify(page))
  if (available < 0) throw new Error('Text page metadata exceeds the response budget')
  page.lines = fitAdapterItems(matches.slice(0, lineCount), available, cursor)
  if (matches.length && !page.lines.length) throw new Error('One text line exceeds the response budget. Use raw byte offset and length or exportItems.')
  page.nextLine = cursor(page.lines.length)
  return page
}

/** Fit the complete artifact, including raw diagnostics, within its collection budget.
 * @param result - normalized observations and original process output.
 * @param maxBytes - complete artifact byte limit.
 * @returns retained JSON bytes and their completeness.
 */
export function retainAdapterResult(result: AdapterResult, maxBytes: number): { bytes: Buffer; incomplete: boolean } {
  const retained = { ...result }
  let bytes = Buffer.from(JSON.stringify(retained))
  if (bytes.length > maxBytes && retained.operation === 'r2ghidra.decompile' && retained.items.length === 1) {
    const item = retained.items[0]
    if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.code === 'string') {
      retained.items = [{ code: item.code }]
      bytes = Buffer.from(JSON.stringify(retained))
      if (bytes.length > maxBytes) {
        retained.raw = { truncated: true }
        retained.incomplete = true
        bytes = Buffer.from(JSON.stringify(retained))
      }
    }
  }
  if (bytes.length > maxBytes && retained.items.length) {
    retained.incomplete = true
    const metadataBytes = Buffer.byteLength(JSON.stringify({ ...retained, items: [] }))
    retained.items = fitAdapterItems(retained.items.slice(0, -1), maxBytes - metadataBytes)
    bytes = Buffer.from(JSON.stringify(retained))
  }
  if (bytes.length > maxBytes) {
    const text = JSON.stringify(retained.raw)
    retained.raw = { truncated: true, preview: text.slice(0, Math.floor(maxBytes / 8)) }
    retained.diagnostics = retained.diagnostics.slice(0, Math.floor(maxBytes / 8))
    retained.incomplete = true
    bytes = Buffer.from(JSON.stringify(retained))
  }
  if (bytes.length > maxBytes) throw new Error('Adapter metadata exceeds the artifact budget')
  return { bytes, incomplete: retained.incomplete }
}

/** Select structured evidence items without executing the tool again. A decompiler item can omit annotations to fit its complete code.
 * @param bytes - saved adapter artifact.
 * @param evidenceId - scoped evidence reference.
 * @param offset - first item.
 * @param limit - requested item count.
 * @param maxBytes - complete response byte limit.
 * @param source - whether the current tool call collected the observation or read a stored page.
 * @returns a bounded page with an item continuation, or an oversized-item diagnostic.
 */
export function adapterResultPage(bytes: Uint8Array, evidenceId: string, offset: number, limit: number, maxBytes: number,
  source: 'tool-query' | 'saved-evidence' = 'saved-evidence'): JsonValue {
  z.number().int().nonnegative().parse(offset)
  z.number().int().positive().parse(limit)
  const result = readResult(bytes)
  if (offset > result.items.length) throw new Error('Item offset exceeds the retained result')
  const nextOffset = (count: number) => offset + count < result.items.length ? offset + count : null
  const page = { evidenceId, tool: result.tool, operation: result.operation, incomplete: result.incomplete,
    ...wasmReceipt(result),
    ...(result.tool === 'ghidra-headless' ? ghidraReceipt(result, source) : {}),
    ...(result.tool !== 'ghidra-headless' && source === 'saved-evidence'
      ? { source, environmentId: result.environmentId, toolVersion: result.toolVersion } : {}),
    summary: result.tool + ': ' + String(result.items.length) + ' retained observations',
    total: result.items.length, items: [] as JsonValue[], nextItemOffset: nextOffset(0),
    detail: result.tool === 'ghidra-headless' ? 'nextItemOffset reads saved items. nextQueryOffset continues the same Ghidra query.'
      : 'Read raw evidence by byte offset for complete retained output and diagnostics.' }
  if (result.tool === 'wasm') page.detail = 'nextItemOffset reads saved rows. nextQueryOffset continues this query at offset.'
  if (page.analysisSummary && Buffer.byteLength(JSON.stringify(page)) > maxBytes) page.analysisSummary = 'omitted-for-budget'
  const candidates = result.items.slice(offset, offset + limit)
  page.items = fitAdapterItems(candidates, maxBytes - Buffer.byteLength(JSON.stringify(page)), nextOffset)
  page.nextItemOffset = nextOffset(page.items.length)
  const item = candidates[0]
  if (!page.items.length && item !== undefined) {
    if (page.analysisSummary) {
      const compact = { ...page, items: [item], nextItemOffset: nextOffset(1), analysisSummary: 'omitted-for-budget' }
      if (Buffer.byteLength(JSON.stringify(compact)) <= maxBytes) return compact
    }
    if (result.operation === 'r2ghidra.decompile'
      && item && typeof item === 'object' && !Array.isArray(item) && typeof item.code === 'string') {
      const codePage = { ...page, items: [{ code: item.code }], nextItemOffset: nextOffset(1),
        detail: 'Complete pseudocode. Read raw evidence for annotations and diagnostics.' }
      if (Buffer.byteLength(JSON.stringify(codePage)) <= maxBytes) return codePage
    }
    const textField = largestTextField(item, offset)
    if (textField) {
      const hint = { ...page, textField,
        detail: 'Read this field with security_evidence using evidenceId, itemOffset and itemField. Select startLine/lineCount or search with itemMatch.' }
      if (Buffer.byteLength(JSON.stringify(hint)) <= maxBytes) return hint
    }
    page.detail = 'This item exceeds the response budget. Read raw evidence by byte offset and length.'
  }
  if (page.analysisSummary && Buffer.byteLength(JSON.stringify(page)) > maxBytes) page.analysisSummary = 'omitted-for-budget'
  if (Buffer.byteLength(JSON.stringify(page)) > maxBytes) throw new Error('Evidence page metadata exceeds the response budget')
  return page
}

/** Preserve independent subprocess termination facts in adapter diagnostics.
 * @param result - settled process observations.
 * @returns failure message, if execution did not complete.
 */
export function adapterProcessFailure(result: ProcessResult): string | undefined {
  if (result.exitCode !== 0 || result.signal !== null || result.timedOut || result.cancelled)
    return JSON.stringify({ exitCode: result.exitCode, signal: result.signal, timedOut: result.timedOut, cancelled: result.cancelled,
      diagnostic: windowsStatusDiagnostic(result.exitCode) })
  return undefined
}
