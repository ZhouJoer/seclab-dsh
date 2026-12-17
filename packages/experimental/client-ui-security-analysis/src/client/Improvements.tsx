/** Lightweight engineering suggestions and portable coding-AI handoff. @module */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { zipSync, strToU8 } from 'fflate/browser'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, IconChevronDownOutlineRegular, Menu, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EvolutionView, EvolutionBundle, EvolutionProposal, EvolutionProposalId } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { NS, SecurityKey } from './locales.ts'
import css from './Improvements.module.css'

/** Operator-only improvement RPCs and shell-hosted notifications. */
export interface ImprovementActions {
  analyzeImprovements: (input: string) => Promise<EvolutionView>
  updateImprovement(this: void, input: string): Promise<EvolutionView>
  exportImprovement(this: void, id: string): Promise<EvolutionBundle>
  followImprovements: (signal: AbortSignal) => AsyncIterable<EvolutionView>
  notifyImprovement: (text: string) => void
}
/** Create notification state that outlasts panel navigation.
 * @returns controller shared by actions and the shell overlay. */
export function improvementNotifications() {
  const state = createSnapshotStore<{ id: number; text: string } | null>(null)
  let serial = 0
  return {
    read: () => state.getSnapshot(),
    subscribe: (listener: () => void) => state.subscribe(listener),
    push: (text: string) => { state.set({ id: ++serial, text }) },
    dismiss: () => { state.set(null) },
  }
}
/** Render feedback outside the navigable panel.
 * @param props - plugin-owned notification controller.
 * @returns shared toast after an operation settles. */
export function ImprovementToast({ notifications }: { notifications: ReturnType<typeof improvementNotifications> }) {
  const value = useSyncExternalStore(notifications.subscribe, notifications.read)
  return value ? <Toast key={value.id} text={value.text} onDone={notifications.dismiss} /> : null
}
const progressLabels = { open: 'evoOpen', modified: 'evoModified', verified: 'evoVerified', ignored: 'evoIgnored' } as const
const runLabels = { queued: 'evoQueued', running: 'evoRunning', completed: 'evoCompleted', failed: 'evoFailed', cancelled: 'evoCancelled', interrupted: 'evoInterrupted' } as const

type ProposalChange =
  | { kind: 'status'; proposalId: EvolutionProposalId; status: EvolutionProposal['status'] }
  | { kind: 'delete'; proposalId: EvolutionProposalId }
  | { kind: 'receipt'; receipt: unknown }
type ProposalActions = PropsLocale<typeof NS> & {
  busy: boolean
  update(this: void, change: ProposalChange): void
}
const statusActions = { open: 'evoRestore', modified: 'evoMarkModified', verified: 'evoConfirmVerified', ignored: 'evoIgnore' } as const

function StatusButton({ proposalId, status, update, busy, t }: ProposalActions & {
  proposalId: EvolutionProposalId
  status: EvolutionProposal['status']
}) {
  const change = useCallback(() => { update({ kind: 'status', proposalId, status }) }, [update, proposalId, status])
  return <Button size="sm" disabled={busy} onClick={change}>{t(statusActions[status])}</Button>
}

