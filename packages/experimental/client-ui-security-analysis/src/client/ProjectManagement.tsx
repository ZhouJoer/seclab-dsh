/** Project labels and operator task management. @module */
import { useCallback, useState } from 'react'
import { ProjectDeletion } from './ProjectDeletion.tsx'
import type { ModuleSelection, TaskContext } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './Workbench.module.css'
/** Operator actions; archive preserves records and purge permanently removes them. */
export type ProjectAction = { kind: 'rename'; title: string } | { kind: 'archive' } | { kind: 'restore' } | { kind: 'purge' }
  | { kind: 'task-context'; taskContext: TaskContext | null }
/** Revision-checked project edits from the dashboard and settings panel. */
export type ProjectUpdate = ProjectAction | { kind: 'unseal'; unsealed: boolean } | { kind: 'modules'; selection: ModuleSelection }
/** Keep native option labels within the selection control.
 * @param title - complete project name retained in its tooltip.
 * @param id - stable identity distinguishing shortened labels.
 * @returns compact display label. */
export function projectLabel(title: string, id: string): string {
  return title.length <= 48 ? title : title.slice(0, 40) + '… · ' + id.slice(-6)
}
/** Render rename, reversible deletion and permanent deletion confirmation.
 * @param props - selected project and authenticated management action.
 * @returns project controls. */
export function ProjectManagement(props: PropsLocale<typeof NS> & {
  title: string
  archived?: boolean | undefined
  disabled: boolean
  expanded?: boolean
  manage: (action: ProjectAction) => Promise<boolean>
}) {
  const { t, manage } = props
  const purge = useCallback(() => manage({ kind: 'purge' }), [manage])
  const archive = useCallback(() => manage({ kind: 'archive' }), [manage])
  const [title, setTitle] = useState(props.title)
  return <details className={css.secondaryDetails} open={props.expanded}><summary>{t('manageProject')}</summary>
    <div className={css.form}><label className={css.field}>{t('projectName')}<input value={title} disabled={props.disabled} onChange={(event) => { setTitle(event.target.value) }} /></label>
      <button disabled={props.disabled || !title.trim() || title.trim() === props.title} onClick={() => void manage({ kind: 'rename', title: title.trim() })}>{t('renameProject')}</button>
      {props.archived ? <><p>{t('restoreProjectHint')}</p><button disabled={props.disabled} onClick={() => void manage({ kind: 'restore' })}>{t('restoreProject')}</button>
        <ProjectDeletion t={t} title={props.title} disabled={props.disabled} permanent remove={purge} /></>
        : <ProjectDeletion t={t} title={props.title} disabled={props.disabled} remove={archive} />}
    </div>
  </details>
}
