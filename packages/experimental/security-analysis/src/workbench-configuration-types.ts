/** Browser-safe configuration returned by the security workbench. @module */
import type { TaskContext } from './task-context.ts'
import type { AnalysisModuleDescriptor, ModuleSelection } from './analysis-modules.ts'
import type { AnalysisTaskDescriptor } from './task-definitions.ts'

/** Complete operator settings copied into a task at first send. */
export interface FirstMessageSettings {
  environmentIds: string[]
  maxAttempts: number
  taskContext?: TaskContext | undefined
  unsealed?: boolean | undefined
  moduleSelection?: ModuleSelection | undefined
}

/** Resolved workspace resources and available security capabilities. */
export interface WorkbenchConfiguration {
  workspace: {
    cwd: string
    revision: number
    configured: boolean
    environmentIds: string[]
    maxAttempts?: number
    taskContext?: TaskContext | undefined
    unsealed?: boolean | undefined
    moduleSelection?: ModuleSelection | undefined
  } | null
  /** Saved configuration for this conversation before its first project association. */
  startup?: { revision: number; settings?: FirstMessageSettings | undefined }
  materialLimits: { bytes: number; entries: number }
  /** Import budget for one source directory; files above fileBytes are recorded as excluded, not imported. */
  sourceLimits: { bytes: number; entries: number; fileBytes: number }
  /** Host directories whose contents an operator may import; shown beside source path inputs. */
  importRoots: string[]
  taskContextMaxBytes: number
  selectedProject?: string
  projects: { id: string; title: string }[]
  /** One configured execution environment; `cwd` is its host working directory, which bounds container mining builds. */
  environments: { id: string; kind: 'local' | 'docker' | 'android'; label: string; tools: string[]; cwd: string }[]
  providers: { id: string; operations: readonly string[] }[]
  /** Active module descriptors used by new-task selection and capability discovery. */
  modules: AnalysisModuleDescriptor[]
  /** Active task descriptors and ordered named steps. */
  tasks: AnalysisTaskDescriptor[]
  knowledgeIntervalMs: number
}
