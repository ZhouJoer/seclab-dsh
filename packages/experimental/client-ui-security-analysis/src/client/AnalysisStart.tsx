/** Save analysis materials before opening the native composer or sending immediately. @module */
import { useCallback, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MaterialPanel, type MaterialSelection } from './MaterialPanel.tsx'
import { ToolPreferences, type ToolPreferenceActions } from './ToolPreferences.tsx'
import type { AnalysisModuleDescriptor, TaskContext } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { ModuleSelectionFields } from './ModuleSelection.tsx'
import { resolveModuleSelection, type ModuleSelection } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { TaskContextFields, taskContextIssue } from './TaskContextFields.tsx'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { NS } from './locales.ts'
import css from './Workbench.module.css'

/** Task preparation and native conversation submission are separate retry steps. */
export interface AnalysisStartProps extends PropsLocale<typeof NS> {
  disabled: boolean
  environments: { id: string; label: string; kind: string; cwd?: string | undefined }[]
  modules?: readonly AnalysisModuleDescriptor[] | undefined
  workspaceEnvironmentIds?: readonly string[] | undefined
  limits: { bytes: number; entries: number } | undefined
  /** Host directories whose contents the deployment allows importing. */
  importRoots?: readonly string[] | undefined
  defaultTaskContext?: TaskContext | undefined
  taskContextMaxBytes: number | undefined
  toolPreferences?: ToolPreferenceActions & { sessionId: SessionId }
  prepare(input: {
    operationId: string
    material?: MaterialSelection
    title: string
    objective: string
    environmentId: string
    environmentIds: string[]
    taskContext: TaskContext | null
    moduleSelection: ModuleSelection
    target?: { origin: string; pathPrefix: string; allowedAddresses: string[] }
  }): Promise<void>
  send(objective: string): Promise<void>
  continueInChat(objective: string): void | Promise<void>
  started(): void
}

/** Ordered environment selection for kind-aware defaults: the workspace's curated pool when set, every configured environment otherwise.
 * @param props - configured environments and optional workspace selection.
 * @returns environments in preference order.
 */
function preferenceOrder(props: AnalysisStartProps): AnalysisStartProps['environments'] {
  const pool = props.workspaceEnvironmentIds
  if (!pool?.length) return props.environments
  return pool.flatMap((id) => {
    const environment = props.environments.find(item => item.id === id)
    return environment ? [environment] : []
  })
}

/** Default the primary environment by task kind: HTTP targets prefer Docker, other work prefers local analysis.
 * @param props - configured environments and optional workspace selection.
 * @param webTarget - whether the operator declared an HTTP target for this task.
 * @returns default primary environment, or undefined when none matches.
 */
function defaultEnvironment(props: AnalysisStartProps, webTarget: boolean): AnalysisStartProps['environments'][number] | undefined {
  const order = preferenceOrder(props)
  return (webTarget ? order.find(item => item.kind === 'docker') : undefined) ?? order.find(item => item.kind === 'local')
}

/** Render the material, objective and start flow, retaining a prepared task on send failure.
 * @param props - configured environments and authenticated task actions.
 * @returns analysis entry form. */
