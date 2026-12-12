/** Discovery guidance for specialist capabilities alongside native workspace tools. @module */
import type { WorkbenchView } from './workbench/model.ts'

/** Describe the most recent scoped file and its saved observations without reading artifacts.
 * @param view - records visible to the caller.
 * @param available - configured offline adapters allowed by the current module and role.
 * @param limit - maximum recent observations.
 * @param maxBytes - byte budget for the reminder.
 * @returns task-specific guidance for logged request context.
 */
export function fileDecisionContext(view: WorkbenchView, available: ReadonlySet<string>, limit: number, maxBytes: number): string {
  const files = new Map<string, string>()
  for (const item of view.records)
    if (item.kind === 'asset' && 'format' in item.value) files.set(item.value.id, item.value.format)
  const recent = view.records.findLast(item => (item.kind === 'asset' && files.has(item.value.id))
    || (item.kind === 'evidence' && files.has(item.value.assetId)))
  if (!recent || (recent.kind !== 'asset' && recent.kind !== 'evidence')) return ''
  const assetId = recent.kind === 'asset' ? recent.value.id : recent.value.assetId
  const format = files.get(assetId)
  const candidates: [string, string, string][] = [
    ['file', 'unknown type', 'identity'],
    ['strings', 'printable text with offsets', 'strings'],
  ]
  if (format === 'apk') candidates.push(['apk', 'package members', 'inventory'])
  if (format === 'elf') candidates.push(['readelf', 'ELF layout', 'headers'])
  if (format === 'elf' || format === 'pe') candidates.push(['nm', 'object symbols', 'symbols'])
  const saved: { evidenceId: string; operation: string; status: string }[] = []
  for (let index = view.records.length - 1; index >= 0 && saved.length < limit; index--) {
    const item = view.records[index]
    if (item?.kind !== 'evidence' || item.value.assetId !== assetId || item.value.planId) continue
    const evidence = item.value
    if (evidence.provider !== 'tool-adapter' && evidence.provider !== 'binary') continue
    saved.push({ evidenceId: evidence.id, operation: evidence.provider === 'binary' ? 'binary.' + evidence.operation : evidence.operation,
      status: evidence.failure !== undefined ? 'failed' : evidence.incomplete ? 'partial' : 'complete' })
  }
  const choices = candidates.flatMap(([id, goal, operation]) => {
    if (!available.has(id)) return []
    const previous = saved.find(item => item.operation === id + '.' + operation)
    if (previous && id !== 'strings') return []
    return [goal + ' → security_' + id + ' ' + operation]
  })
  while (choices.length || saved.length) {
    const guidance = 'Recent file at turn start. Match the requested asset and question first. Use security_scope for other files or older evidence. '
      + (saved.length ? 'Reuse relevant observations already in context. For missing details read security_evidence by evidenceId (adapter pages need itemOffset and itemLimit). Check parameters and coverage. Inspect failures and partial results before retrying. Repeat overlapping queries across backends only for a specific gap or independent verification. ' : '')
      + (choices.length ? 'For unanswered questions choose one applicable configured route. Format and installation are hints. ' : '')
    const text = guidance + JSON.stringify({ assetId, format, saved, choices })
    if (Buffer.byteLength(text) <= maxBytes) return text
    if (choices.length) choices.pop()
    else saved.pop()
  }
  return ''
}

/** Select tools from observed material without requiring catalog calls for ordinary analysis. */
export const TOOL_DISCOVERY_GUIDANCE = 'Choose analysis methods from the objective and observed contents of all relevant materials. Ordinary workspace reads and calculations need no preliminary catalog search. Before implementing a file-format parser, protocol decoder or instrumentation setup, query security_capabilities for the relevant operation and load its skill. Prefer a supported adapter or maintained parser; custom code fills an identified gap and needs an independent comparison before its output excludes a hypothesis. A specialist tool absent from the current list may belong to an inactive module, not a missing installation: inspect moduleSelection and the returned module IDs, then select relevant automatic modules through security_command. For an imported directory, inspect relevant members; extension and identity hints do not verify structure. When a provider requires a file asset, use an existing member asset or security_command import-member with the source or workspace assetId and exact relative path. Do not copy or re-import captured bytes. Use returned toolName, operations and environment IDs rather than guessing them. Prefer native machine-readable results and preserve offsets, coverage and incomplete output. Healthy adapters handle their configured tools and evidence; do not probe them again without a changed input, failure or contradiction. Tool preferences prioritize selected healthy adapters for supported operations. Native Shell and custom scripts remain available for auxiliary work and unsupported operations under existing permissions; inspect native launch details only when needed. Report adapter failures or coverage limits before using another method, retain failed evidence and do not silently switch selected executables or environments. Tool definitions and version checks do not establish target readiness. Report the exact failed stage and keep unmeasured stages unknown.'
