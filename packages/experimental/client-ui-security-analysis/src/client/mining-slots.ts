/** Product-composition inputs for the mining-v2 creation and project surfaces. */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Read-only fields an operator may copy into a newly captured Mining v2 successor. */
export interface LegacyMiningSuccessor {
  readonly projectId: string
  readonly title: string
  readonly objective: string
  readonly sourcePath?: string
}

/** Initial Workspace selection; the mining form may select another before creation. */
export interface SecurityMiningCreationSlotOwner {
  readonly workspaceId: WorkspaceId
  readonly successor?: LegacyMiningSuccessor
}

/** Dedicated Session whose mining-v2 project the workbench should display. */
export interface SecurityMiningProjectSlotOwner {
  readonly sessionId: SessionId
}

/** Workbench task list actions for dedicated Mining v2 Sessions. */
export interface SecurityMiningOverviewSlotOwner {
  openProject(this: void, sessionId: SessionId): void
  openChat(this: void, sessionId: SessionId): void
}

/** Typed bridge owner for the optional legacy-to-v2 successor action. */
export interface LegacyMiningActionsSlotOwner {
  readonly successor: LegacyMiningSuccessor
  beginSuccessor(this: void): void
}
