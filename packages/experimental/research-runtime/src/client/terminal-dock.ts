/** Project the native roster into the research panel. Only layout keys live in browser storage. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { WebTerminalInfo } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-terminal/client'
import type {} from '@deepseek-ai/dsh-experimental-research-workbench/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'

const storageKey = 'dsh.research.terminal-layout.v1'
interface Tab { sessionId: SessionId; tabId: string; contentId: string }
interface Layout { tabs: Tab[]; active: Map<SessionId, string> }
interface Item { key: string; info?: WebTerminalInfo; sidebar: boolean }
/** Terminals in the selected conversation and the active bottom tab, if any. */
export interface DockState { sessionId?: SessionId; items: Item[]; active?: string }

interface TerminalDock {
  state: SnapshotStore<DockState>
  follow: (id: SessionId | undefined) => void
  select: (key: string) => void
  move: (key: string, floating: boolean) => void
  create: () => void
  close: (key: string) => void
  rename: (key: string, title: string) => void
}

function restore(ctx: Context): Layout {
  const tabs: Tab[] = []
  const active = new Map<SessionId, string>()
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(data)) for (const row of data) {
      if (!Array.isArray(row)) continue
      const fields: readonly unknown[] = row
      const [session, key, selected] = fields
      if (typeof session !== 'string' || !session || typeof key !== 'string' || !/^research:[\da-f-]{36}$/iu.test(key)) continue
      const sessionId = SessionId(session)
      if (tabs.some(tab => tab.tabId === key) || !ctx.webTerminals.boundTerminal(sessionId, key)) continue
      tabs.push({ sessionId, tabId: key, contentId: key })
      if (selected === true) active.set(sessionId, key)
    }
  } catch { /* Storage can be blocked by the browser. */ }
  return { tabs, active }
}

/** Register the optional Agent destination and follow the active conversation.
 * @param ctx - research runtime lifetime.
 * @returns Observable layout and user commands. */
export function createTerminalDock(ctx: Context): TerminalDock {
  const service = ctx.webTerminals
  const sidebar = ctx.sidebarRight
  const owner = {}
  const { tabs, active } = restore(ctx)
  const state = createSnapshotStore<DockState>({ items: [] })
  let session: SessionId | undefined
  let roster: readonly WebTerminalInfo[] = []
  let unwatch = () => {}
  const lookup = (tab: Tab) => service.boundTerminal(tab.sessionId, tab.contentId)
  const rightTabs = (id: SessionId) => sidebar.tabsIn(id).filter(tab => tab.kind === 'terminal')
  function publish() {
    if (!session) { state.set({ items: [] }); return }
    const id = session
    const items: Item[] = tabs.filter(tab => tab.sessionId === id).map((tab) => {
      const info = roster.find(entry => entry.id === lookup(tab))
      return { key: tab.tabId, sidebar: false, ...(info && { info }) }
    })
    for (const tab of rightTabs(id)) {
      const bound = service.boundTerminal(id, tab.contentId)
      const info = roster.find(entry => entry.id === bound)
      if (info && !items.some(item => item.info?.id === bound)) items.push({ key: tab.id, info, sidebar: true })
    }
    const current = items.find(item => !item.sidebar && item.key === active.get(id)) ?? items.find(item => !item.sidebar)
    state.set({ sessionId: id, items, ...(current && { active: current.key }) })
  }
  function save() {
    service.retainTabs([...tabs], owner)
    try {
      const layout = tabs.map(tab => [tab.sessionId, tab.tabId, active.get(tab.sessionId) === tab.tabId])
      sessionStorage.setItem(storageKey, JSON.stringify(layout))
    } catch { /* Continue with the in-memory layout. */ }
    publish()
  }
  function add(id: SessionId, info?: WebTerminalInfo) {
    const key = 'research:' + randomUUID()
    if (info) service.bind(id, key, info.id)
    else service.view(id, key, key)
    tabs.push({ sessionId: id, tabId: key, contentId: key })
    active.set(id, key)
    save()
    return key
  }
  function remove(tab: Tab, end: boolean) {
    if (end) service.close(tab.sessionId, tab.tabId, tab.contentId)
    else service.releaseView(tab.sessionId, tab.tabId, tab.contentId)
    tabs.splice(tabs.indexOf(tab), 1)
    if (active.get(tab.sessionId) === tab.tabId) active.delete(tab.sessionId)
    save()
  }
  ctx.on('terminal/open-agent', (id, info) => {
    if (ctx.uiSession.adapter.current.getSnapshot().key !== id) return
    add(id, info)
    ctx.researchWorkbench.showPanel('terminal')
    return true as const
  })
  function follow(id: SessionId | undefined) {
    if (session === id) return
    unwatch()
    session = id
    roster = []
    publish()
    if (!id) return
    unwatch = service.watch(id, (entries) => {
      if (session !== id) return
      const previous = roster
      roster = entries
      for (const tab of tabs.filter(item => item.sessionId === id)) {
        const bound = lookup(tab)
        if (previous.some(info => info.id === bound) && !entries.some(info => info.id === bound)) remove(tab, false)
      }
      publish()
    })
  }
  ctx.effect(() => {
    service.retainTabs([...tabs], owner)
    const dispose = sidebar.openTabs.subscribe(publish)
    return () => { dispose(); unwatch(); service.retainTabs([], owner) }
  })
  const currentTab = (key: string) => tabs.find(tab => tab.sessionId === session && tab.tabId === key)
  function select(key: string) {
    const id = session
    if (!id) return
    if (currentTab(key)) { active.set(id, key); save(); return }
    const source = rightTabs(id).find(tab => tab.id === key)
    if (!source || sidebar.mounted.getSnapshot() !== id) return
    const info = roster.find(entry => entry.id === service.boundTerminal(id, source.contentId))
    if (!info) return
    const next = add(id, info)
    sidebar.closeIn(id, source.id)
    const destination = currentTab(next)
    if (destination && rightTabs(id).some(tab => tab.id === source.id)) remove(destination, false)
    else publish()
  }
  function move(key: string, floating: boolean) {
    const tab = currentTab(key)
    if (!tab || sidebar.mounted.getSnapshot() !== tab.sessionId) return
    const id = tab.sessionId
    const terminalId = lookup(tab)
    if (!terminalId || !roster.some(info => info.id === terminalId)) return
    const before = new Set(rightTabs(id).map(item => item.id))
    sidebar.openTabIn(id, 'terminal', { params: { terminalId } })
    const created = rightTabs(id).find(item => !before.has(item.id))
    if (!created) return
    service.bind(id, created.contentId, terminalId)
    remove(tab, false)
    if (floating) sidebar.float(created.id)
  }
  return {
    state, follow, select, move,
    create() { if (session) add(session) },
    close(key: string) { const tab = currentTab(key); if (tab) remove(tab, true) },
    rename(key: string, title: string) {
      const tab = currentTab(key)
      if (tab && title.trim()) void service.view(tab.sessionId, key, key).rename(title.trim())
    },
  }
}
