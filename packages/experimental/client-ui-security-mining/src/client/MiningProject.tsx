/** Mining-v2 lifecycle, run history, finding review, signoff, and report surface. @module */
import { useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  MiningExtensionPlanEntry,
  MiningFinding,
  MiningFindingDisposition,
  MiningProjectState,
  MiningReviewBatch,
  MiningReport,
  MiningStageRunState,
} from '@deepseek-ai/dsh-security-mining/types'
import type {
  CancelMiningSessionRequest,
  MiningRunAction,
  MiningRunRequest,
  MiningRunValue,
  MiningSessionOperationId,
  MiningSessionRequest,
  ResumeMiningSessionRequest,
  SignoffMiningSessionRequest,
  SignoffMiningSessionValue,
} from '@deepseek-ai/dsh-security-mining-controller/types'
import type { MiningLocaleKey, NS } from './locales.ts'
import { miningProjectAddress, type MiningProjectResource } from './resource.ts'
import css from './Mining.module.css'

/** Generated Remote actions used by the project surface. */
export interface MiningProjectInjected {
  run(request: MiningRunRequest): Promise<MiningRunValue>
  cancel(request: CancelMiningSessionRequest): Promise<void>
  resume(request: ResumeMiningSessionRequest): Promise<void>
  findings(request: MiningSessionRequest): Promise<readonly MiningFinding[]>
  signoff(request: SignoffMiningSessionRequest): Promise<SignoffMiningSessionValue>
  report(request: MiningSessionRequest): Promise<MiningReport>
}

type Props = PropsRuntime<'security.workbench.mining.project'> & PropsLocale<typeof NS> & InjectFace<MiningProjectInjected>
type RetryAction = () => Promise<void>

const projectStateKeys: Record<MiningProjectState['kind'], MiningLocaleKey> = {
  draft: 'stateDraft', acquiring: 'stateAcquiring', reviewing: 'stateReviewing', validating: 'stateValidating',
  'awaiting-machine-review': 'stateAwaitingMachineReview', 'awaiting-signoff': 'stateAwaitingSignoff',
  completed: 'stateCompleted', failed: 'stateFailed', cancelled: 'stateCancelled', interrupted: 'stateInterrupted',
}
const dispositionKeys: Record<MiningFindingDisposition['kind'], MiningLocaleKey> = {
  'awaiting-machine-review': 'dispositionAwaitingMachineReview',
  'awaiting-human-signoff': 'dispositionAwaitingHumanSignoff',
  confirmed: 'dispositionConfirmed', rejected: 'dispositionRejected',
}
const runStateKeys: Record<MiningStageRunState['kind'], MiningLocaleKey> = {
  running: 'stageRunning', completed: 'stageCompleted', failed: 'stageFailed', blocked: 'stageBlocked',
  cancelled: 'stageCancelled', interrupted: 'stageInterrupted',
}

function operationId(): MiningSessionOperationId {
  return brandString<MiningSessionOperationId>(randomUUID())
}

function sourceLabel(source: MiningProjectResource['view']['project']['source']): string {
  return source.kind === 'local-directory' ? source.path : `${source.url} @ ${source.revision}`
}

function runMessage(state: MiningStageRunState): string | undefined {
  return state.kind === 'failed' || state.kind === 'blocked' ? state.message : undefined
}

function attemptMessage(state: { readonly kind: string
  readonly message?: string
  readonly result?: { readonly kind: string; readonly reason?: string } }): string | undefined {
  if (state.message) return state.message
  return state.result?.kind === 'not-confirmed' ? state.result.reason : undefined
}

function reviewMessages(batch: MiningReviewBatch, cancelled: string): string[] {
  if (batch.state.kind !== 'completed' && batch.state.kind !== 'cancelled') return []
  return batch.state.results.flatMap(result => result.kind === 'failed'
    ? [`${result.findingId}: ${result.message}`]
    : result.kind === 'cancelled' ? [`${result.findingId}: ${cancelled}`] : [])
}

/**
 * Render one live mining-v2 project while retaining loaded data through failed reads and retries.
 * @param props - dedicated Session, live resource hook, Remote actions, and localized copy.
 * @returns project lifecycle and review controls.
 */
