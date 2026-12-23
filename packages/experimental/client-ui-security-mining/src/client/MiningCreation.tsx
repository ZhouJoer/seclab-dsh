/** Idempotent mining-v2 intake, preflight, project creation, and snapshot capture. @module */
import { useRef, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MiningSource } from '@deepseek-ai/dsh-security-mining/types'
import type {
  CreateMiningSessionRequest,
  CreateMiningSessionValue,
  MiningPreflightRequest,
  MiningPreflightValue,
  MiningRunRequest,
  MiningRunValue,
  MiningSessionOperationId,
  LegacyMiningProjectId,
} from '@deepseek-ai/dsh-security-mining-controller/types'
import type { NS } from './locales.ts'
import css from './Mining.module.css'

/** Versioned intake fields formatted into the first Session objective. */
export interface MiningIntakeV1 {
  readonly version: 1
  readonly goal: string
  readonly buildHint: string
  readonly scopeNote: string
}

/** Remote and navigation actions supplied by the mining-v2 UI plugin. */
export interface MiningCreationInjected {
  preflight(request: MiningPreflightRequest): Promise<MiningPreflightValue>
  create(request: CreateMiningSessionRequest): Promise<CreateMiningSessionValue>
  run(request: MiningRunRequest): Promise<MiningRunValue>
  finish(sessionId: SessionId): Promise<void>
}

type Props = PropsRuntime<'security.workbench.mining.creation'> & PropsLocale<typeof NS> & InjectFace<MiningCreationInjected>
  & {
    readonly successor?: {
      readonly projectId: string
      readonly title: string
      readonly objective: string
      readonly sourcePath?: string
    }
  }

function operationId(): MiningSessionOperationId {
  return brandString<MiningSessionOperationId>(randomUUID())
}

/**
 * Format typed intake as the model-visible initial objective.
 * @param intake - accepted goal, build hint, and scope note.
 * @returns stable versioned Markdown retained in the Session log.
 */
export function formatMiningObjective(intake: MiningIntakeV1): string {
  const optional = [
    intake.buildHint ? `## Build hint\n\n${intake.buildHint}` : '',
    intake.scopeNote ? `## Scope note\n\n${intake.scopeNote}` : '',
  ].filter(Boolean)
  return [`# Security mining intake v${intake.version}`, `## Goal\n\n${intake.goal}`, ...optional].join('\n\n')
}

function inputSource(kind: 'local-directory' | 'git', localPath: string, gitUrl: string, revision: string): MiningSource {
  return kind === 'local-directory'
    ? { kind, path: localPath }
    : { kind, url: gitUrl, revision }
}

/**
 * Render a creation form whose retries reuse one operation and snapshot acquisition.
 * @param props - initial Workspace, generated Remote actions, and localized copy.
 * @returns mining-v2 intake and preflight surface.
 */
