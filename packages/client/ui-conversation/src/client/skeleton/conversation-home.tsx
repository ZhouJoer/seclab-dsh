/** Session-owned hints and draft status for the conversation home. */
import type { ConversationContentProps, InputZone } from '../contract/slots.ts'
import css from './conversation-home.module.css'

function hasDraft({ session, input }: InputZone): boolean {
  return session.openState === 'open' && session.pendingSubmissions.length === 0
    && (input.phase === 'plain' || input.phase === 'claimed')
    && (input.draft.trim() !== '' || input.attachmentIds.length > 0)
}

/**
 * @param props - active conversation occurrence and catalog readers.
 * @param zone - the current Session and composer snapshot, if available.
 * @returns headline visibility, a draft label and the hint before workspace and blocking overrides.
 */
export function useConversationHome(
  { sessionId, hero, variant, headline, useSessions, t }: Pick<ConversationContentProps,
    'sessionId' | 'hero' | 'variant' | 'headline' | 'useSessions' | 't'>,
  zone: InputZone | undefined,
) {
  const hint = useSessions(s => sessionId === undefined ? undefined : s.byId[sessionId]?.composerPlaceholder)
  const reserved = useSessions(s => sessionId !== undefined && s.byId[sessionId]?.reserved === true)
  const reservedHome = hero && variant === 'main' && reserved
  const showDraft = reservedHome && zone !== undefined && hasDraft(zone)
  return {
    showHeadline: hero && (!reservedHome || headline !== undefined),
    placeholder: hint || (hero ? t(reservedHome ? 'placeholder.reserved' : 'placeholder.hero') : undefined),
    draftLabel: showDraft ? <span className={css.draftLabel} role="status">{t('input.draft')}</span> : null,
  }
}
