/** Read-only policy for historical Workbench mining projects. @module */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { LEGACY_MINING_MODULE_ID } from '../analysis-modules.ts'
import type { Engagement } from './model.ts'

/** Stable failure code returned by every historical Workbench mining mutation path. */
export const LEGACY_MINING_READ_ONLY = 'LEGACY_MINING_READ_ONLY'

/**
 * Identify a project created by the retired Workbench mining flow.
 * @param project - persisted project metadata.
 * @returns whether only historical reads are allowed.
 */
export function isLegacyMiningProject(project: Engagement): boolean {
  return project.mining !== undefined || project.moduleSelection?.modules.includes(LEGACY_MINING_MODULE_ID) === true
}

/**
 * Reject every mutation or execution against a historical Workbench mining project.
 * @param project - persisted project selected by the caller.
 */
export function assertProjectWritable(project: Engagement): void {
  if (!isLegacyMiningProject(project)) return
  throw new HarnessError(
    'This historical Workbench mining task is read-only. Create a Mining v2 successor to continue.',
    LEGACY_MINING_READ_ONLY,
  )
}