export function MiningProject(props: Props) {
  const { t, sessionId } = props
  const [generation, setGeneration] = useState(0)
  const resource = props.useResource<'security-mining-project'>(miningProjectAddress(sessionId, generation))
  const [retained, setRetained] = useState<MiningProjectResource>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retryAction, setRetryAction] = useState<RetryAction>()
  const [extensionInputs, setExtensionInputs] = useState<Record<string, string>>({})
  const [signoff, setSignoff] = useState<Record<string, { decision: 'accept' | 'reject'; rationale: string }>>({})
  const [freshFindings, setFreshFindings] = useState<{ revision: number; value: readonly MiningFinding[] }>()
  const [freshReport, setFreshReport] = useState<{ revision: number; value: MiningReport }>()
  const data = resource.value ?? retained

  const reload = (): void => {
    if (resource.value !== undefined) setRetained(resource.value)
    setGeneration(value => value + 1)
  }
  const perform = async (action: RetryAction): Promise<void> => {
    setBusy(true); setError(''); setRetryAction(() => action)
    try { await action(); setRetryAction(undefined) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  if (data === undefined) {
    if (resource.status === 'failed') return <section className={css.emptyState} role="alert">
      <h2>{t('loadFailed')}</h2><p>{resource.failure?.message}</p><button onClick={reload}>{t('refresh')}</button>
    </section>
    return <div className={css.loading} role="status" aria-label={t('loading')}><span className={css.spinner} /></div>
  }

  const { view, catalog } = data
  const { project } = view
  const findings = freshFindings?.revision === project.revision ? freshFindings.value : view.findings
  const report = freshReport?.revision === project.revision ? freshReport.value : view.report
  const completeBatch = [...view.reviewBatches].reverse().find(batch => batch.state.kind === 'completed'
    && batch.state.results.every(result => result.kind === 'reviewed'))
  const signoffFindings = findings.filter(finding => finding.disposition.kind === 'awaiting-human-signoff')
  const terminal = project.state.kind === 'completed' || project.state.kind === 'cancelled'

  const run = (action: MiningRunAction): void => {
    const request: MiningRunRequest = { sessionId, operationId: operationId(), action }
    void perform(async () => { await props.run(request) })
  }
  const runExtension = (entry: MiningExtensionPlanEntry): void => {
    let input: JsonValue
    try { input = JSON.parse(extensionInputs[entry.id] ?? '{}') as JsonValue }
    catch (_invalidJson) { setError(t('invalidJson')); return }
    run({ kind: 'run-extension', extensionId: entry.id, slot: entry.slot, input })
  }
  const cancel = (): void => {
    const request: CancelMiningSessionRequest = {
      sessionId, operationId: operationId(), expectedRevision: project.revision,
    }
    void perform(async () => { await props.cancel(request) })
  }
  const resume = (): void => {
    const request: ResumeMiningSessionRequest = {
      sessionId, operationId: operationId(), expectedRevision: project.revision,
    }
    void perform(async () => { await props.resume(request) })
  }
  const refreshFindings = (): void => {
    void perform(async () => { setFreshFindings({ revision: project.revision, value: await props.findings({ sessionId }) }) })
  }
  const loadReport = (): void => {
    void perform(async () => { setFreshReport({ revision: project.revision, value: await props.report({ sessionId }) }) })
  }
  const submitSignoff = (): void => {
    const decisions = signoffFindings.map(finding => ({ findingId: finding.id,
      decision: signoff[finding.id]?.decision ?? 'accept', rationale: signoff[finding.id]?.rationale.trim() ?? '' }))
    if (decisions.length === 0 || decisions.some(decision => !decision.rationale)) {
      setError(t('signoffIncomplete')); return
    }
    const request: SignoffMiningSessionRequest = {
      sessionId, operationId: operationId(), expectedRevision: project.revision, decisions,
    }
    void perform(async () => { await props.signoff(request) })
  }

  return <section className={css.surface} aria-labelledby="security-mining-project-title">
    <header className={css.header}>
      <div><span className={css.eyebrow}>{t('productMark')}</span><h2 id="security-mining-project-title">{project.title}</h2>
        <p className={css.source}>{sourceLabel(project.source)}</p></div>
      <span className={css.status}>{t(projectStateKeys[project.state.kind])}</span>
    </header>
    {resource.status === 'failed' && <div className={css.notice} data-tone="error" role="alert">
      <span>{t('loadFailed')}: {resource.failure?.message}</span><button onClick={reload}>{t('refresh')}</button></div>}
    {error && <div className={css.notice} data-tone="error" role="alert"><span>{t('actionFailed')}: {error}</span>
      {retryAction && <button disabled={busy} onClick={() => { void perform(retryAction) }}>{t('retryAction')}</button>}</div>}

    <dl className={css.metrics}>
      <div><dt>{t('state')}</dt><dd>{t(projectStateKeys[project.state.kind])}</dd></div>
      <div><dt>{t('revision')}</dt><dd>{project.revision}</dd></div>
      <div><dt>{t('findings')}</dt><dd>{findings.length}</dd></div>
      <div><dt>{t('attempts')}</dt><dd>{view.analyzerRuns.length + view.dynamicValidationRuns.length + view.stageRuns.length + view.reviewBatches.length}</dd></div>
    </dl>

    <ol className={css.projectPhases} aria-label={t('lifecycle')}>
      {(['acquisition', 'analyzers', 'validationPhase', 'machineReview', 'humanSignoff', 'stateCompleted'] as const)
        .map((key, index) => {
          const active = project.state.kind === 'draft' || project.state.kind === 'acquiring' ? 0
            : project.state.kind === 'reviewing' ? 1 : project.state.kind === 'validating' ? 2
              : project.state.kind === 'awaiting-machine-review' ? 3 : project.state.kind === 'awaiting-signoff' ? 4
                : project.state.kind === 'completed' ? 5 : undefined
          return <li key={key} data-state={active === undefined ? 'pending'
            : index < active ? 'complete' : index === active ? 'current' : 'pending'}>{t(key)}</li>
        })}
    </ol>

    <section className={css.card} aria-labelledby="mining-lifecycle-heading">
      <div className={css.sectionHeading}><h3 id="mining-lifecycle-heading">{t('lifecycle')}</h3>
        <div className={css.actions}><button disabled={busy} onClick={refreshFindings}>{t('refreshFindings')}</button>
          {view.report && <button disabled={busy} onClick={loadReport}>{t('loadReport')}</button>}
          {!terminal && <button disabled={busy} onClick={cancel}>{t('cancel')}</button>}</div></div>
      {project.state.kind === 'draft' && <button className={css.primary} disabled={busy}
        onClick={() => { run({ kind: 'acquire' }) }}>{t('acquire')}</button>}
      {project.state.kind === 'interrupted' && <button className={css.primary} disabled={busy} onClick={resume}>{t('resume')}</button>}
      {project.state.kind === 'reviewing' && <div className={css.actionStack}>
        <h4>{t('analyzers')}</h4>
        {catalog?.analyzers.length ? <div className={css.buttonGrid}>{catalog.analyzers.map(analyzer =>
          <button disabled={busy} key={analyzer.id} onClick={() => { run({ kind: 'run-analyzer', analyzerId: analyzer.id }) }}>
            {t('runAnalyzer')} · {analyzer.title}</button>)}</div> : <p>{t('unavailableCatalog')}</p>}
        <button className={css.primary} disabled={busy} onClick={() => { run({ kind: 'complete-analysis', expectedRevision: project.revision }) }}>
          {t('completeAnalysis')}</button>
      </div>}
      {project.state.kind === 'validating' && <div className={css.actionStack}>
        {catalog?.dynamicValidators.length ? <><p>{t('validationCatalog')}</p><p>{catalog.dynamicValidators.map(item => item.title).join(', ')}</p></>
          : <><p>{t('noDynamicValidators')}</p><p>{t('staticProofValidation')}</p></>}
        <button className={css.primary} disabled={busy} onClick={() => { run({ kind: 'complete-validation', expectedRevision: project.revision }) }}>
          {t('completeValidation')}</button></div>}
      {project.state.kind === 'awaiting-machine-review' && <div className={css.actionStack}><h4>{t('machineReview')}</h4>
        <p>{t('reviewMethodHint')}</p>
        {completeBatch ? <button className={css.primary} disabled={busy} onClick={() => { run({ kind: 'complete-machine-review',
          expectedRevision: project.revision, reviewBatchId: completeBatch.id }) }}>{t('completeMachineReview')}</button>
          : catalog?.reviewWorkers.length ? <div className={css.buttonGrid}>{catalog.reviewWorkers.map(worker =>
            <button disabled={busy} key={worker.id} onClick={() => { run({ kind: 'review-findings', workerId: worker.id }) }}>
              {t('runReview')} · {worker.title}</button>)}</div> : <p>{t('unavailableCatalog')}</p>}
      </div>}
    </section>

    {project.extensionPlan?.entries.length ? <section className={css.card} aria-labelledby="mining-extensions-heading">
      <h3 id="mining-extensions-heading">{t('extensions')}</h3>
      <div className={css.runList}>{project.extensionPlan.entries.map(entry => <article key={entry.id} className={css.runRow}>
        <div><strong>{entry.title}</strong><span>{entry.slot} · {t('extensionVersion', { version: entry.version })}</span></div>
        <label>{t('extensionInput')}<textarea value={extensionInputs[entry.id] ?? '{}'} disabled={busy}
          onChange={(event) => { setExtensionInputs(value => ({ ...value, [entry.id]: event.target.value })) }} /></label>
        <button disabled={busy} onClick={() => { runExtension(entry) }}>{t('runExtension')}</button>
      </article>)}</div>
    </section> : null}

    <section className={css.card} aria-labelledby="mining-findings-heading">
      <h3 id="mining-findings-heading">{t('findings')}</h3>
      {findings.length === 0 ? <p>{t('noFindings')}</p> : <div className={css.findingList}>{findings.map(finding =>
        <article className={css.finding} key={finding.id}>
          <div className={css.sectionHeading}>
            <strong>{finding.title}</strong>
            <span>{finding.severity} · {t(dispositionKeys[finding.disposition.kind])}</span>
          </div>
          <p>{finding.summary}</p><small>{finding.locations.map(location => `${location.path}:${location.line}`).join(', ')}</small>
          {project.state.kind === 'awaiting-signoff' && finding.disposition.kind === 'awaiting-human-signoff' && <div className={css.signoffRow}>
            <label>{t('humanSignoff')}<select value={signoff[finding.id]?.decision ?? 'accept'} disabled={busy}
              onChange={(event) => { setSignoff(value => ({ ...value, [finding.id]: {
                decision: event.target.value === 'reject' ? 'reject' : 'accept', rationale: value[finding.id]?.rationale ?? '',
              } })) }}><option value="accept">{t('accept')}</option><option value="reject">{t('reject')}</option></select></label>
            <label>{t('rationale')}<textarea value={signoff[finding.id]?.rationale ?? ''} disabled={busy}
              onChange={(event) => { setSignoff(value => ({ ...value, [finding.id]: {
                decision: value[finding.id]?.decision ?? 'accept', rationale: event.target.value,
              } })) }} /></label>
          </div>}
        </article>)}</div>}
      {project.state.kind === 'awaiting-signoff' && <button className={css.primary} disabled={busy || signoffFindings.length === 0}
        onClick={submitSignoff}>{t('submitSignoff')}</button>}
    </section>

    <section className={css.card} aria-labelledby="mining-runs-heading">
      <h3 id="mining-runs-heading">{t('attempts')}</h3>
      {view.stageRuns.length === 0 && view.analyzerRuns.length === 0 && view.dynamicValidationRuns.length === 0
        && view.reviewBatches.length === 0 ? <p>{t('noAttempts')}</p> : <div className={css.runList}>
          {view.stageRuns.map(run => <article key={run.id} className={css.runRow} data-state={run.state.kind}>
            <div><strong>{run.extensionId}</strong><span>{run.slot} · {t(runStateKeys[run.state.kind])}</span></div>
            {runMessage(run.state) && <p>{runMessage(run.state)}</p>}
          </article>)}
          {view.analyzerRuns.map(run => <article key={run.id} className={css.runRow}>
            <div><strong>{run.analyzerId}</strong><span>{run.state.kind}</span></div>
            {attemptMessage(run.state) && <p>{attemptMessage(run.state)}</p>}
          </article>)}
          {view.dynamicValidationRuns.map(run => <article key={run.id} className={css.runRow}>
            <div><strong>{run.validatorId}</strong><span>{run.state.kind}</span></div>
            {attemptMessage(run.state) && <p>{attemptMessage(run.state)}</p>}
          </article>)}
          {view.reviewBatches.map(batch => <article key={batch.id} className={css.runRow}>
            <div><strong>{batch.workerId}</strong><span>{batch.state.kind}</span></div>
            {reviewMessages(batch, t('stageCancelled')).map(message => <p key={message}>{message}</p>)}
          </article>)}
        </div>}
    </section>

    {report && <section className={css.card} aria-labelledby="mining-report-heading">
      <h3 id="mining-report-heading">{t('report')}</h3><dl className={css.reportFacts}>
        <div><dt>{t('reportDigest')}</dt><dd>{report.contentDigest}</dd></div>
        <div><dt>{t('reportIncluded')}</dt><dd>{report.includedFindingIds.length}</dd></div>
        <div><dt>{t('reportOmitted')}</dt><dd>{report.omittedFindings}</dd></div>
      </dl>
    </section>}
    <p className={css.runtimePolicy}>{t('runtimePolicy')}</p>
  </section>
}
