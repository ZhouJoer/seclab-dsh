/** Workspace locations and model instructions for generated analysis files. @module */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { SessionBinding } from './workbench/model.ts'

/** Shared file organization for coordinators and delegated collecting roles. */
export const ANALYSIS_FILES_GUIDANCE = 'Use analysisDirectory from the runtime context for generated analysis files; query security_capabilities only when that location is missing. Use scripts/ for generated Python, Bash and PowerShell files, outputs/ for results and logs, and tmp/ for extracted data and temporary files beneath that directory. The directory may not exist yet. Create it and the needed subdirectories from the workspace before using it as a shell workdir. Use absolute paths for original inputs. Keep generated analysis files out of the workspace root and project source directories. A null analysisDirectory means a workspace and active analysis task must be selected first. Each task and Session has a separate directory; use other Sessions\' saved evidence instead of writing to their files. User-requested project code and deliverables follow the project\'s layout. These workspace files remain available across turns; capture relevant tool results as evidence before cleanup.'

type DirectoryBinding = SessionBinding | Pick<SessionBinding, 'active' | 'engagementId' | 'sessionId'>

/** Resolve a stable per-task, per-Session directory without creating files or granting access.
 * @param cwd - workspace directory from the Session header.
 * @param binding - active task selection, if any.
 * @returns absolute analysis directory, or null without a workspace and active binding.
 */
export function analysisDirectory(cwd: string | undefined, binding: DirectoryBinding | undefined): string | null {
  if (!cwd || !binding || binding.active === false) return null
  const key = createHash('sha256').update(JSON.stringify([binding.engagementId, binding.sessionId])).digest('hex')
  return join(cwd, '.dsh', 'analysis', key)
}
