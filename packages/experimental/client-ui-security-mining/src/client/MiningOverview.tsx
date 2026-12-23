/** Live Mining-v2 task overview embedded in the Security Workbench. */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MiningProjectState } from '@deepseek-ai/dsh-security-mining/types'
import type { MiningListValue, MiningProjectView } from '@deepseek-ai/dsh-security-mining-controller/types'
import type { MiningLocaleKey, NS } from './locales.ts'
import { miningListAddress } from './resource.ts'
import css from './Mining.module.css'

type Props = PropsRuntime<'security.workbench.mining.overview'> & PropsLocale<typeof NS>

const stateKeys: Record<MiningProjectState['kind'], MiningLocaleKey> = {
  draft: 'stateDraft', acquiring: 'stateAcquiring', reviewing: 'stateReviewing', validating: 'stateValidating',
  'awaiting-machine-review': 'stateAwaitingMachineReview', 'awaiting-signoff': 'stateAwaitingSignoff',
  completed: 'stateCompleted', failed: 'stateFailed', cancelled: 'stateCancelled', interrupted: 'stateInterrupted',
}

const phaseKeys = ['acquisition', 'analyzers', 'validationPhase', 'machineReview', 'humanSignoff', 'stateCompleted'] as const

function activePhase(state: MiningProjectState): number | undefined {
  switch (state.kind) {
    case 'draft': case 'acquiring': return 0
    case 'reviewing': return 1
    case 'validating': return 2
    case 'awaiting-machine-review': return 3
    case 'awaiting-signoff': return 4
    case 'completed': return 5
    case 'interrupted': return activePhase(state.previous)
    case 'failed': case 'cancelled': return undefined
  }
}

function runningAttempts(view: MiningProjectView): number {
  return [...view.analyzerRuns, ...view.dynamicValidationRuns, ...view.stageRuns]
    .filter(run => run.state.kind === 'running').length
    + view.reviewBatches.filter(batch => batch.state.kind === 'running').length
}

/**
 * Render every dedicated mining task with Workspace ownership and lifecycle progress.
 * @param props - live list resource, Workspace directory, navigation actions, and localized copy.
 * @returns Mining task section or a visible empty/error state.
 */
export function MiningOverview(props: Props) {
  const { t } = props
  const [generation, setGeneration] = useState(0)
  const resource = props.useResource<'security-mining-list'>(miningListAddress(generation))
  const [retained, setRetained] = useState<MiningListValue>()
  const workspaces = props.useWorkspaces(snapshot => snapshot.items)
  useEffect(() => { if (resource.value !== undefined) setRetained(resource.value) }, [resource.value])
  const data = resource.value ?? retained

  return <section className={css.overview} aria-labelledby="security-mining-overview-title">
    <div className={css.overviewHeading}>
      <div><span className={css.eyebrow}>{t('productMark')}</span>
        <h2 id="security-mining-overview-title">{t('miningTasksTitle')}</h2>
        <p>{t('miningTasksHint')}</p></div>
      <button onClick={() => { setGeneration(value => value + 1) }}>{t('refresh')}</button>
    </div>
    {resource.status === 'failed' && <div className={css.notice} data-tone="error" role="alert">
      <span>{t('miningListFailed')}: {resource.failure?.message}</span>
      <button onClick={() => { setGeneration(value => value + 1) }}>{t('retryAction')}</button>
    </div>}
    {data === undefined ? <p className={css.muted} role="status">{t('loading')}</p>
      : data.items.length === 0 ? <p className={css.muted}>{t('noMiningTasks')}</p>
        : <div className={css.overviewList}>{data.items.map((view) => {
          const workspace = workspaces.find(item => item.sessionIds.includes(view.binding.sessionId))
          const phase = activePhase(view.project.state)
          const attempts = view.analyzerRuns.length + view.dynamicValidationRuns.length
            + view.stageRuns.length + view.reviewBatches.length
          return <article className={css.overviewCard} key={view.project.id}>
            <div className={css.overviewTitle}><div><h3>{view.project.title}</h3>
              <span>{t(stateKeys[view.project.state.kind])}</span></div>
            <span className={css.status}>{t('findingCount', { count: view.findings.length })}</span></div>
            <dl className={css.overviewFacts}>
              <div><dt>{t('targetWorkspace')}</dt><dd>{workspace
                ? <><strong>{workspace.title}</strong><span>{workspace.path}</span></>
                : <><strong>{t('workspaceUnavailable')}</strong><span>{view.binding.sessionId}</span></>}</dd></div>
              <div><dt>{t('source')}</dt><dd>{view.project.source.kind === 'local-directory'
                ? view.project.source.path : `${view.project.source.url} @ ${view.project.source.revision}`}</dd></div>
            </dl>
            <ol className={css.phaseTrack} aria-label={t('lifecycle')}>
              {phaseKeys.map((key, index) => <li key={key} data-state={phase === undefined ? 'pending'
                : index < phase ? 'complete' : index === phase ? 'current' : 'pending'}>{t(key)}</li>)}
            </ol>
            <div className={css.overviewFooter}>
              <span>{t('attemptSummary', { attempts, running: runningAttempts(view) })}</span>
              <div className={css.actions}><button onClick={() => { props.openChat(view.binding.sessionId) }}>{t('openMiningChat')}</button>
                <button className={css.primary} onClick={() => { props.openProject(view.binding.sessionId) }}>{t('openMiningProject')}</button></div>
            </div>
          </article>
        })}</div>}
  </section>
}
