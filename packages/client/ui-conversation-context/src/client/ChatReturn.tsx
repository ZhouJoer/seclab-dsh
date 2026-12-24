/** Return to the visible conversation without reopening a Session. */
import { useEffect, useState } from 'react'
import { IconChevronLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

type ChatReturnProps = PropsRuntime<'sidebar.panellist.after'> & PropsLocale<'conversationContext'> & {
  returnToChat(): void
}

/**
 * @param props - panel row styles and the current Session reader.
 * @returns a button while the original conversation is still selected.
 */
export function ChatReturn({ wide, rowClass, glyphClass, titleClass, useSessions, usePanelInfo, returnToChat, t }: ChatReturnProps) {
  const label = t('panels.backToChat')
  const inPanel = usePanelInfo(info => info.activePanelId !== null)
  const current = useSessions(list => list.ids.find(id => (list.byId[id]?.retainedBy.mainView ?? 0) > 0))
  const [origin, setOrigin] = useState(inPanel ? undefined : current)
  useEffect(() => {
    if (!inPanel) setOrigin(current)
    else if (current !== origin) setOrigin(undefined)
  }, [current, inPanel, origin])
  if (!inPanel || origin === undefined || current !== origin) return null
  return (
    <Tooltip label={label} delayMs={500} disabled={wide}>
      <button type="button" className={rowClass} aria-label={label} onClick={returnToChat}>
        <span className={glyphClass} aria-hidden="true"><IconChevronLeftOutlineRegular size={wide ? 16 : 18} /></span>
        {wide && <span className={titleClass}>{label}</span>}
      </button>
    </Tooltip>
  )
}
