/** Mining task form: a source directory analyzed in place, plus an optional fix reference and scope note. @module */
import { useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { ModuleSelection } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { AnalysisStartProps } from './AnalysisStart.tsx'
import css from './Workbench.module.css'

/** Mining form controls beyond the general analysis start flow. */
export interface MiningStartProps extends AnalysisStartProps {
  /** Start with the form expanded; the conversation workbench keeps it collapsed. */
  defaultOpen?: boolean | undefined
}

/**
 * Compose the mining objective from the submitted source directory and optional leads.
 * The objective carries the acceptance criterion and the standing constraints the way the
 * headless benchmark prompt does; the mining method supplied by the task's module owns how to mine.
 * @param t - localized copy.
 * @param fields - source path, fix reference, build hint and scope note.
 * @returns the objective text sent as the first task message.
 */
export function draftMiningObjective(t: AnalysisStartProps['t'], fields: { sourcePath: string; fixReference: string; buildHint: string; scopeNote: string }): string {
  const lines = [t('miningObjectiveIntro')]
  if (fields.sourcePath.trim()) lines.push(`${t('miningObjectiveSource')} ${fields.sourcePath.trim()}`)
  if (fields.fixReference.trim()) lines.push(`${t('miningObjectiveFix')} ${fields.fixReference.trim()}`)
  if (fields.buildHint.trim()) lines.push(`${t('miningObjectiveBuildHint')} ${fields.buildHint.trim()}`)
  if (fields.scopeNote.trim()) lines.push(`${t('miningObjectiveScope')} ${fields.scopeNote.trim()}`)
  lines.push(t('miningObjectivePlan'), t('miningObjectiveSuccess'), t('miningObjectiveConstraints'))
  return lines.join('\n')
}

/** The mining method is this task's module; it supplies how to mine so the objective need not. */
export const MINING_MODULE_SELECTION: ModuleSelection = { mode: 'manual', modules: ['mining'], reason: '' }

/** UI preflight only; the mining provider's host-side path check stays authoritative. */
function insideRoot(path: string, root: string): boolean {
  const normalize = (value: string) => {
    const forward = value.replaceAll('\\', '/')
    const cased = forward.length > 1 && forward[1] === ':' ? forward.charAt(0).toLowerCase() + forward.slice(1) : forward
    return cased.replace(/\/+$/u, '')
  }
  const target = normalize(path)
  const base = normalize(root)
  return target === base || target.startsWith(base + '/')
}

/**
 * Render the mining form with one required field.
 * @param props - localized copy, configured environments and the same authenticated task actions the general form uses.
 * @returns mining task submission form. */
export function MiningStart(props: MiningStartProps) {
  const { t } = props
  const [sourcePath, setSourcePath] = useState('')
  const [fixReference, setFixReference] = useState('')
  const [buildHint, setBuildHint] = useState('')
  const [scopeNote, setScopeNote] = useState('')
  const [open, setOpen] = useState(props.defaultOpen === true)
  const [prepared, setPrepared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const moduleSelection = MINING_MODULE_SELECTION
  const attempt = useRef<{ payload: string; operationId: string } | undefined>(undefined)
  const dockerish = props.environments.find(item => item.id === 'mining' && item.kind === 'docker')
    ?? props.environments.find(item => item.kind === 'docker')
  const environmentId = dockerish?.id ?? ''
  const environmentIds = [...new Set([environmentId, props.environments.find(item => item.kind === 'local')?.id]
    .filter((id): id is string => !!id))]
  const locked = props.disabled || busy || prepared
  const hasTarget = sourcePath.trim() !== ''
  const cannotStart = props.disabled || busy || prepared || !hasTarget || !environmentId
  const outsideRoot = dockerish?.cwd !== undefined && hasTarget && !insideRoot(sourcePath.trim(), dockerish.cwd)
  const objective = draftMiningObjective(t, { sourcePath, fixReference, buildHint, scopeNote })
  const title = sourcePath.trim().split(/[\\/]/).filter(Boolean).at(-1) || t('materialObjective')
  const start = async (sendImmediately: boolean) => {
    setBusy(true); setError('')
    try {
      if (!prepared) {
        const input = { material: { kind: 'path' as const, path: sourcePath.trim() }, title, objective, environmentId, environmentIds,
          taskContext: props.defaultTaskContext ?? null, moduleSelection }
        const payload = JSON.stringify(input)
        if (attempt.current?.payload !== payload) attempt.current = { payload, operationId: randomUUID() }
        await props.prepare({ ...input, operationId: attempt.current.operationId })
        setPrepared(true)
      }
      if (sendImmediately) await props.send(objective)
      else await props.continueInChat(objective)
      props.started()
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <details className={css.secondaryDetails} open={open}>
    <summary onClick={(event) => { event.preventDefault(); setOpen(!open) }}>{t('miningTaskTitle')}</summary>
    {!open ? undefined : <>
      <p>{t('miningTaskHint')}</p>
      <fieldset className={css.form} disabled={locked}>
        <label className={css.field}>{t('miningSourcePath')}
          <input value={sourcePath} disabled={locked} placeholder={t('miningSourcePathPlaceholder')} onChange={(event) => { setSourcePath(event.target.value) }} /></label>
        <p className={css.summaryHint}>{t('miningSourcePathHint')}</p>
        <p className={css.summaryHint}>{t('miningMiningRootHint')}</p>
        <details className={css.secondaryDetails}>
          <summary>{t('miningExtrasTitle')}</summary>
          <label className={css.field}>{t('miningFixReference')}
            <input value={fixReference} disabled={locked} onChange={(event) => { setFixReference(event.target.value) }} /></label>
          <p className={css.summaryHint}>{t('miningFixReferenceHint')}</p>
          <label className={css.field}>{t('miningBuildHint')}
            <input value={buildHint} disabled={locked} onChange={(event) => { setBuildHint(event.target.value) }} /></label>
          <p className={css.summaryHint}>{t('miningBuildHintHint')}</p>
          <label className={css.field}>{t('miningScopeNote')}
            <input value={scopeNote} disabled={locked} placeholder={t('miningScopeNoteHint')} onChange={(event) => { setScopeNote(event.target.value) }} /></label>
        </details>
      </fieldset>
      {!dockerish && <p role="alert" className={css.error}>{t('miningNoEnvironment')}</p>}
      {outsideRoot && <p role="alert" className={css.summaryHint}>{t('miningOutsideRoot')} {dockerish.cwd}</p>}
      {prepared && <p>{t('analysisPrepared')}</p>}
      {!hasTarget && <p className={css.summaryHint}>{t('miningNoTarget')}</p>}
      {error && <p role="alert" className={css.error}>{error}</p>}
      <div className={css.taskActions}>
        <button className={css.primaryAction} disabled={cannotStart} onClick={() => void start(false)}>{t('saveAnalysisAndChat')}</button>
        <button disabled={cannotStart} onClick={() => void start(true)}>{t('miningStart')}</button>
      </div>
    </>}
  </details>
}
