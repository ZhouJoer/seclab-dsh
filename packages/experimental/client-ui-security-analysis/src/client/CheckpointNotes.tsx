/** Saved excerpts and the scope assigned to them by the checkpoint author. @module */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SecurityActivityBrief, SecurityRecord, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'

type Checkpoint = Extract<SecurityRecord, { kind: 'checkpoint' }>['value']
type Observation = NonNullable<Checkpoint['observations']>[number]

function observationKey(note: Observation) {
  return JSON.stringify([note.sessionId, note.callId, note.resultSeq, note.quote, note.scope, note.unknown])
}

function ObservationText({ note, historical, t }: PropsLocale<typeof NS> & { note: Observation; historical?: boolean }) {
  return <>
    <blockquote>{note.quote}</blockquote>
    <dl><dt>{t('checkpointScope')}</dt><dd>{note.scope}</dd>
      <dt>{t(historical ? 'checkpointUnknownThen' : 'checkpointUnknown')}</dt><dd>{note.unknown}</dd></dl>
    <details><summary>{t('checkpointSource')} #{note.resultSeq}</summary>
      <code>{note.sessionId} / {note.callId}</code></details>
  </>
}

/** Present source excerpts shared by checkpoint notes and judgments.
 * @param props - saved observations and the labels appropriate to their recording time.
 * @returns the observation disclosure when excerpts are present.
 */
export function SavedObservations({ observations, historical = false, t }: PropsLocale<typeof NS> & {
  observations: Checkpoint['observations']
  historical?: boolean
}) {
  if (!observations?.length) return null
  return <details className={css.checkpointNotes}>
    <summary>{t('checkpointObservations')}</summary>
    <ul>{observations.map((note, index) => <li key={index}>
      <ObservationText note={note} historical={historical} t={t} />
    </li>)}</ul>
  </details>
}

/** Display the project's saved revisions when they add information to its current checkpoint notes.
 * @param props - committed project history, current checkpoints and localized labels.
 * @returns a collapsed disclosure for revisions with distinct observations or omitted entries.
 */
export function ObservationHistory({ history, checkpoints, t }: PropsLocale<typeof NS> & {
  history: WorkbenchView['observationHistory']
  checkpoints: Checkpoint[]
}) {
  if (!history?.observations.length) return null
  const byId = new Map(checkpoints.map(checkpoint => [checkpoint.id, checkpoint]))
  const entries = history.observations.map(entry => ({ ...entry, key: observationKey(entry.observation) }))
  if (!history.omitted && entries.every(entry =>
    byId.get(entry.checkpointId)?.observations?.some(note => observationKey(note) === entry.key))) return null
  return <details className={css.checkpointNotes}>
    <summary>{t('checkpointHistory')}</summary>
    {history.omitted && <p className={css.muted}>{t('checkpointHistorySample')}</p>}
    <ul>{entries.map(entry => <li key={entry.key}>
      <span className={css.briefLabel}>{t('revision')} {entry.revision} · {byId.get(entry.checkpointId)?.title ?? entry.checkpointId}</span>
      <ObservationText note={entry.observation} historical t={t} />
    </li>)}</ul>
  </details>
}

/** Show the saved excerpts verbatim and keep a later closing note distinct from the recorded summary.
 * @param props - saved checkpoint fields, optional closing brief and localized labels.
 * @returns read-only observations and any later closing text.
 */
export function CheckpointNotes({ checkpoint, brief, t }: PropsLocale<typeof NS> & {
  checkpoint: Pick<Checkpoint, 'observations' | 'updatedAt' | 'summary' | 'title'>
  brief: SecurityActivityBrief | undefined
}) {
  const closing = brief && brief.updatedAt > checkpoint.updatedAt ? brief.text.trim() : ''
  const hasClosing = closing && closing !== checkpoint.summary.trim() && closing !== checkpoint.title.trim()
  return <>
    <SavedObservations observations={checkpoint.observations} t={t} />
    {hasClosing && <div className={css.brief}><span className={css.briefLabel}>{t('checkpointClosing')}</span><p>{closing}</p></div>}
  </>
}
