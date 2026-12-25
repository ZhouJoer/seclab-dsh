/** Optional presentation for the current conversation. This plugin owns no Session state. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { ChatReturn } from './ChatReturn.tsx'
import { ConversationInfo } from './ConversationInfo.tsx'
import { DraftStatus } from './DraftStatus.tsx'
import { zh, en, ja, es, fr, de, ru, pt, type ContextKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Read-only conversation labels and navigation. */
    conversationContext: ContextKey
  }
}

const NS = 'conversationContext'
const TAB_ID = '@deepseek-ai/dsh-client-ui-sidebar-right/conversation-info'

/** Required client services. Sidebar and layout services bind independently. */
export const inject = ['slots', 'locale']

/**
 * Register the empty conversation hint, return row and read-only sidebar page.
 * @param ctx - browser plugin lifetime.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'conversation context: labels')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.hero.status', () => ctx.slots.register({
    name: 'conversation.hero.status', id: 'conversation-context', locale: NS, label: () => t('placeholder.reserved'),
  }, DraftStatus))
  ctx.inject(['layout'], (scope) => {
    scope.slots.inject('sidebar.panellist.after', () => scope.slots.register({
      name: 'sidebar.panellist.after', id: 'conversation-context', locale: NS,
      inject: () => ({ returnToChat: () => { scope.layout.selectPanel(null) } }),
    }, ChatReturn))
  })
  ctx.inject(['sidebarRightTabs'], (scope) => {
    scope.effect(() => scope.sidebarRightTabs.register({
      id: TAB_ID, kind: 'conversation-info', priority: 'builtin',
      title: () => t('conversation.title'), initialForReservedSession: true, collapseOnNarrowEntry: true,
    }), 'conversation context: information tab')
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS,
    }, ConversationInfo))
    scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
      name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS,
    }, ({ t }) => t('conversation.title')))
  })
}
