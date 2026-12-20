/** Host-validated source and comparison paths for a mining task. @module */
import { realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path'
import { z } from 'zod'

const pathText = z.string().trim().min(1)

/** Operator input checked before a mining task is created. */
export const miningPreflightRequestSchema = z.object({
  environmentId: pathText,
  sourcePath: pathText,
  fixReference: z.string().trim().optional(),
}).strict()
/** Operator input checked before a mining task is created. */
export type MiningPreflightRequest = z.infer<typeof miningPreflightRequestSchema>

/** Runtime validation that the selected path layout can support. */
export type MiningValidationMode = 'all-variants' | 'primary-only' | 'none'
/** One canonical path retained by the mining intake. */
export interface MiningPreflightPath {
  path: string
  kind: 'file' | 'directory'
  insideEnvironment: boolean
}
/** Canonical Host result shown before task creation and revalidated at admission. */
export interface MiningPreflightResult {
  version: 1
  environmentId: string
  environmentRoot: string
  source: MiningPreflightPath & { kind: 'directory' }
  fixReference?: MiningPreflightPath | undefined
  validationMode: MiningValidationMode
  suggestedEnvironmentRoot?: string | undefined
  suggestedEnvironmentRootBroad?: boolean | undefined
  broadEnvironmentRoot: boolean
  requiresStaticOnlyConfirmation: boolean
  requiresNoDifferentialConfirmation: boolean
}

/** Operator acknowledgements saved with a preflighted mining task. */
export const miningConfirmationsSchema = z.object({
  staticOnly: z.boolean().default(false),
  noDifferential: z.boolean().default(false),
}).strict()
/** Operator acknowledgements saved with a preflighted mining task. */
export type MiningConfirmations = z.infer<typeof miningConfirmationsSchema>

/** Mining creation fields accepted by task admission. */
export const miningTaskInputSchema = miningPreflightRequestSchema.extend({
  confirmations: miningConfirmationsSchema,
}).strict()
/** Mining creation fields accepted by task admission. */
export type MiningTaskInput = z.infer<typeof miningTaskInputSchema>

const retainedPathSchema = z.object({
  path: pathText,
  kind: z.enum(['file', 'directory']),
  insideEnvironment: z.boolean(),
  assetId: pathText,
}).strict()
/** Versioned mining intake retained with the engagement. */
export const miningTaskMetadataSchema = z.object({
  version: z.literal(1),
  environmentId: pathText,
  environmentRoot: pathText,
  source: retainedPathSchema.extend({ kind: z.literal('directory') }).strict(),
  fixReference: retainedPathSchema.optional(),
  validationMode: z.enum(['all-variants', 'primary-only', 'none']),
  confirmations: miningConfirmationsSchema,
}).strict()
/** Versioned mining intake retained with the engagement. */
export type MiningTaskMetadata = z.infer<typeof miningTaskMetadataSchema>

function contains(root: string, target: string): boolean {
  const tail = relative(root, target)
  return tail === '' || tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail)
}

function commonParent(paths: readonly string[]): string | undefined {
  if (!paths.length) return undefined
  let candidate = paths[0]
  if (!candidate) return undefined
  for (const target of paths.slice(1)) {
    while (!contains(candidate, target)) {
      const parent = dirname(candidate)
      if (parent === candidate) return undefined
      candidate = parent
    }
  }
  return candidate
}

function broadRoot(path: string): boolean {
  const root = parse(path).root
  const tail = relative(root, path)
  if (!tail) return true
  return tail.split(sep).filter(Boolean).length < 3
}

async function canonicalPath(path: string, expected?: { kind: 'directory'; label: string }): Promise<MiningPreflightPath> {
  if (!isAbsolute(path)) throw new Error('Mining paths must be absolute: ' + path)
  const canonical = await realpath(resolve(path))
  const details = await stat(canonical)
  let kind: MiningPreflightPath['kind'] | undefined
  if (details.isDirectory()) kind = 'directory'
  else if (details.isFile()) kind = 'file'
  if (!kind) throw new Error('Mining paths must select a regular file or directory: ' + canonical)
  if (expected?.kind === 'directory' && kind !== expected.kind)
    throw new Error(`Mining ${expected.label} must be a directory: ${canonical}`)
  return { path: canonical, kind, insideEnvironment: false }
}

/** Resolve real paths and classify the validation layout without changing the configured environment root.
 * @param request - operator-selected environment, source and optional fix lead.
 * @param environmentRoot - configured Host working directory for the mining environment.
 * @returns canonical paths, supported validation mode and explicit acknowledgement requirements.
 */
export async function preflightMining(request: MiningPreflightRequest, environmentRoot: string): Promise<MiningPreflightResult> {
  const environment = (await canonicalPath(environmentRoot, { kind: 'directory', label: 'environment root' })).path
  const sourcePath = await canonicalPath(request.sourcePath, { kind: 'directory', label: 'source' })
  const source = { ...sourcePath, kind: 'directory' as const, insideEnvironment: contains(environment, sourcePath.path) }
  const fix = request.fixReference?.trim() ? await canonicalPath(request.fixReference.trim()) : undefined
  const fixReference = fix ? { ...fix, insideEnvironment: contains(environment, fix.path) } : undefined
  const buildableFix = fixReference?.kind === 'directory' && fixReference.insideEnvironment
  let validationMode: MiningValidationMode = 'primary-only'
  if (!source.insideEnvironment) validationMode = 'none'
  else if (buildableFix) validationMode = 'all-variants'
  const excludedDirectory = fixReference?.kind === 'directory' && !fixReference.insideEnvironment
  const suggested = commonParent([environment, source.path,
    ...(fixReference?.kind === 'directory' ? [fixReference.path] : [])])
  return {
    version: 1,
    environmentId: request.environmentId,
    environmentRoot: environment,
    source,
    ...(fixReference ? { fixReference } : {}),
    validationMode,
    ...(!source.insideEnvironment || excludedDirectory ? { suggestedEnvironmentRoot: suggested,
      suggestedEnvironmentRootBroad: suggested === undefined ? false : broadRoot(suggested) } : {}),
    broadEnvironmentRoot: broadRoot(environment),
    requiresStaticOnlyConfirmation: validationMode === 'none',
    requiresNoDifferentialConfirmation: excludedDirectory,
  }
}
