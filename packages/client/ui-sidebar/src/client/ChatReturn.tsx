/** Return to the conversation that was visible before a global panel opened. */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { IconChevronLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarRootComponentProps } from './contract/slots.ts'
import css from './SidebarRoot.module.css'

type ChatReturnProps = Pick<SidebarRootComponentProps, 'useSessions' | 'selectPanel'> & {
  inPanel: boolean
  wide: boolean
  label: string
}

/**
 * @param props - navigation state, current Session reader and localized label.
 * @returns the return button while the original conversation is still selected.
 */
export function ChatReturn({ inPanel, wide, label, useSessions, selectPanel }: ChatReturnProps) {
  const current = useSessions(list => list.ids.find(id => (list.byId[id]?.retainedBy.mainView ?? 0) > 0))
  const [origin, setOrigin] = useState(inPanel ? undefined : current)
  useEffect(() => {
    if (!inPanel) setOrigin(current)
    else if (current !== origin) setOrigin(undefined)
  }, [current, inPanel, origin])
  if (!inPanel || origin === undefined || current !== origin) return null
  return (
    <Tooltip label={label} delayMs={500} disabled={wide}>
      <button type="button" className={css.panelRow} aria-label={label} onClick={() => { selectPanel(null) }}>
        <span className={css.panelGlyph} aria-hidden="true"><IconChevronLeftOutlineRegular size={wide ? 16 : 18} /></span>
        {wide && <span className={clsx(css.panelTitle, css.wide)}>{label}</span>}
      </button>
    </Tooltip>
  )
}
