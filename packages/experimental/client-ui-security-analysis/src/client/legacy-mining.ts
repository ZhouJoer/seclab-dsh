/** Browser-safe recognition and successor intake for historical Workbench mining. @module */
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { LegacyMiningSuccessor } from './mining-slots.ts'

/** Persisted project rendered by the security Workbench. */
export type SecurityProject = Extract<WorkbenchView['records'][number], { kind: 'engagement' }>['value']

/**
 * Identify a historical Workbench mining project without importing its retired runtime.
 * @param project - decoded persisted project.
 * @returns whether the task is permanently read-only.
 */
export function isLegacyMiningProject(project: SecurityProject): boolean {
  return project.mining !== undefined || project.moduleSelection?.modules.some(id => String(id) === 'mining') === true
}

/**
 * Copy only operator-authored intake fields into a new Mining v2 form.
 * @param project - historical project selected for migration.
 * @returns narrow successor input with no evidence or execution state.
 */
export function legacyMiningSuccessor(project: SecurityProject): LegacyMiningSuccessor {
  const sourcePath = project.mining?.source.path ?? project.workspaceMaterials?.root
  return {
    projectId: project.id,
    title: project.title,
    objective: project.objective,
    ...(sourcePath ? { sourcePath } : {}),
  }
}
