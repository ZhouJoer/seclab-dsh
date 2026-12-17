/** Shared menu for plugin-contributed conversation creation modes. @module */
import { useCallback, useState } from 'react'
import { Menu, MenuItemButton, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Render the creation menu beside the ordinary one-click new-chat button.
 * @param props - native creation action and contributed menu entries.
 * @returns a portalled, keyboard-accessible creation menu. */
export function NewSessionOptions(props: FactoryComponentPropsOf<'sidebar.new.options'>) {
  const { startSession } = props
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  const toggle = useCallback(() => { setOpen(value => !value) }, [])
  const start = useCallback(() => {
    close()
    startSession()
  }, [close, startSession])
  return <Menu open={open} onClose={close} portal anchor={
    <button className={props.className} aria-label={props.t('session.new.options')} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
      <IconChevronDownOutlineRegular size={14} />
    </button>
  }>
    <MenuItemButton onSelect={start}>{props.t('session.new')}</MenuItemButton>
    {props.renderSlot('sidebar.new.item', { close })}
  </Menu>
}
