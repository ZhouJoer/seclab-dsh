/** Mining task form: a source directory analyzed in place, plus an optional fix reference and scope note. @module */
import { useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { MiningPreflightRequest, MiningPreflightResult, MiningTaskInput,
  ModuleSelection } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { LEGACY_MINING_MODULE_ID } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { AnalysisStartProps } from './AnalysisStart.tsx'
import css from './Workbench.module.css'

/** Mining form controls beyond the general analysis start flow. */
export interface MiningStartProps extends Omit<AnalysisStartProps, 'prepare'> {
  /** Start with the form expanded; the conversation workbench keeps it collapsed. */
  defaultOpen?: boolean | undefined
  /** Configured mining root used as the safe initial source selection. */
  defaultSourcePath?: string | undefined
  /** Resolve real paths and validation coverage without starting the container. */
  preflight(input: MiningPreflightRequest): Promise<MiningPreflightResult>
  /** Create the task after the Host preflight and required acknowledgements. */
  prepare(input: Parameters<AnalysisStartProps['prepare']>[0] & { mining: MiningTaskInput }): Promise<void>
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
export const MINING_MODULE_SELECTION: ModuleSelection = { mode: 'manual', modules: [LEGACY_MINING_MODULE_ID], reason: '' }
const VALIDATION_LABEL = {
  'all-variants': 'miningValidationAllVariants',
  'primary-only': 'miningValidationPrimaryOnly',
  none: 'miningValidationStaticOnly',
} as const

/**
 * Render the mining form with one required field.
 * @param props - localized copy, configured environments and the same authenticated task actions the general form uses.
 * @returns mining task submission form. */
export function MiningStart(props: MiningStartProps) {
  const { t } = props
  const [sourcePath, setSourcePath] = useState(props.defaultSourcePath ?? '')
  const [fixReference, setFixReference] = useState('')
  const [buildHint, setBuildHint] = useState('')
  const [scopeNote, setScopeNote] = useState('')
  const [open, setOpen] = useState(props.defaultOpen === true)
  const [prepared, setPrepared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [preflight, setPreflight] = useState<MiningPreflightResult>()
  const [staticOnly, setStaticOnly] = useState(false)
  const [noDifferential, setNoDifferential] = useState(false)
  const moduleSelection = MINING_MODULE_SELECTION
  const attempt = useRef<{ payload: string; operationId: string } | undefined>(undefined)
  const pathGeneration = useRef(0)
  const dockerish = props.environments.find(item => item.id === 'mining' && item.kind === 'docker')
    ?? props.environments.find(item => item.kind === 'docker')
  const environmentId = dockerish?.id ?? ''
  const environmentIds = [...new Set([environmentId, props.environments.find(item => item.kind === 'local')?.id]
    .filter((id): id is string => !!id))]
  const locked = props.disabled || busy || checking || prepared
  const hasTarget = sourcePath.trim() !== ''
  const missingConfirmation = (preflight?.requiresStaticOnlyConfirmation && !staticOnly)
    || (preflight?.requiresNoDifferentialConfirmation && !noDifferential)
  const cannotStart = props.disabled || busy || checking || prepared || !hasTarget || !environmentId || missingConfirmation
  const invalidatePaths = () => {
    pathGeneration.current++
    setChecking(false)
    setPreflight(undefined)
    setStaticOnly(false)
    setNoDifferential(false)
    setError('')
  }
  const checkPaths = async (): Promise<MiningPreflightResult | undefined> => {
    if (!hasTarget || !environmentId) return undefined
    const generation = ++pathGeneration.current
    setChecking(true); setError('')
    try {
      const result = await props.preflight({ environmentId, sourcePath: sourcePath.trim(),
        ...(fixReference.trim() ? { fixReference: fixReference.trim() } : {}) })
      if (generation !== pathGeneration.current) return undefined
      setPreflight(result)
      return result
    } catch (error) {
      if (generation === pathGeneration.current) setError(error instanceof Error ? error.message : String(error))
      return undefined
    } finally {
      if (generation === pathGeneration.current) setChecking(false)
    }
  }
  const start = async (sendImmediately: boolean) => {
    setBusy(true); setError('')
    try {
      if (!prepared) {
        const resolved = preflight ?? await checkPaths()
        if (!resolved) return
        if ((resolved.requiresStaticOnlyConfirmation && !staticOnly)
          || (resolved.requiresNoDifferentialConfirmation && !noDifferential)) return
        const canonicalFix = resolved.fixReference?.path ?? ''
        const objective = draftMiningObjective(t, { sourcePath: resolved.source.path,
          fixReference: canonicalFix, buildHint, scopeNote })
        const title = resolved.source.path.split(/[\\/]/).filter(Boolean).at(-1) || t('materialObjective')
        const mining: MiningTaskInput = { environmentId, sourcePath: resolved.source.path,
          ...(canonicalFix ? { fixReference: canonicalFix } : {}), confirmations: { staticOnly, noDifferential } }
        const input = { material: { kind: 'path' as const, path: resolved.source.path }, title, objective, environmentId, environmentIds,
          taskContext: props.defaultTaskContext ?? null, moduleSelection, mining }
        const payload = JSON.stringify(input)
        if (attempt.current?.payload !== payload) attempt.current = { payload, operationId: randomUUID() }
        await props.prepare({ ...input, operationId: attempt.current.operationId })
        setPrepared(true)
        if (sendImmediately) await props.send(objective)
        else await props.continueInChat(objective)
      } else {
        const objective = draftMiningObjective(t, { sourcePath: preflight?.source.path ?? sourcePath,
          fixReference: preflight?.fixReference?.path ?? fixReference, buildHint, scopeNote })
        if (sendImmediately) await props.send(objective)
        else await props.continueInChat(objective)
      }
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
          <input value={sourcePath} disabled={locked} placeholder={t('miningSourcePathPlaceholder')} onChange={(event) => {
            invalidatePaths(); setSourcePath(event.target.value)
          }} /></label>
        <p className={css.summaryHint}>{t('miningSourcePathHint')}</p>
        <p className={css.summaryHint}>{t('miningMiningRootHint')}</p>
        <details className={css.secondaryDetails}>
          <summary>{t('miningExtrasTitle')}</summary>
          <label className={css.field}>{t('miningFixReference')}
            <input value={fixReference} disabled={locked} onChange={(event) => {
              invalidatePaths(); setFixReference(event.target.value)
            }} /></label>
          <p className={css.summaryHint}>{t('miningFixReferenceHint')}</p>
          <label className={css.field}>{t('miningBuildHint')}
            <input value={buildHint} disabled={locked} onChange={(event) => { setBuildHint(event.target.value) }} /></label>
          <p className={css.summaryHint}>{t('miningBuildHintHint')}</p>
          <label className={css.field}>{t('miningScopeNote')}
            <input value={scopeNote} disabled={locked} placeholder={t('miningScopeNoteHint')} onChange={(event) => { setScopeNote(event.target.value) }} /></label>
        </details>
      </fieldset>
      {!dockerish && <p role="alert" className={css.error}>{t('miningNoEnvironment')}</p>}
      <div className={css.taskActions}><button disabled={locked || !hasTarget || !environmentId}
        onClick={() => void checkPaths()}>{t('miningCheckPaths')}</button></div>
      {checking && <p role="status" className={css.summaryHint}>{t('miningCheckingPaths')}</p>}
      {preflight && <div className={css.summaryHint} role="status">
        <p>{t(VALIDATION_LABEL[preflight.validationMode])}</p>
        <p>{t('miningCanonicalSource')} {preflight.source.path}</p>
        <p>{t('miningCanonicalRoot')} {preflight.environmentRoot}</p>
        {preflight.suggestedEnvironmentRoot && <p>{t('miningSuggestedRoot')} {preflight.suggestedEnvironmentRoot}</p>}
        {(preflight.broadEnvironmentRoot || preflight.suggestedEnvironmentRootBroad)
          && <p role="alert">{t('miningBroadRoot')}</p>}
      </div>}
      {preflight?.requiresStaticOnlyConfirmation && <label className={css.resourceOption}><input type="checkbox"
        checked={staticOnly} disabled={locked} onChange={(event) => { setStaticOnly(event.target.checked) }} />
      {t('miningConfirmStaticOnly')}</label>}
      {preflight?.requiresNoDifferentialConfirmation && <label className={css.resourceOption}><input type="checkbox"
        checked={noDifferential} disabled={locked} onChange={(event) => { setNoDifferential(event.target.checked) }} />
      {t('miningConfirmNoDifferential')}</label>}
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
