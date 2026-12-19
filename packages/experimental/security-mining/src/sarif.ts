/** Strict SARIF 2.1.0 parsing shared by source-analyzer adapters. */

import { z } from 'zod'
import { MiningError } from './error.ts'

const artifactLocationSchema = z.object({
  uri: z.string().optional(),
  uriBaseId: z.string().optional(),
}).loose()

const regionSchema = z.object({
  startLine: z.number().int().positive().optional(),
  startColumn: z.number().int().positive().optional(),
}).loose()

const physicalLocationSchema = z.object({
  artifactLocation: artifactLocationSchema.optional(),
  region: regionSchema.optional(),
}).loose()

const locationSchema = z.object({
  physicalLocation: physicalLocationSchema.optional(),
}).loose()

const threadFlowLocationSchema = z.object({ location: locationSchema }).loose()
const resultSchema = z.object({
  ruleId: z.string().optional(),
  ruleIndex: z.number().int().nonnegative().optional(),
  level: z.string().optional(),
  message: z.object({ text: z.string().optional(), markdown: z.string().optional() }).loose(),
  locations: z.array(locationSchema).optional(),
  codeFlows: z.array(z.object({
    threadFlows: z.array(z.object({
      locations: z.array(threadFlowLocationSchema),
    }).loose()),
  }).loose()).optional(),
}).loose()

const runSchema = z.object({
  tool: z.object({
    driver: z.object({
      rules: z.array(z.object({ id: z.string() }).loose()).optional(),
    }).loose(),
  }).loose(),
  results: z.array(resultSchema).optional(),
}).loose()

const sarifSchema = z.object({
  version: z.literal('2.1.0'),
  runs: z.array(runSchema),
}).loose()

/** One normalized SARIF physical source location. */
export interface ParsedSarifLocation {
  readonly uri: string
  readonly uriBaseId?: string
  readonly line: number
  readonly column?: number
}

/** One normalized SARIF result with ordered path and primary locations. */
export interface ParsedSarifDiagnostic {
  readonly ruleId: string
  readonly level: string
  readonly message: string
  readonly locations: readonly ParsedSarifLocation[]
}

/**
 * Parse one complete SARIF 2.1.0 log.
 * @param output - Complete JSON emitted by one analyzer command.
 * @param producer - Tool name used in classified parse failures.
 * @returns flattened diagnostics from every run in document order.
 */
export function parseSarif(output: string, producer: string): ParsedSarifDiagnostic[] {
  let decoded: unknown
  try {
    decoded = JSON.parse(output)
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', `${producer} returned malformed SARIF JSON.`, { cause })
  }
  let document: z.infer<typeof sarifSchema>
  try {
    document = sarifSchema.parse(decoded)
  } catch (cause) {
    throw new MiningError('MINING_ANALYZER_FAILED', `${producer} returned invalid SARIF 2.1.0 fields.`, { cause })
  }
  return document.runs.flatMap((run) => {
    const rules = run.tool.driver.rules ?? []
    return (run.results ?? []).map((result): ParsedSarifDiagnostic => {
      const ruleId = result.ruleId
        ?? (result.ruleIndex === undefined ? undefined : rules[result.ruleIndex]?.id)
        ?? 'unclassified-diagnostic'
      const locations = [
        ...(result.codeFlows ?? []).flatMap(flow =>
          flow.threadFlows.flatMap(thread => thread.locations.map(item => item.location))),
        ...(result.locations ?? []),
      ].flatMap(toLocation)
      return {
        ruleId,
        level: result.level ?? 'none',
        message: result.message.text ?? result.message.markdown ?? ruleId,
        locations: distinctLocations(locations),
      }
    })
  })
}

function toLocation(location: z.infer<typeof locationSchema>): ParsedSarifLocation[] {
  const artifact = location.physicalLocation?.artifactLocation
  if (artifact?.uri === undefined) return []
  const region = location.physicalLocation?.region
  return [{
    uri: artifact.uri,
    ...artifact.uriBaseId === undefined ? {} : { uriBaseId: artifact.uriBaseId },
    line: region?.startLine ?? 1,
    ...region?.startColumn === undefined ? {} : { column: region.startColumn },
  }]
}

function distinctLocations(locations: readonly ParsedSarifLocation[]): ParsedSarifLocation[] {
  const seen = new Set<string>()
  return locations.filter((location) => {
    const key = `${location.uriBaseId ?? ''}\0${location.uri}\0${location.line}\0${location.column ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
