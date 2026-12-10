/** Read-only interpretations, comparisons and the records they cite. @module */
import { useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { SavedObservations } from './CheckpointNotes.tsx'
import { citedDirection, judgmentReferences, judgmentStates, relativeRelation, type Judgment } from './investigation.ts'
import type { NS } from './locales.ts'
import css from './Dashboard.module.css'

const outcomes = { supports: 'judgmentSupports', contradicts: 'judgmentContradicts', inconclusive: 'inconclusive' } as const

/** Show the analyst's recorded comparison and its sources alongside the disposition.
 * @param props - selected judgment and localized labels.
 * @returns any recorded reason, comparison and excerpts.
 */
export function JudgmentDetails({ judgment, view, t }: PropsLocale<typeof NS> & { judgment: Judgment; view: WorkbenchView }) {
  const { comparison } = judgment
  const direction = citedDirection(view, judgment)
  return <>
    {judgment.reason && <><h4>{t(judgment.status === 'withdrawn' ? 'judgmentWithdrawal' : 'judgmentReason')}</h4><p>{judgment.reason}</p></>}
    {judgment.checkpoint && <p>{direction?.kind === 'checkpoint' ? direction.value.title : t('judgmentEarlierDirection')}
      {' · '}{new Date(judgment.checkpoint.updatedAt).toLocaleString()}</p>}
    {comparison && <>
      <h4>{t('judgmentComparison')}</h4>
      <dl className={css.comparison}>
        <dt>{t('judgmentCriterion')}</dt><dd>{comparison.criterion}</dd>
        <dt>{t('judgmentResult')}</dt><dd>{comparison.result}</dd>
        <dt>{t('judgmentInterpretation')}</dt><dd>{t(outcomes[comparison.outcome])}</dd>
      </dl>
    </>}
    <SavedObservations observations={judgment.observations} historical t={t} />
  </>
}

/** List judgments in project progress, including the current status of every referenced interpretation.
 * @param props - project records, optional evidence navigation and localized labels.
 * @returns an expandable list when the project contains judgments.
 */
export function JudgmentList({ view, openEvidence, t }: PropsLocale<typeof NS> & {
  view: WorkbenchView
  openEvidence?: ((id: string) => void) | undefined
}) {
  const [open, setOpen] = useState(false)
  const judgments = view.records.filter(item => item.kind === 'judgment')
  if (!judgments.length) return null
  const references = new Map<string, string>()
  if (open) for (const item of view.records) {
    if (item.kind === 'evidence') references.set('evidence:' + item.value.id, item.value.title)
    if (item.kind === 'judgment') references.set('judgment:' + item.value.id, t(judgmentStates[item.value.status]) + ' · ' + item.value.title)
  }
  return <details className={css.judgments} onToggle={(event) => { setOpen(event.currentTarget.open) }}>
    <summary>{t('judgments')}</summary>
    {open && judgments.map(({ value }) => <details key={value.id}>
      <summary>{t(judgmentStates[value.status])} · {value.title}</summary>
      <JudgmentDetails judgment={value} view={view} t={t} />
      {judgmentReferences(value).map((link) => {
        const key = link.kind + ':' + link.id
        const title = references.get(key)
        return <p key={link.relation + key}>{t(relativeRelation(link.relation, link.outgoing))} · {title && link.kind === 'evidence' && openEvidence
          ? <button onClick={() => { openEvidence(link.id) }}>{title}</button> : title ?? t('unavailableReference')}</p>
      })}
    </details>)}
  </details>
}