function ProposalSummary({ item, expanded, deleting, setDeleting, toggleDetails, exportTask, update, busy, t }: ProposalActions & {
  item: EvolutionProposal
  expanded: boolean
  deleting: boolean
  setDeleting(this: void, id: string): void
  toggleDetails(this: void, id: EvolutionProposalId): void
  exportTask(this: void, id: EvolutionProposalId, format: 'copy' | 'download'): void
}) {
  const { id } = item
  const deleteButton = useRef<HTMLButtonElement>(null)
  const toggle = useCallback(() => { toggleDetails(id) }, [toggleDetails, id])
  const copy = useCallback(() => { exportTask(id, 'copy') }, [exportTask, id])
  const download = useCallback(() => { exportTask(id, 'download') }, [exportTask, id])
  const requestDelete = useCallback(() => { setDeleting(id) }, [setDeleting, id])
  const cancelDelete = useCallback(() => { setDeleting(''); deleteButton.current?.focus() }, [setDeleting])
  const confirmDelete = useCallback(() => { update({ kind: 'delete', proposalId: id }) }, [update, id])
  return <>
    <button className={css.title} aria-expanded={expanded} onClick={toggle}>
      <span>{item.title}</span><span>{t(progressLabels[item.status])}</span>
    </button>
    <p>{item.problem}</p><p className={css.meta}>{t('evoSourceTask')} {new Set(item.occurrences.map(source => source.projectId)).size} · {t('evoObservations')} {item.occurrences.length}</p>
    <p className={css.meta}>{t('evoUpdatedAt')} <time dateTime={new Date(item.updatedAt).toISOString()}>{new Date(item.updatedAt).toLocaleString()}</time></p>
    {item.needsReview && <p>{t('evoReviewAgain')}</p>}
    <div className={css.actions}>
      <Button variant="outline" size="sm" aria-expanded={expanded} onClick={toggle}>{t(expanded ? 'evoHideDetails' : 'evoShowDetails')}</Button>
      <Button size="sm" disabled={busy} onClick={copy}>{t('evoCopy')}</Button>
      <Button size="sm" disabled={busy} onClick={download}>{t('evoDownload')}</Button>
      {(['open', 'modified', 'verified', 'ignored'] as const).map(status => status !== item.status
        && <StatusButton key={status} proposalId={id} status={status} busy={busy} update={update} t={t} />)}
      <Button ref={deleteButton} variant="outline" size="sm" className={css.deleteAction} disabled={busy}
        aria-expanded={deleting} onClick={requestDelete}>{t('evoDelete')}</Button>
    </div>
    {deleting && <div className={css.confirmation} role="group" aria-label={t('evoDeleteConfirm')}>
      <strong>{t('evoDeleteConfirm')} · {item.title}</strong><p>{t('evoDeleteHint')}</p>
      <div className={css.actions}><Button disabled={busy} onClick={cancelDelete}>{t('cancel')}</Button>
        <Button variant="outline" className={css.deleteAction} disabled={busy} onClick={confirmDelete}>{t('evoDeleteConfirm')}</Button></div>
    </div>}
  </>
}

/** Render the global pool or one task's suggestions without creating analysis Sessions.
 * @param props - authenticated operations, task filter and localized copy.
 * @returns suggestions, evidence, coding tasks and explicit progress controls. */
