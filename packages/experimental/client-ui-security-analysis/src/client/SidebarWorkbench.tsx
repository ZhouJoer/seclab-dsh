/** Task browsing in the native chat sidebar, with navigation owned by each tab. @module */
import { useCallback, useMemo, useState } from 'react'
import type { InjectFace, PropsRenderFactories, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SidebarRightTabParamsFor } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { IconShieldOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Dashboard, type DashboardActions } from './Dashboard.tsx'
import type { DashboardSessionInput } from './DashboardSession.tsx'
import type { DirectoryHooks } from './directory.ts'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'

type Props = InjectFace<{ hooks: DirectoryHooks }> & PropsRenderFactories & DashboardActions & PropsLocale<typeof NS>
  & Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'sessionId' | 'useTabInfo' | 'useWorkspaces' | 'useResource'>
  & PropsRenderSlots<'security.workbench.sidebar.session'>

/** Render the workbench without navigating away from its conversation.
 * @param props - tab navigation, workspace reads and task actions.
 * @returns the task browser and retained settings inside the sidebar. */
export function SidebarWorkbench(props: Props) {
  const { tab } = props.useTabInfo()
  const { renderSlot } = props
  const { revision } = tab.navigation
  const params = tab.navigation.params as SidebarRightTabParamsFor<'security-workbench'>
  const [selection, setSelection] = useState<{ revision: number; projectId: string }>()
  const projectId = selection?.revision === revision ? selection.projectId : params?.projectId
  const selectDestination = useCallback((projectId: string) => { setSelection({ revision, projectId }) }, [revision])
  const renderSettings = useCallback((input: DashboardSessionInput) =>
    renderSlot('security.workbench.sidebar.session', input), [renderSlot])
  const destination = useMemo(() => projectId
    ? { projectId, ...(projectId === params?.projectId ? { sessionId: props.sessionId } : {}) } : undefined,
  [projectId, params?.projectId, props.sessionId])
  return <div className={css.sidebarWorkbench}>
    <Dashboard {...props} destination={destination} sidebarSessionId={props.sessionId}
      selectDestination={selectDestination} renderSettings={renderSettings} />
  </div>
}

/** Localized workbench tab title with its security icon.
 * @param props - namespace-bound translator.
 * @returns the tab label and decorative shield. */
export function SidebarWorkbenchTitle(props: PropsLocale<typeof NS>) {
  return <><IconShieldOutlineRegular size={16} />{props.t('dashboardEntry')}</>
}
