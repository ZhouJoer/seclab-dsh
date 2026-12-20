/** Shared localized label selection for cached environment runtime state. @module */
import type { ToolboxEnvironment, ToolboxInventory } from '@deepseek-ai/dsh-experimental-security-analysis/client'

/** Locale keys that distinguish runtime health from container ownership. */
export type EnvironmentRuntimeLabelKey = 'toolUnchecked' | 'toolRuntimeReady' | 'toolRuntimeStopped'
  | 'toolRuntimeManagedStopped' | 'toolRuntimeExternalStopped' | 'toolRuntimeUnavailable'

/** Select the locale key for the cached environment state.
 * @param runtime - cached runtime observation.
 * @param management - lifecycle owner of the selected environment.
 * @returns locale key for the observed state and owner.
 */
export function environmentRuntimeLabelKey(
  runtime: ToolboxInventory['runtime'], management?: ToolboxEnvironment['management'],
): EnvironmentRuntimeLabelKey {
  if (runtime === 'unchecked') return 'toolUnchecked'
  if (runtime === 'ready') return 'toolRuntimeReady'
  if (runtime === 'unavailable') return 'toolRuntimeUnavailable'
  if (management === 'managed-container') return 'toolRuntimeManagedStopped'
  if (management === 'external-container') return 'toolRuntimeExternalStopped'
  return 'toolRuntimeStopped'
}