export function Improvements(props: ImprovementActions & PropsLocale<typeof NS> & {
  projectId?: string
  disabled?: boolean
  tasks?: { id: string; title: string }[]
}) {
  const { t, projectId } = props
  const [view, setView] = useState<EvolutionView>()
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [taskFilter, setTaskFilter] = useState('')
  const [taskMenuOpen, setTaskMenuOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [deleting, setDeleting] = useState('')
  const queryInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState({ summary: '', reference: '', command: '', result: '', remaining: '' })
  const [receipt, setReceipt] = useState('')
  const [validation, setValidation] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    setFailed(false)
    void (async () => {
      try { for await (const next of props.followImprovements(abort.signal)) { if (abort.signal.aborted) break; setView(next) } }
      catch { if (!abort.signal.aborted) setFailed(true) }
    })()
    return () => { abort.abort() }
  }, [props.followImprovements, refresh])
  const perform = useCallback(async (action: () => Promise<unknown>, success: SecurityKey) => {
    setBusy(true)
    try { await action(); props.notifyImprovement(t(success)) }
    catch { props.notifyImprovement(t('evoActionFailed')) }
    finally { setBusy(false) }
  }, [props.notifyImprovement, t])
  const expectedRevision = view?.revision
  const analyze = useCallback(() => {
    if (!projectId || expectedRevision === undefined) return
    void perform(async () => {
      setView(await props.analyzeImprovements(JSON.stringify({ projectId, operationId: randomUUID(), expectedRevision })))
    }, 'evoRequested')
  }, [projectId, expectedRevision, perform, props.analyzeImprovements])
  const update = useCallback((action: ProposalChange) => {
    if (expectedRevision === undefined) return
    void perform(async () => {
      setView(await props.updateImprovement(JSON.stringify({ operationId: randomUUID(), expectedRevision, action })))
      if (action.kind === 'delete') {
        setDeleting(''); setSelected(''); queryInput.current?.focus()
      }
    }, action.kind === 'delete' ? 'evoDeleted' : 'evoSaved')
  }, [expectedRevision, perform, props.updateImprovement])
  const retry = useCallback(() => { setRefresh(value => value + 1) }, [])
  const closeTaskMenu = useCallback(() => { setTaskMenuOpen(false) }, [])
  const selectTask = useCallback((id: string) => { setTaskFilter(id); setTaskMenuOpen(false) }, [])
  const toggleTaskMenu = useCallback(() => { setTaskMenuOpen(open => !open) }, [])
  const filter = projectId ?? taskFilter
  const proposals = view?.proposals.filter(item => (!filter || item.occurrences.some(source => source.projectId === filter))
    && (!status || item.status === status) && [item.title, item.component, item.problem, item.change].join(' ').toLowerCase().includes(query.toLowerCase())) ?? []
  const tasks = [...new Set(view?.proposals.flatMap(item => item.occurrences.map(source => source.projectId)) ?? [])]
  const run = view?.runs.filter(item => item.projectId === projectId).at(-1)
  const exportTask = useCallback((id: EvolutionProposalId, format: 'copy' | 'download') => {
    void perform(async () => {
      const bundle = await props.exportImprovement(id)
      if (format === 'copy') return navigator.clipboard.writeText(bundle.markdown)
      const bytes = zipSync({ 'TASK.md': strToU8(bundle.markdown), 'proposal.json': strToU8(bundle.proposal), 'result.template.json': strToU8(bundle.receipt) })
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = `improvement-${id}.zip`; anchor.click(); URL.revokeObjectURL(url)
    }, format === 'copy' ? 'evoCopied' : 'evoDownloaded')
  }, [props.exportImprovement, perform])
  const fields = [['summary', 'evoSummary'], ['reference', 'evoReference'], ['command', 'evoTestCommand'],
    ['result', 'evoTestResult'], ['remaining', 'evoRemaining']] as const
  const toggleDetails = useCallback((id: EvolutionProposalId) => {
    setSelected(current => current === id ? '' : id); setDeleting(''); setValidation(''); setReceipt(''); setDraft({ summary: '', reference: '', command: '', result: '', remaining: '' })
  }, [])
  const importReceipt = useCallback(() => {
    let value: unknown
    try { value = JSON.parse(receipt) } catch { setValidation(t('evoInvalidReceipt')); return }
    update({ kind: 'receipt', receipt: value })
  }, [receipt, update, t])
  return <section className={css.root} aria-label={t('evoTitle')}>
    <header className={css.header}><h2>{t('evoTitle')}</h2>
      {projectId && <Button variant="primary" size="sm" disabled={busy || props.disabled || !view || run?.status === 'queued' || run?.status === 'running'}
        onClick={analyze}>{t(run?.status === 'failed' || run?.status === 'interrupted' || run?.status === 'cancelled' ? 'evoRetry' : 'evoAnalyze')}</Button>}
    </header>
    {projectId && <p role="status">{run ? t(runLabels[run.status]) : t('evoIdle')}{run?.status === 'completed' && run.proposalIds.length === 0 ? ` · ${t('evoNoNew')}` : ''}</p>}
    {run?.detail && <details><summary>{t('evoRunDetail')}</summary><p>{run.detail}</p></details>}
    {!!run?.gaps?.length && <details><summary>{t('evoEvidence')}</summary>{run.gaps.map(gap => <p key={gap}>{gap}</p>)}</details>}
    {failed && <div role="alert">{t('evoLoadFailed')} <Button onClick={retry}>{t('refresh')}</Button></div>}
    {!view && !failed && <div className={css.skeleton} aria-label={t('loading')}><div /><div /><div /></div>}
    {view && <>
      <div className={css.filters}>
        <label>{t('query')}<input ref={queryInput} value={query} onChange={(event) => { setQuery(event.target.value) }} /></label>
        <label>{t('evoProgress')}<select value={status} onChange={(event) => { setStatus(event.target.value) }}>
          <option value="">{t('dashboardAll')}</option>{Object.entries(progressLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        {!projectId && <div className={css.taskFilter}><span>{t('evoSourceTask')}</span>
          <Menu open={taskMenuOpen} onClose={closeTaskMenu} portal autoFocus
            className={css.taskMenu} listClassName={css.taskMenuList} selectedId={taskFilter}
            items={[{ id: '', label: t('evoAllTasks') }, ...tasks.map(id => ({ id, label: <span className={css.taskOption}>{props.tasks?.find(task => task.id === id)?.title ?? id}</span> }))]}
            onSelect={selectTask}
            anchor={<Button variant="outline" className={css.taskSelector} aria-label={t('evoSourceTask')}
              aria-haspopup="menu" aria-expanded={taskMenuOpen} onClick={toggleTaskMenu}>
              <span>{taskFilter ? props.tasks?.find(task => task.id === taskFilter)?.title ?? taskFilter : t('evoAllTasks')}</span>
              <IconChevronDownOutlineRegular size={14} />
            </Button>} />
        </div>}
      </div>
      {!proposals.length && <p className={css.empty}>{t('evoEmpty')}</p>}
      {proposals.map(item => <article key={item.id} className={css.card}>
        <ProposalSummary t={t} item={item} busy={busy} expanded={selected === item.id} deleting={deleting === item.id}
          setDeleting={setDeleting} toggleDetails={toggleDetails} exportTask={exportTask} update={update} />
        {selected === item.id && <div className={css.detail}>
          <h3>{t('conditions')}</h3><p>{item.conditions}</p><h3>{t('evoChange')}</h3><p>{item.change}</p>
          <p>{t('evoComponent')} {item.component}</p>{item.uncertainty && <p>{t('evoUncertainty')} {item.uncertainty}</p>}
          <h3>{t('evoAcceptance')}</h3><ul>{item.acceptance.map((line, index) => <li key={index}>{line}</li>)}</ul>
          <details><summary>{t('evoEvidence')}</summary>{item.occurrences.map(source => <div key={source.projectId + source.source.id}>
            <p>{source.projectId} · {source.source.id} · {source.version}{source.source.truncated ? ` · ${t('evoClipped')}` : ''}</p><pre>{source.source.excerpt}</pre>
          </div>)}</details>
          <details><summary>{t('evoReceipt')}</summary><p>{t('evoReceiptHint')}</p>
            <form className={css.form} onSubmit={(event) => {
              event.preventDefault()
              update({ kind: 'receipt', receipt: { version: 1, proposalId: item.id, proposalRevision: item.revision, summary: draft.summary,
                references: draft.reference ? [draft.reference] : [],
                tests: draft.command ? [{ command: draft.command, result: draft.result }] : [],
                remaining: draft.remaining ? [draft.remaining] : [] } })
            }}>
              {fields.map(([key, label]) => <label key={key}>{t(label)}<textarea required={key === 'summary' || key === 'result' && !!draft.command}
                value={draft[key]} onChange={(event) => { setDraft({ ...draft, [key]: event.target.value }) }} /></label>)}
              <Button type="submit" disabled={busy}>{t('evoSaveReceipt')}</Button>
            </form>
            <label className={css.import}>{t('evoImport')}<input type="file" accept=".json,application/json" onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void file.text().then(setReceipt).catch(() => { setValidation(t('evoInvalidReceipt')) })
            }} /><textarea value={receipt} onChange={(event) => { setReceipt(event.target.value); setValidation('') }} /></label>
            {validation && <p role="alert">{validation}</p>}
            <Button disabled={busy || !receipt.trim()} onClick={importReceipt}>{t('evoImport')}</Button>
          </details>
          {!!item.receipts.length && <details><summary>{t('evoHistory')} {item.receipts.length}</summary>{item.receipts.map((entry, index) => <div key={index}><p>{entry.summary}</p>
            {entry.tests.map((test, i) => <pre key={i}>{test.command}{'\n'}{test.result}</pre>)}</div>)}</details>}
        </div>}
      </article>)}
    </>}
  </section>
}
