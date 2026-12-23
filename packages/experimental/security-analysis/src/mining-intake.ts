/** Persisted intake metadata for historical Workbench mining tasks. @module */
import { z } from 'zod'

const pathText = z.string().trim().min(1)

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
