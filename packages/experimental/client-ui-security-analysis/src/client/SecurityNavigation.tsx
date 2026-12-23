/** Native conversation and sidebar entries addressing the exact security task. @module */
import { useCallback } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { MenuItemButton, Tooltip, IconShieldOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DirectoryHooks, SecurityDirectorySnapshot } from './directory.ts'
import type { NS } from './locales.ts'
import css from './Navigation.module.css'

/** Shared business facts and identity-preserving navigation. */
export interface SecurityNavigationInjected {
  hooks: DirectoryHooks
  openWorkbench: (projectId: string, sessionId: SessionId) => void
}
type Props = InjectFace<SecurityNavigationInjected> & PropsLocale<typeof NS> & { sessionId: SessionId }

function associatedProject(directory: SecurityDirectorySnapshot, sessionId: SessionId) {
  return directory.projects.find(item => item.sessions.some(binding => binding.sessionId === sessionId && binding.active))
    ?? directory.projects.find(item => item.sessions.some(binding => binding.sessionId === sessionId))
}

/** Start security analysis from the ordinary creation menu.
 * @param props - localized creation action and menu dismissal.
 * @returns the security creation mode. */
export function NewAnalysisMenu(props: PropsLocale<typeof NS> & { close: () => void; beginAnalysis: () => void; beginMining: () => void }) {
  const { close, beginAnalysis, beginMining, t } = props
  const analyze = useCallback(() => { close(); beginAnalysis() }, [close, beginAnalysis])
  const mine = useCallback(() => { close(); beginMining() }, [close, beginMining])
  return <>
    <MenuItemButton onSelect={analyze}>{t('newAnalysis')}</MenuItemButton>
    <MenuItemButton onSelect={mine}>{t('newMiningTask')}</MenuItemButton>
  </>
}

/** Open the mining-v2 project surface from its dedicated Session.
 * @param props - current Session projection and workbench navigation action.
 * @returns navigation for a mining-v2 Session, or nothing for another preset. */
export function MiningSessionNavigation(props: Pick<PropsRuntime<'conversation.session.header.navigation'>,
  'sessionId' | 'useSessions'> & PropsLocale<typeof NS> & { openMiningProject(sessionId: SessionId): void }) {
  const preset = props.useSessions(snapshot => snapshot.byId[props.sessionId]?.projectionValues?.agentPreset)
  if (preset !== 'security-mining') return null
  return <nav className={css.views} aria-label={props.t('analysisViews')}>
    <span>{props.t('miningV2Project')}</span>
    <button aria-current="page">{props.t('analysisChat')}</button>
    <button onClick={() => { props.openMiningProject(props.sessionId) }}>{props.t('dashboardEntry')}</button>
  </nav>
}

type MiningEntryProps = Pick<PropsRuntime<'conversation.session.header.navigation'>,
  'sessionId' | 'useSessions'> & PropsLocale<typeof NS> & { openMiningProject(sessionId: SessionId): void }

/** Persistent Mining-v2 association mark in the native Session row. */
export function MiningSessionBadge(props: MiningEntryProps) {
  const preset = props.useSessions(snapshot => snapshot.byId[props.sessionId]?.projectionValues?.agentPreset)
  if (preset !== 'security-mining') return null
  return <Tooltip label={`${props.t('dashboardEntry')} · ${props.t('miningV2Project')}`} portal>
    <button className={css.badge} aria-label={`${props.t('dashboardEntry')} · ${props.t('miningV2Project')}`}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}
      onClick={(event) => { event.stopPropagation(); props.openMiningProject(props.sessionId) }}>
      <IconShieldOutlineRegular size={14} />
    </button>
  </Tooltip>
}

/** Mining-v2 task entry in the native Session menu. */
export function MiningSessionMenu(props: MiningEntryProps & {
  useMenuOpenState(): readonly [boolean, (open: boolean) => void]
}) {
  const preset = props.useSessions(snapshot => snapshot.byId[props.sessionId]?.projectionValues?.agentPreset)
  const [, setOpen] = props.useMenuOpenState()
  const open = useCallback(() => {
    setOpen(false)
    props.openMiningProject(props.sessionId)
  }, [props.openMiningProject, props.sessionId, setOpen])
  if (preset !== 'security-mining') return null
  return <MenuItemButton onSelect={open}>{props.t('dashboardEntry')} · {props.t('miningV2Project')}</MenuItemButton>
}

/** Persistent association mark; opening it never starts or resumes an analysis.
 * @param props - row identity, shared directory and localized actions.
 * @returns association button, or nothing for an ordinary conversation. */
export function SecuritySessionBadge(props: Props) {
  const project = props.useDirectory(value => associatedProject(value, props.sessionId))
  if (!project) return null
  return <Tooltip label={`${props.t('dashboardEntry')} · ${project.project.title}`} portal>
    <button className={css.badge} aria-label={`${props.t('dashboardEntry')} · ${project.project.title}`}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}
      onClick={(event) => { event.stopPropagation(); props.openWorkbench(project.project.id, props.sessionId) }}>
      <IconShieldOutlineRegular size={14} />
    </button>
  </Tooltip>
}

/** Conversation navigation, available before the first message.
 * @param props - displayed conversation and shared directory.
 * @returns the task's chat/workbench navigation. */
export function SecurityConversationNavigation(props: Props) {
  const project = props.useDirectory(value => associatedProject(value, props.sessionId))
  if (!project) return null
  return <nav className={css.views} aria-label={props.t('analysisViews')}>
    <span>{project.project.title}</span><button aria-current="page">{props.t('analysisChat')}</button>
    <button onClick={() => { props.openWorkbench(project.project.id, props.sessionId) }}>{props.t('dashboardEntry')}</button>
  </nav>
}

/** Keyboard-accessible workbench entry in the native Session menu.
 * @param props - exact row identity and menu dismissal callback.
 * @returns a menu item for associated conversations. */
export function SecuritySessionMenu(props: Props & { useMenuOpenState(): readonly [boolean, (open: boolean) => void] }) {
  const project = props.useDirectory(value => associatedProject(value, props.sessionId))
  const [, setOpen] = props.useMenuOpenState()
  const { openWorkbench, sessionId } = props
  const projectId = project?.project.id
  const open = useCallback(() => {
    if (projectId === undefined) return
    setOpen(false)
    openWorkbench(projectId, sessionId)
  }, [projectId, sessionId, setOpen, openWorkbench])
  if (!project) return null
  return <MenuItemButton onSelect={open}>{props.t('dashboardEntry')}</MenuItemButton>
}
