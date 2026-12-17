/** Optional subagent, tool-statistics and terminal pages for the bottom workbench. @module */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionReference, SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TerminalCloseFailure } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-terminal/client'
import { Button, IconPlusOutlineRegular, IconStopFillRegular, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useCallback, useState, type ComponentProps } from 'react'
import { createTerminalDock, type DockState } from './terminal-dock.ts'
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-experimental-research-workbench/client'
import type {} from '@deepseek-ai/dsh-subagent/client'
import { toolStatistics, type ToolStatistics } from './tool-stats.ts'
import { documentPreview } from './preview.ts'
import { en, zh } from './locales.ts'
import css from './runtime.module.css'

type Panel = 'agents' | 'tools' | 'terminal'
interface RuntimeState {
  sessionId: SessionId | undefined
  session: SessionReference | undefined
  tools: ToolStatistics[]
}
interface Injected {
  panel: Panel
  hooks: {
    runtime: ObservableSnapshot<RuntimeState>
    dock: ObservableSnapshot<DockState>
    sessions: ObservableSnapshot<SessionListState>
    closeFailures: ObservableSnapshot<readonly TerminalCloseFailure[]>
  }
  open: (id: SessionId) => void
  moveTerminal: (key: string, floating: boolean) => void
  renameTerminal: (key: string, title: string) => void
  createTerminal: () => void
  selectTerminal: (key: string) => void
  closeTerminal: (key: string) => void
  retryClose: (id: TerminalCloseFailure['id']) => void
}
type Props = PropsRuntime<'research.panel'> & PropsLocale<'research-runtime'> & PropsRenderFactories & InjectFace<Injected>

function RowButton<Id>({ targetId, action, ...props }: Pick<ComponentProps<typeof Button>, 'children' | 'variant' | 'className' | 'icon'>
  & { targetId: Id; action: (id: Id) => void }) {
  const handleClick = useCallback(() => { action(targetId) }, [action, targetId])
  return <Button {...props} size="sm" onClick={handleClick} />
}

function Page(props: Props) {
  const state = props.useRuntime(value => value)
  const sessions = props.useSessions(value => value)
  const failures = props.useCloseFailures(value => value)
  const dock = props.useDock(value => value)
  const [editing, edit] = useState('')
  const { moveTerminal } = props
  const toSidebar = useCallback((key: string) => { moveTerminal(key, false) }, [moveTerminal])
  const floatTerminal = useCallback((key: string) => { moveTerminal(key, true) }, [moveTerminal])
  const terminals = dock.sessionId === state.sessionId ? dock.items : []
  const terminal = terminals.find(tab => tab.key === dock.active && !tab.sidebar)
  const external = terminals.filter(tab => tab.sidebar)
  const [firstTab, ...otherTabs] = terminals.filter(tab => !tab.sidebar).map((tab, index) => ({
    value: tab.key,
    label: <span className={css.tabLabel} title={tab.info?.title}>{[
      tab.info?.origin === 'agent' && (tab.info.control === 'agent' ? props.t('agent') : props.t('takenOver')),
      tab.info?.title || (props.t('terminal') + ' ' + String(index + 1)), tab.info?.state === 'exited' && props.t('exited'),
    ].filter(Boolean).join(' · ')}</span>,
    id: 'research-tab-' + tab.key, panelId: 'research-panel-' + tab.key,
  }))
  if (!state.sessionId) return <div className={css.empty}>{props.t('noSession')}</div>
  if (props.panel === 'terminal') return <section className={css.terminal}>
    <div className={css.toolbar}>
      {(firstTab || external.length > 0) && <div className={css.terminalTabs}>
        {firstTab && terminal && <SegmentedTabs items={[firstTab, ...otherTabs]} value={terminal.key}
          onChange={props.selectTerminal} label={props.t('terminal')} />}
        {external.map(tab => <RowButton key={tab.key} variant="outline" targetId={tab.key} action={props.selectTerminal}>
          <span className={css.tabLabel} title={tab.info?.title}>{[
            props.t('toBottom'), tab.info?.control === 'agent' && props.t('agent'), tab.info?.title,
          ].filter(Boolean).join(' · ')}</span>
        </RowButton>)}
      </div>}
      <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular size={14} />}
        onClick={props.createTerminal}>{props.t('newTerminal')}</Button>
      {terminal?.info && <>
        {editing === terminal.key
          ? <input className={css.rename} aria-label={props.t('rename')} autoFocus defaultValue={terminal.info.title} maxLength={120}
            onBlur={(event) => {
              if (event.currentTarget.value.trim()) props.renameTerminal(terminal.key, event.currentTarget.value)
              edit('')
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') event.currentTarget.value = ''
              if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur()
            }} />
          : <RowButton targetId={terminal.key} action={edit}>{props.t('rename')}</RowButton>}
        <RowButton targetId={terminal.key} action={toSidebar}>{props.t('toSidebar')}</RowButton>
        <RowButton targetId={terminal.key} action={floatTerminal}>{props.t('float')}</RowButton>
      </>}
      {terminal && <RowButton className={css.endTerminal} icon={<IconStopFillRegular size={12} />}
        targetId={terminal.key} action={props.closeTerminal}>{props.t('closeTerminal')}</RowButton>}
    </div>
    {failures.map(failure => <p role="alert" key={failure.id}>{props.t('closeFailed')} {failure.title}
      <RowButton targetId={failure.id} action={props.retryClose}>{props.t('retry')}</RowButton>
    </p>)}
    {terminal && state.session ? <div key={terminal.key} className={css.terminalViewport} role="tabpanel"
      id={`research-panel-${terminal.key}`} aria-labelledby={`research-tab-${terminal.key}`}>
      {props.renderFactorySlot('terminal.viewport', { contentId: terminal.key, visible: true, onNew: props.createTerminal })}
    </div> : <div className={css.empty}>{props.t(external.length ? 'moveHelp' : 'terminalHelp')}</div>}
  </section>
  if (props.panel === 'tools') return <section className={css.page}>
    <p className={css.description}>{props.t('toolsHelp')}</p>
    {state.tools.length ? <table aria-label={props.t('tools')}><thead><tr>{(['tool', 'calls', 'completed', 'failed', 'active', 'averageDuration'] as const)
      .map(key => <th scope="col" key={key}>{props.t(key)}</th>)}</tr></thead><tbody>{state.tools.map(row => <tr key={row.tool}>
      <th scope="row">{row.tool || props.t('unnamedTool')}</th><td>{row.calls}</td><td>{row.completed}</td>
      <td>{row.failed}</td><td>{row.active}</td>
      <td>{row.averageDuration === undefined ? '—' : props.t('elapsed', { value: String(row.averageDuration) })}</td>
    </tr>)}</tbody></table> : <div className={css.empty}>{props.t('empty')}</div>}
  </section>
  const children = sessions.projectionsBySession[state.sessionId]?.values.subagentCatalog ?? []
  const rows = children.map(child => ({ id: child.id,
    title: child.label ?? sessions.byId[child.id]?.displayTitle ?? child.id }))
  return <section className={css.page}>
    <p className={css.description}>{props.t('agentHelp')}</p>
    {rows.length ? rows.map(row => <div className={css.row} key={row.id}>
      <span className={css.dot} />
      <span className={css.rowTitle}>{row.title}</span>
      <span className={css.status}>{props.t('recorded')}</span>
      <RowButton targetId={row.id} action={props.open}>{props.t('open')}</RowButton>
    </div>) : <div className={css.empty}>{props.t('empty')}</div>}
  </section>
}

