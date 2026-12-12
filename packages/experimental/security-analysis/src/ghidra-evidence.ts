/** Measured analysis outcomes, continuations and retention of Ghidra observations. @module */
import { z } from 'zod'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { AdapterResult } from './tool-adapter-results.ts'
import { fitAdapterItems } from './adapter-item-budget.ts'

const count = z.number().int().nonnegative()
const abi = z.union([z.literal('disabled'), z.object({ policy: z.string().max(64), functions: count, definitions: count }).strict()])
/** Compact outcomes measured from the private Program, including a saved Program reopened read-only. */
export const ghidraAnalysisSummary = z.object({ importFormat: z.enum(['auto', 'raw', 'dos-com', 'gamecube-dol']),
  appliedSeeds: count, disabledAnalyzers: count, notApplicableAnalyzers: count,
  corrections: z.object({ noReturn: z.union([z.literal('disabled'), z.object({ status: z.literal('applied'),
    clearedFunctions: count, redisassembledCalls: count, refittedFunctions: count }).strict()]),
  mipsSoftFloat: abi, riscvAbi: abi }).strict() }).strict()

const truncation = z.object({
  processOutput: z.boolean(), diagnostics: z.boolean(), analysisProfile: z.boolean(), items: z.boolean(),
}).strict()
const diagnosticFields = z.object({
  sessionId: z.string().max(128).nullable(), sessionReused: z.boolean().nullable(), cacheReused: z.boolean().nullable(),
  scriptSha256: z.string().regex(/^[a-f0-9]{64}$/u), nextOffset: count.nullable(), analysisSummary: ghidraAnalysisSummary.nullable(),
  truncation,
}).partial()

interface GhidraReceipt {
  source: 'tool-query' | 'saved-evidence'
  analysisSource: 'resident-program' | 'saved-project' | 'fresh-import' | 'unknown'
  inputSha256: string
  toolVersion: string
  sessionId: string
  sessionReused: boolean | 'unknown'
  cacheReused: boolean | 'unknown'
  scriptSha256: string
  nextQueryOffset: number | null | 'unknown'
  analysisSummary: z.infer<typeof ghidraAnalysisSummary> | 'omitted-for-budget' | 'unknown'
  truncation: z.infer<typeof truncation> | 'unknown'
}

/** Project both live queries and immutable evidence reads from the same stored facts.
 * @param result - validated retained Ghidra artifact, possibly from an earlier writer.
 * @param source - whether this call performed the query or read the stored observation.
 * @returns bounded query metadata, with missing legacy observations marked unknown. */
export function ghidraReceipt(result: AdapterResult, source: GhidraReceipt['source']): GhidraReceipt {
  const fields = diagnosticFields.parse(typeof result.raw === 'object' && result.raw !== null && !Array.isArray(result.raw) ? result.raw : {})
  let analysisSource: GhidraReceipt['analysisSource'] = 'unknown'
  if (fields.analysisSummary && fields.sessionReused === true) analysisSource = 'resident-program'
  else if (fields.analysisSummary && fields.sessionReused === false && typeof fields.cacheReused === 'boolean')
    analysisSource = fields.cacheReused ? 'saved-project' : 'fresh-import'
  return { source, analysisSource, inputSha256: result.inputSha256, toolVersion: result.toolVersion, sessionId: fields.sessionId ?? 'unknown',
    sessionReused: fields.sessionReused ?? 'unknown', cacheReused: fields.cacheReused ?? 'unknown', scriptSha256: fields.scriptSha256 ?? 'unknown',
    nextQueryOffset: fields.nextOffset === undefined ? 'unknown' : fields.nextOffset,
    analysisSummary: fields.analysisSummary ?? 'unknown', truncation: fields.truncation ?? 'unknown' }
}

/** Preserve Ghidra cursor and measured identity while fitting the complete evidence. Items too large to retain do not produce a retry loop.
 * @param result - newly collected Ghidra evidence.
 * @param raw - full diagnostics, normalized profile and query metadata.
 * @param offset - zero-based position, supplied only for queries that support offset pagination.
 * @param maxBytes - complete retained UTF-8 artifact budget.
 * @returns original items when possible and the first unretained query offset. */
export function retainGhidraEvidence(result: Omit<AdapterResult, 'raw'>, raw: Record<string, JsonValue>, offset: number | undefined,
  maxBytes: number): { bytes: Buffer; incomplete: boolean; retainedItems: number } {
  const process = raw.process && typeof raw.process === 'object' && !Array.isArray(raw.process) ? raw.process : null
  const flags = { processOutput: process?.truncated === true, diagnostics: false, analysisProfile: false, items: false }
  const retainedRaw: Record<string, JsonValue> = { ...raw, truncation: flags }
  const saved = { ...result, raw: retainedRaw }
  let bytes = Buffer.from(JSON.stringify(saved))
  if (bytes.length > maxBytes && process && (process.stdout || process.stderr)) {
    flags.processOutput = true
    saved.incomplete = true
    saved.raw.process = { ...process, stdout: '', stderr: '' }
    bytes = Buffer.from(JSON.stringify(saved))
  }
  if (bytes.length > maxBytes && Buffer.byteLength(saved.diagnostics) > maxBytes / 4) {
    flags.diagnostics = true
    saved.incomplete = true
    saved.diagnostics = saved.diagnostics.slice(0, Math.floor(maxBytes / 24))
    bytes = Buffer.from(JSON.stringify(saved))
  }
  if (bytes.length > maxBytes) {
    flags.analysisProfile = true
    saved.incomplete = true
    saved.raw.analysis = null
    saved.raw.selected = null
    bytes = Buffer.from(JSON.stringify(saved))
  }
  if (bytes.length > maxBytes && saved.items.length) {
    flags.items = true
    saved.incomplete = true
    const nextOffset = (count: number) => offset !== undefined && count ? offset + count : null
    saved.raw.nextOffset = nextOffset(0)
    const metadataBytes = Buffer.byteLength(JSON.stringify({ ...saved, items: [] }))
    saved.items = fitAdapterItems(saved.items.slice(0, -1), maxBytes - metadataBytes, nextOffset)
    saved.raw.nextOffset = nextOffset(saved.items.length)
    bytes = Buffer.from(JSON.stringify(saved))
  }
  if (bytes.length > maxBytes) throw new Error('Ghidra query metadata exceeds the evidence budget')
  return { bytes, incomplete: saved.incomplete, retainedItems: saved.items.length }
}