export function MiningCreation(props: Props) {
  const { t } = props
  const workspaces = props.useWorkspaces(value => value.items)
  const [workspaceId, setWorkspaceId] = useState<WorkspaceId>(props.workspaceId)
  const workspace = workspaces.find(item => item.workspaceId === workspaceId)
  const [title, setTitle] = useState(props.successor?.title ?? '')
  const [sourceKind, setSourceKind] = useState<'local-directory' | 'git'>('local-directory')
  const [localPath, setLocalPath] = useState(props.successor?.sourcePath ?? '')
  const [gitUrl, setGitUrl] = useState('')
  const [revision, setRevision] = useState('')
  const [goal, setGoal] = useState(props.successor?.objective ?? '')
  const [buildHint, setBuildHint] = useState('')
  const [scopeNote, setScopeNote] = useState('')
  const [catalog, setCatalog] = useState<MiningPreflightValue>()
  const [busy, setBusy] = useState<'preflight' | 'create' | undefined>(undefined)
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const [successorConfirmed, setSuccessorConfirmed] = useState(props.successor === undefined)
  const identities = useRef({ create: operationId(), acquire: operationId() })
  const request = useRef<CreateMiningSessionRequest | undefined>(undefined)

  const source = inputSource(sourceKind, localPath.trim(), gitUrl.trim(), revision.trim())
  const sourceReady = source.kind === 'local-directory' ? source.path.length > 0 : source.url.length > 0 && source.revision.length > 0
  const canPreflight = !busy && !locked && sourceReady
  const canCreate = !busy && catalog !== undefined && title.trim().length > 0 && goal.trim().length > 0
    && workspace !== undefined && successorConfirmed
  const clearPreflight = (): void => { if (!locked) setCatalog(undefined) }

  const preflight = async (): Promise<void> => {
    if (!canPreflight) return
    setBusy('preflight'); setError('')
    try { setCatalog(await props.preflight({ source })) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(undefined) }
  }
  const create = async (): Promise<void> => {
    if (request.current === undefined) {
      if (!canCreate) return
      request.current = {
        operationId: identities.current.create,
        title: title.trim(),
        objective: formatMiningObjective({ version: 1, goal: goal.trim(), buildHint: buildHint.trim(), scopeNote: scopeNote.trim() }),
        source: catalog.source,
        workspaceId: workspace.workspaceId,
        ...(props.successor ? { origin: { kind: 'legacy-workbench-mining' as const,
          projectId: brandString<LegacyMiningProjectId>(props.successor.projectId) } } : {}),
      }
    }
    setBusy('create'); setError('')
    try {
      setLocked(true)
      const created = await props.create(request.current)
      await props.run({ sessionId: created.binding.sessionId, operationId: identities.current.acquire, action: { kind: 'acquire' } })
      await props.finish(created.binding.sessionId)
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(undefined) }
  }

  return <section className={css.surface} aria-labelledby="security-mining-create-title">
    <header className={css.header}>
      <div><span className={css.eyebrow}>{t('productMark')}</span><h2 id="security-mining-create-title">{t('createTitle')}</h2>
        <p>{t('createHint')}</p></div>
    </header>
    {error && <div className={css.notice} data-tone="error" role="alert"><span>{error}</span>
      {locked && <button disabled={busy !== undefined} onClick={() => { void create() }}>{t('retry')}</button>}</div>}
    {locked && <p className={css.notice} role="status">{t('lockedRetry')}</p>}
    {props.successor && <div className={css.notice} role="status"><strong>{t('successorTitle')}</strong>
      <p>{t('successorHint')}</p><label><input type="checkbox" checked={successorConfirmed} disabled={locked}
        onChange={(event) => { setSuccessorConfirmed(event.target.checked) }} />{t('successorConfirm')}</label></div>}
    <div className={css.formGrid}>
      <label className={css.wide}>{t('targetWorkspace')}<select aria-label={t('targetWorkspace')} value={workspaceId}
        disabled={locked} onChange={(event) => { setWorkspaceId(brandString<WorkspaceId>(event.target.value)) }}>
        {workspace === undefined && <option value={workspaceId}>{t('workspaceUnavailable')}</option>}
        {workspaces.map(item => <option key={item.workspaceId} value={item.workspaceId}>{item.title} · {item.path}</option>)}
      </select><small className={css.fieldHint}>{workspace?.path ?? t('workspaceUnavailable')}</small></label>
      <label className={css.wide}>{t('projectTitle')}<input value={title} disabled={locked}
        onChange={(event) => { setTitle(event.target.value) }} /></label>
      <fieldset className={css.wide} disabled={locked}><legend>{t('sourceType')}</legend><div className={css.choiceRow}>
        <label><input type="radio" name="mining-source" checked={sourceKind === 'local-directory'}
          onChange={() => { setSourceKind('local-directory'); clearPreflight() }} />{t('localDirectory')}</label>
        <label><input type="radio" name="mining-source" checked={sourceKind === 'git'}
          onChange={() => { setSourceKind('git'); clearPreflight() }} />{t('gitRevision')}</label>
      </div></fieldset>
      {sourceKind === 'local-directory' ? <label className={css.wide}>{t('sourcePath')}<input value={localPath}
        placeholder={t('sourcePathPlaceholder')} disabled={locked} onChange={(event) => { setLocalPath(event.target.value); clearPreflight() }} /></label> : <>
        <label>{t('gitUrl')}<input value={gitUrl} placeholder={t('gitUrlPlaceholder')} disabled={locked}
          onChange={(event) => { setGitUrl(event.target.value); clearPreflight() }} /></label>
        <label>{t('gitRevisionField')}<input value={revision} disabled={locked}
          onChange={(event) => { setRevision(event.target.value); clearPreflight() }} /></label>
      </>}
      <label className={css.wide}>{t('goal')}<textarea value={goal} placeholder={t('goalPlaceholder')} disabled={locked}
        onChange={(event) => { setGoal(event.target.value) }} /></label>
      <label>{t('buildHint')}<textarea value={buildHint} placeholder={t('buildHintPlaceholder')} disabled={locked}
        onChange={(event) => { setBuildHint(event.target.value) }} /></label>
      <label>{t('scopeNote')}<textarea value={scopeNote} placeholder={t('scopeNotePlaceholder')} disabled={locked}
        onChange={(event) => { setScopeNote(event.target.value) }} /></label>
    </div>
    <div className={css.actions}>
      <button disabled={!canPreflight} onClick={() => { void preflight() }}>
        {busy === 'preflight' ? t('preflighting') : t('preflight')}</button>
      <button className={css.primary} disabled={!canCreate && request.current === undefined} onClick={() => { void create() }}>
        {busy === 'create' ? t('creating') : locked ? t('retry') : t('start')}</button>
    </div>
    {catalog && <section className={css.catalog} aria-label={t('sourceReady')}>
      <strong>{t('sourceReady')}</strong>
      <CatalogRow label={t('availableAnalyzers')} values={catalog.analyzers.map(item => item.title)} empty={t('none')} />
      <CatalogRow label={t('availableValidators')} values={catalog.dynamicValidators.map(item => item.title)} empty={t('none')} />
      <CatalogRow label={t('availableReviewers')} values={catalog.reviewWorkers.map(item => item.title)} empty={t('none')} />
      <p className={css.runtimePolicy}>{t('runtimePolicy')}</p>
    </section>}
  </section>
}

function CatalogRow({ label, values, empty }: { readonly label: string; readonly values: readonly string[]; readonly empty: string }) {
  return <div className={css.catalogRow}><span>{label}</span><strong>{values.length ? values.join(', ') : empty}</strong></div>
}
