/** Visible only for unsent content in the blank conversation's composer. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './DraftStatus.module.css'

/**
 * @param props - Session and input selectors for the current conversation.
 * @returns the draft marker while text or attachments await submission.
 */
export function DraftStatus({ useSession, useInput, t }:
  Pick<PropsRuntime<'conversation.hero.status'>, 'useSession' | 'useInput'> & PropsLocale<'conversationContext'>) {
  const ready = useSession(s => s.openState === 'open' && s.pendingSubmissions.length === 0)
  const hasDraft = useInput(input => (input.phase === 'plain' || input.phase === 'claimed')
    && (input.draft.trim() !== '' || input.attachmentIds.length > 0))
  return ready && hasDraft ? <span className={css.draftLabel} role="status">{t('input.draft')}</span> : null
}
