/** Product-composition inputs for the mining-v2 creation and project surfaces. */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Workspace used only to group the dedicated mining Session. */
export interface SecurityMiningCreationSlotOwner {
  readonly workspaceId: WorkspaceId
}

/** Dedicated Session whose mining-v2 project the workbench should display. */
export interface SecurityMiningProjectSlotOwner {
  readonly sessionId: SessionId
}
