/** Keep unrelated records out of the native chat sidebar. @module */
import { useCallback, useMemo } from 'react'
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

/** Withhold sidebar content until the directory confirms the conversation binding.
 * @param props - native conversation, tab navigation and directory subscription.
 * @returns the linked view or a status without any records. */
export function SidebarWorkbench(props: Props) {
  const { tab } = props.useTabInfo()
  const { renderSlot, sessionId, t } = props
  const params = tab.navigation.params as SidebarRightTabParamsFor<'security-workbench'>
  const projectId = params?.projectId
  const directory = props.useDirectory(value => value)
  const renderSettings = useCallback((input: DashboardSessionInput) =>
    renderSlot('security.workbench.sidebar.session', input), [renderSlot])
  const destination = useMemo(() => projectId ? { projectId, sessionId } : undefined, [projectId, sessionId])
  if (!tab.visible) return null
  if (directory.failed) return <p role="status">{t('taskDirectoryUnavailable')}</p>
  if (!directory.received) return <p role="status">{t('dashboardLoading')}</p>
  if (!destination || !directory.projects.some(item => item.project.id === destination.projectId
    && item.sessions.some(binding => binding.sessionId === sessionId))) {
    return <p role="status">{t('unavailableReference')}</p>
  }
  return <div className={css.sidebarWorkbench}>
    <Dashboard key={JSON.stringify([sessionId, projectId])} {...props} destination={destination}
      sidebarSessionId={sessionId} renderSettings={renderSettings} />
  </div>
}

/** Localized workbench tab title with its security icon.
 * @param props - namespace-bound translator.
 * @returns the tab label and decorative shield. */
export function SidebarWorkbenchTitle(props: PropsLocale<typeof NS>) {
  return <><IconShieldOutlineRegular size={16} />{props.t('dashboardEntry')}</>
}