export function AnalysisStart(props: AnalysisStartProps) {
  const { t } = props
  const [selection, setSelection] = useState<{ material: MaterialSelection; title: string }>()
  const [objective, setObjective] = useState('')
  const [origin, setOrigin] = useState(''); const [pathPrefix, setPathPrefix] = useState('/'); const [addresses, setAddresses] = useState('')
  const [environment, setEnvironment] = useState<string>()
  const [prepared, setPrepared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [preferencesReady, setPreferencesReady] = useState(true)
  const [error, setError] = useState('')
  const [contextOverride, setContextOverride] = useState<TaskContext | null>()
  const [moduleSelection, setModuleSelection] = useState(() => resolveModuleSelection())
  const taskContext = contextOverride === undefined ? props.defaultTaskContext ?? null : contextOverride
  const attempt = useRef<{ payload: string; operationId: string } | undefined>(undefined)
  const environmentId = environment ?? defaultEnvironment(props, origin.trim() !== '')?.id ?? ''
  const environmentIds = [...new Set([environmentId, preferenceOrder(props).find(item => item.kind === 'local')?.id]
    .filter((id): id is string => !!id))]
  const locked = props.disabled || busy || prepared
  const cannotStart = props.disabled || busy || selecting || !preferencesReady || !objective.trim()
    || !props.environments.some(item => item.id === environmentId)
    || props.taskContextMaxBytes === undefined || !!taskContextIssue(taskContext, props.taskContextMaxBytes)
  const files = selection?.material.kind === 'files' && !selection.material.directory ? selection.material.files : undefined
  const remaining = props.limits && files ? {
    entries: props.limits.entries - files.length,
    bytes: props.limits.bytes - files.reduce((sum, file) =>
      sum + file.base64.length * 3 / 4 - (file.base64.match(/=*$/)?.[0].length ?? 0), 0),
  } : props.limits
  const start = async (sendImmediately: boolean) => {
    setBusy(true); setError('')
    try {
      if (!prepared) {
        const input = { ...selection, title: selection?.title ?? objective.trim().split('\n').slice(0, 1).join(''),
          objective: objective.trim(), environmentId, environmentIds, taskContext, moduleSelection,
          ...(origin.trim() ? { target: { origin: origin.trim(),
            pathPrefix, allowedAddresses: addresses.split(/\s+/u).filter(Boolean) } } : {}) }
        const payload = JSON.stringify(input)
        if (attempt.current?.payload !== payload) attempt.current = { payload, operationId: randomUUID() }
        await props.prepare({ ...input, operationId: attempt.current.operationId })
        setPrepared(true)
      }
      if (sendImmediately) await props.send(objective.trim())
      else await props.continueInChat(objective.trim())
      props.started()
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const submitMaterials = useCallback((material: MaterialSelection, title: string): Promise<void> => {
    setSelection(selection && files && material.kind === 'files'
      ? { material: { ...material, files: [...files, ...material.files] }, title: selection.title }
      : { material, title })
    return Promise.resolve()
  }, [selection, files])
  return <section className={css.taskSummary}>
    <h2>{t('newAnalysis')}</h2><p>{t('simpleStartHint')}</p>
    <p className={css.summaryHint}>{t('analysisRecordHint')}</p>
    <details><summary>{t('httpTargets')}</summary><fieldset className={css.httpFields} disabled={locked}>
      <label className={css.field}>{t('httpOrigin')}<input value={origin} onChange={(event) =>{  setOrigin(event.target.value) }} /></label>
      <label className={css.field}>{t('httpPrefix')}<input value={pathPrefix} onChange={(event) =>{  setPathPrefix(event.target.value) }} /></label>
      <label className={css.field}>{t('httpAddresses')}<textarea value={addresses} onChange={(event) =>{  setAddresses(event.target.value) }} /></label>
    </fieldset></details>
    <label className={css.field}>{t('analysisRequest')}<textarea rows={3} value={objective} disabled={locked}
      placeholder={t('analysisRequestHint')} onChange={(event) => { setObjective(event.target.value) }} /></label>
    <ModuleSelectionFields t={t} value={moduleSelection} modules={props.modules ?? []}
      onChange={setModuleSelection} disabled={locked} />
    <details><summary>{t('taskContextTitle')}</summary>
      <label className={css.resourceOption}><input type="checkbox" checked={contextOverride === undefined} disabled={locked}
        onChange={(event) => { setContextOverride(event.target.checked ? undefined : taskContext) }} />{t('taskContextUseDefaults')}</label>
      <p className={css.summaryHint}>{(taskContext?.authorization?.scope || taskContext?.background || t('taskContextEmpty')).slice(0, 120)}</p>
      {props.taskContextMaxBytes !== undefined && <TaskContextFields t={t} value={taskContext}
        maxBytes={props.taskContextMaxBytes} disabled={locked} onChange={setContextOverride} />}
    </details>
    {selection && <div role="status" className={css.materialPanel}><p>{t('selectedMaterial')}</p>
      {selection.material.kind === 'files' ? <ul>{selection.material.files.map((file, index) => <li key={index}>{file.name}</li>)}</ul> : <p>{selection.title}</p>}
      <button disabled={locked || selecting} onClick={() => { setSelection(undefined) }}>{t('removeSelection')}</button></div>}
    {(!selection || files) && <MaterialPanel t={t} disabled={locked} limits={remaining} filesOnly={!!files} onBusyChange={setSelecting}
      submit={submitMaterials} />}

    {props.environments.length === 0 ? !props.disabled && <p role="alert" className={css.error}>{t('noAnalysisEnvironment')}</p> : <>
      {environmentId ? environmentIds.map((id, index) => <p className={css.summaryHint} key={id}>
        {t(index ? 'additionalEnvironment' : 'runOn')} {props.environments.find(item => item.id === id)?.label ?? id}
      </p>) : <p className={css.summaryHint}>{t('chooseAnalysisEnvironment')}</p>}
      <details open={!environmentId}><summary>{t('analysisOptions')}</summary>
        <label className={css.field}>{t('environment')}<select value={environmentId} disabled={locked}
          onChange={(event) => { setEnvironment(event.target.value) }}><option value="">{t('notSelected')}</option>
          {props.environments.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {props.toolPreferences && <ToolPreferences {...props.toolPreferences} t={t}
          disabled={locked} onReadyChange={setPreferencesReady} />}
      </details></>}
    {prepared && <p>{t('analysisPrepared')}</p>}
    {error && <p role="alert" className={css.error}>{error}</p>}
    <div className={css.taskActions}><button className={css.primaryAction}
      disabled={cannotStart}
      onClick={() => void start(false)}>{t('saveAnalysisAndChat')}</button>
    <button disabled={cannotStart}
      onClick={() => void start(true)}>{t(prepared ? 'retryAnalysis' : 'startAnalysis')}</button></div>
  </section>
}