/** Required services are supplied by the generic Web composition. */
export const inject = ['researchWorkbench', 'slots', 'locale', 'uiSession', 'sessions', 'uiConversation', 'uiWorkspace', 'webTerminals', 'sidebarRight']
declare module '@deepseek-ai/dsh-api-session-controller/client' { interface SessionReferenceSourceMap { researchRuntime: unknown } }

/** Contribute optional bottom pages and own their retained conversation and terminal views.
 * @param ctx - framework services, without a security or Git dependency. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('research-runtime', { en, zh }))
  ctx.inject(['sidebarRight', 'documentPreviews'], (scoped) => {
    scoped.effect(() => scoped.researchWorkbench.registerPreview(documentPreview(scoped.sidebarRight,
      () => ({ width: window.innerWidth, height: window.innerHeight }))))
  })
  const dock = createTerminalDock(ctx)
  const state = createSnapshotStore<RuntimeState>({ sessionId: undefined, session: undefined, tools: [] })
  let reference: SessionReference | undefined
  let unwatch: () => void = () => {}
  const update = () => {
    const key = ctx.uiSession.adapter.current.getSnapshot().key
    if (key === reference?.sessionId) return
    unwatch()
    reference?.release()
    reference = key ? ctx.sessions.retain(SessionId(key), { source: 'researchRuntime' }) : undefined
    state.set({ ...state.getSnapshot(), sessionId: reference?.sessionId, session: reference, tools: [] })
    dock.follow(reference?.sessionId)
    if (!reference) return
    const chat = ctx.uiConversation.binding(reference.binding).target('chat')
    const refresh = () =>{  state.set({ ...state.getSnapshot(), tools: toolStatistics(chat.getSnapshot()) }) }
    unwatch = chat.subscribe(refresh)
    refresh()
  }
  ctx.effect(() => {
    const unsubscribe = ctx.uiSession.adapter.current.subscribe(update)
    update()
    return () => { unsubscribe(); unwatch(); reference?.release() }
  })
  for (const panel of ['agents', 'tools', 'terminal'] as const) {
    ctx.effect(() => ctx.researchWorkbench.registerPanel({ id: panel, title: () => ctx.locale.bind('research-runtime')(panel) }))
    ctx.slots.inject('research.panel', () => ctx.slots.register({ name: 'research.panel', key: panel, locale: 'research-runtime',
      inject: (): Injected => ({ panel,
        hooks: { runtime: state, dock: dock.state, sessions: ctx.sessions.list, closeFailures: ctx.webTerminals.closeFailures },
        open: (id) =>{  ctx.uiWorkspace.openSession(id) },
        createTerminal: dock.create, closeTerminal: dock.close, renameTerminal: dock.rename, moveTerminal: dock.move,
        retryClose: (id) => { ctx.webTerminals.retryClose(id) },
        selectTerminal: dock.select,
      }),
    }, Page))
  }
}
