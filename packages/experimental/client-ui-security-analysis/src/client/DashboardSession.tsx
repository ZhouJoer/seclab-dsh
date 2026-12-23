/** Session-scoped settings and approvals in the security workbench. @module */
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { Workbench, type WorkbenchProps } from './Workbench.tsx'
import css from './Dashboard.module.css'
import type { LegacyMiningSuccessor } from './mining-slots.ts'

/** Owner inputs for a retained settings occurrence. */
export interface DashboardSessionInput {
  advancedOpen: boolean
  reviewOpen?: boolean
  focusCheckId?: string | undefined
  /** Open the mining creation page; supplied where the host owns task navigation. */
  beginMining?: ((successor?: LegacyMiningSuccessor) => void) | undefined
  /** Current task facts shared with the parent workbench. */
  snapshot?: WorkbenchView
}

/** Render settings without allocating a second conversation composer.
 * @param props - retained Session and settings actions.
 * @returns settings or approvals for the selected task. */
export function DashboardSession(props: DashboardSessionInput & Omit<WorkbenchProps, 'initialTab'>) {
  if (!props.advancedOpen) return null
  return <div className={css.advanced}><Workbench {...props}
    initialTab={props.reviewOpen ? 'planApprovals' : props.focusCheckId ? 'checks'
      : props.snapshot?.records.some(item => item.kind === 'engagement') === false ? 'overview' : 'environments'} /></div>
}
