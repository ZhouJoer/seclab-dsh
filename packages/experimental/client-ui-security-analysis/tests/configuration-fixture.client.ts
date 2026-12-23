/** Resolved security settings shared by client fixtures. @module */
import { analysisModules, type WorkbenchConfiguration } from '@deepseek-ai/dsh-experimental-security-analysis/client'

/** Build the complete configuration returned by the Host.
 * @param overrides - settings changed by one scenario.
 * @returns typed configuration snapshot.
 */
export function workbenchConfiguration(overrides: Partial<WorkbenchConfiguration> = {}): WorkbenchConfiguration {
  return {
    taskContextMaxBytes: 4096,
    workspace: { cwd: '/workspace', revision: 0, configured: true, environmentIds: ['local'], maxAttempts: 3 },
    materialLimits: { bytes: 1024, entries: 10 }, sourceLimits: { bytes: 65536, entries: 100, fileBytes: 4096 }, importRoots: ['/workspace'], projects: [],
    environments: [{ id: 'local', label: 'Lab', tools: [], kind: 'local', cwd: '/workspace' }], providers: [],
    modules: analysisModules.map(module => structuredClone(module)), tasks: [], knowledgeIntervalMs: 0,
    ...overrides,
  }
}
