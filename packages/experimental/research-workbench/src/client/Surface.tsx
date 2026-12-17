/** Shared bottom and modal reader; all reads use framework resource props. @module */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { FactoryComponentPropsOf, PropsRuntime, PropsRenderFactories, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { Button, FileTypeIcon, Modal, DiffBlock, CodeBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ResearchDirectory } from '../types.ts'
import type { ResearchContent } from './contract.ts'
import type { ResearchDocument } from './store.ts'
import './slots.ts'
import { DockSurface, FloatLayer, type TabRecord } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { researchDock } from './docking.ts'
import css from './Surface.module.css'

const Editor = lazy(() => import('./Editor.tsx'))
type Props = FactoryComponentPropsOf<'research.surface'>
type DocumentProps = Props & { doc: ResearchDocument }
function address(doc: ResearchDocument) { return `dsh-resource://research/read?${new URLSearchParams({ id: doc.resource.id, epoch: String(doc.epoch) })}` }

/** Frame-owned bottom occurrence. @param props - renderer factory dispatch. @returns research surface. */
export function Bottom(props: PropsRuntime<'shell.bottom'> & PropsRenderFactories) { return props.renderFactorySlot('research.surface', { overlay: false }) }
/** Floating occurrence sharing the same factory state. @param props - renderer factory dispatch. @returns fullscreen surface. */
export function Overlay(props: PropsRuntime<'shell.overlay'> & PropsRenderFactories) { return props.renderFactorySlot('research.surface', { overlay: true }) }
/** Insert one selection without submission or draft replacement.
 * @param props - exact Session input actions and selected source text.
 * @returns explicit insertion button. */
export function Reference(props: PropsRuntime<'research.reference'> & PropsLocale<'research-workbench'>) {
  const { inputActions, text, report, t } = props
  const insert = useCallback(() => {
    const captured = inputActions.captureInsertion()
    if (!inputActions.insertText(text, captured)) report(t('referenceFailed'))
    else inputActions.persistDraft()
  }, [inputActions, text, report, t])
  return <Button size="sm" disabled={!text} onClick={insert}>{t('reference')}</Button>
}

type DirectoryEntry = ResearchDirectory['entries'][number]
function FileButton({ entry, onOpen }: { entry: DirectoryEntry; onOpen: (entry: DirectoryEntry) => void }) {
  const open = useCallback(() => { onOpen(entry) }, [entry, onOpen])
  return <Button size="sm" title={entry.path} onClick={open}>{entry.directory ? '▸ ' : ''}{entry.name}</Button>
}

function Files(props: Props) {
  const { open } = props
  const sessionId = props.useView(value => value.session?.sessionId)
  const [path, setPath] = useState('')
  const [retry, setRetry] = useState(0)
  const listing = props.useResource<'research-directory'>(sessionId ? `dsh-resource://research-directory/list?${new URLSearchParams({ session: sessionId, path, retry: String(retry) })}` : '')
  const root = listing.value?.root
  const goToRoot = useCallback(() => { setPath('') }, [])
  const refresh = useCallback(() => {
    goToRoot()
    setRetry(value => value + 1)
  }, [goToRoot])
  const openEntry = useCallback((entry: DirectoryEntry) => {
    if (entry.directory) { setPath(entry.path); return }
    if (!root || !sessionId) return
    open({ source: 'file', id: JSON.stringify(['file', sessionId, root, entry.path]), group: JSON.stringify(['file', sessionId, root]),
      label: entry.name, sessionId, locator: { path: entry.path, root } })
  }, [open, root, sessionId])
  if (!sessionId) return <p>{props.t('noSession')}</p>
  return <nav className={css.files} aria-label={props.t('tree')}>
    <Button size="sm" onClick={refresh}>{props.t('refresh')}</Button>
    {path && <Button size="sm" onClick={goToRoot}>{props.t('parent')}</Button>}
    {listing.status === 'loading' && <p role="status">{props.t('loading')}</p>}
    {listing.status === 'failed' && <p role="alert">{props.t('failed')}</p>}
    {listing.value?.truncated && <p>{props.t('incomplete')}</p>}
    {listing.value?.entries.map(entry => <FileButton key={entry.path} entry={entry} onOpen={openEntry} />)}
  </nav>
}

function Comparison(props: DocumentProps & { content: ResearchContent; baseline: ResearchDocument }) {
  const read = props.useResource<'research'>(address(props.baseline))
  const before = props.baseline.original ?? read.value
  if (!before) return <p>{props.t('loading')}</p>
  if (before.media || props.content.media) return <p>{props.t('textOnly')}</p>
  if (!before.complete || !props.content.complete) return <p>{props.t('incomplete')}</p>
  return <>
    <p className={css.origins}>
      {props.baseline.resource.label} · {before.version} → {props.doc.resource.label} · {props.content.version}
    </p>
    <TextDiff {...props} before={before.text} after={props.content.text} />
  </>
}
function TextDiff(props: Props & { doc: ResearchDocument; before: string; after: string }) {
  const diffs = [{ path: props.doc.resource.label, oldText: props.before, newText: props.after }]
  return <DiffBlock diffs={diffs} maxLines={200}
    labels={{ copy: props.t('copy'), copied: props.t('copied'), collapse: props.t('collapse'), collapseAria: props.t('collapse'),
      expand: () => props.t('fullscreen'), expandAria: () => props.t('fullscreen'), codeLabel: props.t('raw'), wrapLabel: props.t('wrap'), unwrapLabel: props.t('unwrap') }} />
}

function Document(props: DocumentProps) {
  const { doc, actions, t, open, openChat, save: saveResource } = props
  const { resource, draft: pendingDraft, epoch } = doc
  const { id, label } = resource
  const state = props.useStore(value => value)
  const session = props.useView(value => value.session)
  const read = props.useResource<'research'>(address(doc))
  const content = doc.original ?? read.value
  const [closing, setClosing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [diff, setDiff] = useState(false)
  const [records, setRecords] = useState(false)
  const [query, setQuery] = useState('')
  const area = useRef<HTMLTextAreaElement | null>(null)
  const dirty = pendingDraft !== undefined && pendingDraft !== doc.original?.text
  const draft = pendingDraft ?? content?.text ?? ''
  const reading = useRef(doc)
  reading.current = doc
  const restoreReader = useCallback((node: HTMLTextAreaElement | null) => {
    area.current = node
    if (!node) return
    const document = reading.current
    const line = document.selection?.from ?? document.resource.line ?? 1
    const start = draft.split('\n').slice(0, line - 1).reduce((length, text) => length + text.length + 1, 0)
    node.setSelectionRange(start, start + (document.selection?.text.length ?? 0))
    node.scrollTop = document.scroll || (line - 1) * 20.8
  }, [draft])
  const save = useCallback(async (close: boolean) => {
    if (!content || pendingDraft === undefined || saving) return
    setSaving(true)
    try {
      const result = await saveResource(resource, content, pendingDraft)
      if (!result.ok) { actions.notice(`${t('saveFailed')} (${result.error.code})`); return }
      actions.saved(resource.id, pendingDraft, result.value)
      actions.notice(t('saved'))
      if (close) actions.close(resource.id, pendingDraft)
    } catch (error) { actions.notice(`${t('saveFailed')} ${error instanceof Error ? error.message : String(error)}`) }
    finally { setSaving(false) }
  }, [actions, content, pendingDraft, resource, saveResource, saving, t])
  const saveDraft = useCallback(() => { void save(false) }, [save])
  const saveAndClose = useCallback(() => { void save(true) }, [save])
  const closeNow = useCallback(() => { actions.close(id) }, [actions, id])
  const close = useCallback(() => {
    if (dirty) setClosing(true)
    else closeNow()
  }, [dirty, closeNow])
  const cancelClose = useCallback(() => { setClosing(false) }, [])
  const edit = useCallback(() => { if (content) actions.edit(id, content) }, [actions, id, content])
  const discard = useCallback(() => { actions.discard(id) }, [actions, id])
  const refresh = useCallback(() => { actions.refresh(id) }, [actions, id])
  const toggleDiff = useCallback(() => { setDiff(value => !value) }, [])
  const toggleRecords = useCallback(() => { setRecords(value => !value) }, [])
  const compare = useCallback(() => {
    if (content) actions.baseline(id, { ...content, text: draft })
  }, [actions, id, content, draft])
  const compareCurrent = useCallback(() => {
    compare()
    open({ ...resource, id: `${resource.id}:current:${epoch}`, label: `${resource.label} (${t('current')})` })
  }, [compare, open, resource, epoch, t])
  const showChat = useCallback(() => { openChat(resource) }, [openChat, resource])
  const currentPath = content?.currentPath
  const sessionId = session?.sessionId
  const openCurrentFile = useCallback(() => {
    if (!currentPath || !sessionId) return
    const fileId = JSON.stringify(['file', sessionId, currentPath])
    open({ source: 'file', id: fileId, group: fileId, label, sessionId, locator: { path: currentPath } })
  }, [open, currentPath, sessionId, label])
  const findNext = useCallback(() => {
    const target = area.current
    if (!target) return
    const next = draft.indexOf(query, target.selectionEnd)
    const start = next >= 0 ? next : draft.indexOf(query)
    if (start >= 0) { target.focus(); target.setSelectionRange(start, start + query.length) }
  }, [draft, query])
  const scroll = useCallback((position: number) => { actions.scroll(id, position) }, [actions, id])
  const change = useCallback((text: string) => { actions.change(id, text) }, [actions, id])
  const select = useCallback((text: string, from: number, to: number) => {
    actions.selection(id, { text, from, to })
  }, [actions, id])
  const selected = doc.selection
  const quote = selected?.text && content ? `\n[${doc.resource.label}] ${doc.resource.source}:${JSON.stringify(doc.resource.locator)} @ ${content.version} L${selected.from}-${selected.to}${dirty ? ` (${t('dirty')})` : ''}\n${selected.text.split('\n').map(line => `> ${line}`).join('\n')}\n` : ''
  const baseline = state.documents.find(item => item.resource.id === state.comparison && item.resource.id !== doc.resource.id)
  const available = state.sources.includes(doc.resource.source)
  if (content?.media) return <article className={css.document}>
    <p className={css.origins}>{doc.resource.label} · {content.version.slice(0, 16)} · {t('readonly')}</p>
    {content.media.missingFonts.length > 0 && <p role="status" className={css.notice}>{t('missingFonts', { fonts: content.media.missingFonts.join(', ') })}</p>}
    <div className={css.media}>
      {content.media.kind === 'pdf' ? props.renderFactorySlot('document.pdf', { data: content.media.data, identity: `${doc.resource.id}:${content.version}` }, { fallback: <p>{t('previewUnavailable')}</p> })
        : <ImagePreview media={content.media} label={doc.resource.label} />}
    </div>
  </article>
  return <article className={css.document}>
    <div className={css.toolbar}>

      {content?.file?.writable && pendingDraft === undefined && available && <Button size="sm" onClick={edit}>{t('edit')}</Button>}
      {pendingDraft !== undefined && <>
        <Button size="sm" disabled={saving || !dirty || !available} onClick={saveDraft}>{t('save')}</Button>
        <Button size="sm" disabled={saving} onClick={discard}>{t('discard')}</Button>
        <Button size="sm" onClick={toggleDiff}>{t('draftDiff')}</Button>
      </>}
      {content?.complete && <Button size="sm" onClick={compare}>{t('compare')}</Button>}
      <Button size="sm" disabled={pendingDraft !== undefined} onClick={refresh}>{t('refresh')}</Button>
      <Button size="sm" disabled={saving} onClick={close}>{t('close')}</Button>
    </div>
    {!available && <p role="status">{t('unavailable')}</p>}
    {read.status === 'loading' && !content && <p role="status">{t('loading')}</p>}
    {read.status === 'failed' && <p role="alert">{t('failed')} <details><summary>{t('details')}</summary>{`${read.failure?.code ?? ''} ${read.failure?.message ?? ''}`}</details></p>}
    {content && <>
      <p className={css.origins} title={`${doc.resource.label} · ${content.version}`}>{content.file?.path ?? doc.resource.locator.path ?? doc.resource.label} · {content.version.slice(0, 16)} {content.file?.writable ? '' : t('readonly')} {dirty ? t('dirty') : ''}</p>
      {!content.complete && <p role="status">{t('incomplete')}</p>}
      <div className={css.toolbar}>
        {pendingDraft !== undefined && content.file && <Button size="sm" onClick={compareCurrent}>{t('current')}</Button>}
        {session ? <props.SessionProvider session={session}>{props.renderSlot('research.reference', { text: quote, report: actions.notice })}</props.SessionProvider>
          : <Button size="sm" disabled={!resource.sessionId} onClick={showChat}>{t('noSession')}</Button>}
        {currentPath && session && <Button size="sm" onClick={openCurrentFile}>{t('current')}</Button>}
        <label>{t('find')} <input value={query} onChange={(event) =>{  setQuery(event.target.value) }} /></label>
        <Button size="sm" disabled={!query} onClick={findNext}>{t('next')}</Button>
        {/jsonl?|ndjson/.test(content.language) && <Button size="sm" onClick={toggleRecords}>{records ? t('raw') : t('records')}</Button>}
      </div>
      <div className={css.content}>
        {diff && doc.original ? <TextDiff {...props} before={doc.original.text} after={draft} />
          : baseline ? <Comparison {...props} baseline={baseline} content={{ ...content, text: draft }} />
            : pendingDraft !== undefined ? <Suspense fallback={<p>{t('loading')}</p>}><Editor key={id}
              initial={draft} newline={content.file?.newline === 'crlf' ? 'crlf' : 'lf'} label={label}
              scroll={doc.scroll} onScroll={scroll} onChange={change} onSelection={select} /></Suspense>
              : records ? <ol>{(content.language === 'json' ? [draft] : draft.split(/\r?\n/)).map((line, index) => {
                let parsed: string
                try { parsed = JSON.stringify(JSON.parse(line), null, 2) } catch (error) { return <li key={index}><p>{t('invalidJson')} {index + 1}: {error instanceof Error ? error.message : String(error)}</p><pre>{line}</pre></li> }
                return <li key={index}><CodeBlock code={parsed} lang="json" copyLabel={t('copy')} copiedLabel={t('copied')} /></li>
              })}</ol>
                : <div className={css.reader}><pre aria-hidden="true" style={{ transform: `translateY(-${doc.scroll}px)` }}>{draft.split('\n').map((_, index) => index + 1).join('\n')}</pre><textarea ref={restoreReader} readOnly value={draft} aria-label={doc.resource.label} wrap="off"
                  onScroll={(event) =>{  actions.scroll(doc.resource.id, event.currentTarget.scrollTop) }}
                  onSelect={(event) => {
                    const field = event.currentTarget
                    actions.selection(doc.resource.id, { text: draft.slice(field.selectionStart, field.selectionEnd),
                      from: draft.slice(0, field.selectionStart).split('\n').length, to: draft.slice(0, field.selectionEnd).split('\n').length }) }} /></div>}
      </div>
    </>}
    <Modal open={closing} title={t('confirmClose')} closeLabel={t('cancel')} onClose={cancelClose}>
      <Button size="sm" disabled={saving || !available} onClick={saveAndClose}>{t('save')}</Button>
      <Button size="sm" disabled={saving} onClick={closeNow}>{t('discard')}</Button>
      <Button size="sm" onClick={cancelClose}>{t('cancel')}</Button>
    </Modal>
  </article>
}

function ImagePreview({ media, label }: { media: NonNullable<ResearchContent['media']>; label: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const value = URL.createObjectURL(new Blob([new Uint8Array(media.data)], { type: media.mediaType }))
    setUrl(value)
    return () => { URL.revokeObjectURL(value) }
  }, [media])
  return url ? <img className={css.image} src={url} alt={label} /> : null
}

function PanelButton({ id, title, active, onSelect }: { id: string; title: string; active: boolean; onSelect: Props['actions']['panel'] }) {
  const select = useCallback(() => { onSelect(id) }, [id, onSelect])
  return <Button size="sm" aria-pressed={active} onClick={select}>{title}</Button>
}

function canAddTab() { return false }
function renderTabTitle(tab: TabRecord) {
  return <span className={css.tabTitle}><FileTypeIcon size={16} path={tab.title} />{tab.title}</span>
}

/** Shared native docking chrome with independent floating document windows.
 * @param props - framework state, resources and localized actions.
 * @returns bottom tools, floating readers or narrow-screen fullscreen reader. */
export function Surface(props: Props) {
  const { actions } = props
  const state = props.useStore(value => value)
  const view = props.useView(value => value)
  const drag = useRef<{ y: number; height: number } | undefined>(undefined)
  const fullscreen = state.expanded && (state.fullscreen || view.narrow)
  const docking = researchDock(state, props, view.narrow)
  const groups = [...new Map(state.documents.map(doc => [doc.resource.group,
    doc.resource.locator.root ?? doc.resource.label])).entries()]
  const toggleFullscreen = useCallback(() => {
    if (view.narrow) actions.toggle()
    else actions.fullscreen(!state.fullscreen)
  }, [actions, view.narrow, state.fullscreen])
  const clearComparison = useCallback(() => { actions.compare(null) }, [actions])
  const renderTab = (tab: TabRecord) => {
    const doc = state.documents.find(item => item.resource.id === tab.contentId)
    return doc ? <Document key={doc.resource.id} {...props} doc={doc} /> : null
  }
  const canClose = (id: string) => {
    const doc = state.documents.find(item => item.resource.id === id)
    return doc?.draft === undefined || doc.draft === doc.original?.text
  }
  const native = { state: docking.layout, intents: docking.intents, labels: docking.labels, renderTab, canCloseTab: canClose }
  const floats = <div className={css.floats}><FloatLayer {...native} /></div>
  if (props.overlay && !fullscreen) return view.narrow ? null : floats
  if (!props.overlay && fullscreen) return <div className={css.launcher}>
    <Button size="sm" onClick={actions.toggle}>{props.t('title')}</Button>
  </div>
  const documentArea = <DockSurface {...native} canSplit={false} hideSplitWhenBlocked
    canAddTab={canAddTab} renderTabTitle={renderTabTitle} />
  const body = <section className={css.surface} style={fullscreen ? undefined : {
    height: state.expanded ? `${state.height}dvh` : 'auto',
  }} aria-label={props.t('title')}>
    {state.expanded && !fullscreen && <div className={css.resize} role="separator" aria-orientation="horizontal"
      aria-label={props.t('height')} aria-valuemin={20} aria-valuemax={50} aria-valuenow={state.height} tabIndex={0}
      onPointerDown={(event) => {
        drag.current = { y: event.clientY, height: state.height }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current) props.actions.height(drag.current.height + (drag.current.y - event.clientY) / window.innerHeight * 100)
      }}
      onPointerUp={(event) => {
        drag.current = undefined
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }} onPointerCancel={() => { drag.current = undefined }} onLostPointerCapture={() => { drag.current = undefined }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          props.actions.height(state.height + (event.key === 'ArrowUp' ? 5 : -5))
        }
      }} />}
    <header className={css.header}>
      <div className={css.tools}>
        <Button size="sm" aria-expanded={state.expanded} onClick={actions.toggle}>{props.t('title')}</Button>
        <PanelButton id="files" title={props.t('files')} active={state.panel === 'files'} onSelect={actions.panel} />
        {state.panels.map(panel => <PanelButton key={panel.id} id={panel.id} title={panel.title}
          active={state.panel === panel.id} onSelect={actions.panel} />)}
      </div>
      {state.expanded && <div className={css.controls}>
        <Button size="sm" onClick={toggleFullscreen}>
          {props.t(view.narrow ? 'close' : fullscreen ? 'restore' : 'fullscreen')}
        </Button>
        {!view.narrow && <Button size="sm" onClick={actions.toggle}>{props.t('collapse')}</Button>}
      </div>}
    </header>
    {state.expanded && <>
      {state.notice && <p className={css.notice} role="status">{state.notice}</p>}
      {state.panels.some(panel => panel.id === state.panel) ? <props.SessionProvider session={view.session}>
        {props.renderSlot('research.panel', {}, { entryKey: state.panel })}
      </props.SessionProvider>
        : <div className={css.workspace}>
          <aside className={css.explorer}>
            <div className={css.explorerTitle}>{props.t('tree')}</div>
            {groups.length > 1 && <select aria-label={props.t('groups')} value={state.group} onChange={(event) => {
              const first = state.documents.find(doc => doc.resource.group === event.target.value)
              if (first) props.actions.select(first.resource.id)
            }}>{groups.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}
            <Files key={view.session?.sessionId} {...props} />
          </aside>
          <div className={css.documents}>{documentArea}</div>
        </div>}
      {state.comparison && <div className={css.comparisonBar}><span>{props.t('comparing')}</span>
        <Button size="sm" onClick={clearComparison}>{props.t('clearCompare')}</Button></div>}
    </>}
  </section>
  return fullscreen ? <Modal open title={props.t('title')} closeLabel={props.t('close')}
    onClose={actions.toggle} className={css.modal ?? ''} contentClassName={css.modalContent ?? ''}>
    {body}{!view.narrow && floats}
  </Modal> : body
}
