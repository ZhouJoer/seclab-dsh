// @vitest-environment jsdom
/** The optional surface owns layout only. Tests share bindings across simulated reloads. */
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { WebTerminalId, WebTerminalInfo } from '@deepseek-ai/dsh-api-terminal-controller/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, expect, it, vi } from 'vitest'
import { createTerminalDock } from '../src/client/terminal-dock.ts'

const session = SessionId('dock-test')
const info: WebTerminalInfo = {
  id: 'host-id' as WebTerminalId, title: 'Build', origin: 'agent', control: 'agent', state: 'running',
  cwd: '/work', shell: { path: '/bin/sh', name: 'sh', args: [] }, cols: 80, rows: 24, exitCode: null,
}
afterEach(() => { sessionStorage.clear() })

function fixture(bindings = new Map<string, WebTerminalId>()) {
  const ctx = new Context()
  const showPanel = vi.fn()
  const close = vi.fn()
  const view = vi.fn()
  const releaseView = vi.fn()
  let receive = (_items: readonly WebTerminalInfo[]) => {}
  ctx.provide('uiSession', { adapter: { current: createSnapshotStore({ key: session }) } } as never)
  ctx.provide('researchWorkbench', { showPanel } as never)
  ctx.provide('sidebarRight', { tabsIn: () => [], openTabs: createSnapshotStore([]) } as never)
  ctx.provide('webTerminals', {
    watch: (_id: SessionId, listener: typeof receive) => { receive = listener; return () => {} },
    retainTabs: vi.fn(), view, close, releaseView,
    bind: (_id: SessionId, key: string, value: WebTerminalId) => bindings.set(key, value),
    boundTerminal: (_id: SessionId, key: string) => bindings.get(key),
  } as never)
  const dock = createTerminalDock(ctx)
  dock.follow(session)
  return { ctx, dock, bindings, showPanel, close, releaseView, view, receive: (items: readonly WebTerminalInfo[]) => { receive(items) } }
}

it('routes the displayed Agent only, projects takeover, and drops an ended process without closing it again', async () => {
  const h = fixture()
  try {
    expect(h.ctx.bail('terminal/open-agent', SessionId('other'), info)).toBeUndefined()
    expect(h.ctx.bail('terminal/open-agent', session, info)).toBe(true)
    expect(h.showPanel).toHaveBeenCalledExactlyOnceWith('terminal')
    h.receive([info])
    const key = h.dock.state.getSnapshot().active!
    expect(h.bindings.get(key)).toBe(info.id)
    h.receive([{ ...info, control: 'user' }])
    expect(h.dock.state.getSnapshot().items[0]?.info?.control).toBe('user')
    h.receive([])
    expect(h.releaseView).toHaveBeenCalledExactlyOnceWith(session, key, key)
    expect(h.close).not.toHaveBeenCalled()
    expect(h.dock.state.getSnapshot().items).toEqual([])
  } finally { await h.ctx.fiber.dispose() }
})

it('restores the same binding on reload without allocating a shell and scopes actions to the current Session', async () => {
  const h = fixture()
  h.ctx.bail('terminal/open-agent', session, info)
  const key = h.dock.state.getSnapshot().active!
  await h.ctx.fiber.dispose()
  const next = fixture(h.bindings)
  try {
    next.receive([info])
    expect(next.dock.state.getSnapshot().active).toBe(key)
    expect(next.view).not.toHaveBeenCalled()
    next.dock.follow(SessionId('other'))
    next.dock.close(key)
    expect(next.close).not.toHaveBeenCalled()
    next.dock.follow(session)
    next.dock.close(key)
    expect(next.close).toHaveBeenCalledExactlyOnceWith(session, key, key)
  } finally { await next.ctx.fiber.dispose() }
})
