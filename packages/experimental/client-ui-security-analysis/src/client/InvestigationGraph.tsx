/** Readable investigation graph and accessible list over the same committed records. @module */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, ReactFlowProvider, Background, Handle, Position, MarkerType, useReactFlow, useStore, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { PropsRenderFactories, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { ActivityActions } from './ActivityPanel.tsx'
import type { ProjectActivity } from './useProjectActivity.ts'
import { investigation, relativeRelation, type InvestigationCard, type InvestigationItem } from './investigation.ts'
import { TechnicalDetails } from './TechnicalDetails.tsx'
import { CheckpointNotes } from './CheckpointNotes.tsx'
import { JudgmentDetails } from './Judgments.tsx'
import { EvidencePreview } from './EvidencePreview.tsx'
import { HttpHistory, type HttpReadActions } from './HttpHistory.tsx'
import type { NS, SecurityKey } from './locales.ts'
import css from './InvestigationGraph.module.css'

type ArtifactPreview = { text: string; truncated: boolean; binary?: boolean }
type Props = PropsRenderFactories & PropsLocale<typeof NS> & Pick<ActivityActions, 'openChild'> & {
  view: WorkbenchView
  activity: ProjectActivity
  project: string
  projectArtifact(project: string, hash: string): Promise<string>
  openPlans(this: void): void
  httpRead?: HttpReadActions
}
const kinds: Record<InvestigationItem['record']['kind'], SecurityKey> = {
  engagement: 'graphOutcome', judgment: 'judgment',
  asset: 'graphMaterial', check: 'graphCheck', checkpoint: 'graphDirection', delegation: 'graphDelegation',
  evidence: 'graphEvidence', execution: 'graphExecution', finding: 'graphFinding', plan: 'graphPlan', review: 'graphReview', report: 'reports',
}
const stages = ['material', 'assessment', 'validation', 'conclusion'] as const
const stageKeys: Record<InvestigationCard['stage'], SecurityKey> = {
  material: 'graphStageMaterial', assessment: 'graphStageAssessment', validation: 'graphStageValidation', conclusion: 'graphStageConclusion',
}
type FoldedCount = { label: string; count: number }
type FoldedChip = { label: string; kind: string; select: () => void }
type CardData = {
  title: string
  summary: string
  kind: string
  state: string
  attention: boolean
  counts: FoldedCount[]
  chips: FoldedChip[]
  select: () => void
}
type CardNode = Node<CardData, 'investigation'>
function Card({ data }: NodeProps<CardNode>) {
  return <><Handle type="target" position={Position.Left} /><button className={css.card} data-attention={data.attention}
    onClick={data.select} aria-label={`${data.kind}: ${data.title}`}>
    <span className={css.kind}>{data.kind}</span><strong>{data.title}</strong><span className={css.summary}>{data.summary}</span>
    {data.counts.length > 0 && <span className={css.counts}>{data.counts.map(count => `${count.count} ${count.label}`).join(' · ')}</span>}
    {data.state && <span className={css.state}>{data.state}</span>}
    {data.chips.length > 0 && <span className={css.chips}>{data.chips.map((chip, index) =>
      <span key={index} role="button" tabIndex={0} className={css.chip} data-chip-kind={chip.kind}
        onClick={(event) => { event.stopPropagation(); chip.select() }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); chip.select() } }}>{chip.label}</span>)}</span>}
  </button><Handle type="source" position={Position.Right} /></>
}
const nodeTypes = { investigation: Card }
const nodeWidth = 240
const nodeHeight = 150
const nodeGap = 28
const stageGap = 110
const maxColumnRows = 4

/** Lay out the four stages in order, reserving space for each stage's wrapped columns.
 * @param topology - stable JSON of stage-ordered card identities.
 * @returns top-left card positions for the visible graph.
 */
export function investigationPositions(topology: string) {
  const input = JSON.parse(topology) as { columns: string[][] }
  const result = new Map<string, { x: number; y: number }>()
  let stageX = 0
  for (const column of input.columns) {
    const rows = Math.min(maxColumnRows, column.length)
    const columnHeight = rows * nodeHeight + Math.max(0, rows - 1) * nodeGap
    for (const [index, id] of column.entries()) {
      result.set(id, {
        x: stageX + Math.floor(index / maxColumnRows) * (nodeWidth + nodeGap),
        y: (nodeHeight - columnHeight) / 2 + (index % maxColumnRows) * (nodeHeight + nodeGap),
      })
    }
    const extraColumns = Math.max(0, Math.ceil(column.length / maxColumnRows) - 1)
    stageX += nodeWidth + stageGap + extraColumns * (nodeWidth + nodeGap)
  }
  return result
}
type CanvasProps = PropsLocale<typeof NS> & {
  navigation: string
  filtering: boolean
  nodes: CardNode[]
  edges: Edge[]
}
function Canvas(props: CanvasProps) {
  const flow = useReactFlow<CardNode>()
  const width = useStore(state => state.width)
  const height = useStore(state => state.height)
  useEffect(() => {
    if (!width || !height) return
    const frame = requestAnimationFrame(() => { void flow.fitView({ padding: .15 }) })
    return () => { cancelAnimationFrame(frame) }
  }, [props.navigation, width, height])
  return <div className={css.canvas}>
    <ReactFlow<CardNode> nodes={props.nodes} edges={props.edges} nodeTypes={nodeTypes} nodesDraggable={false}
      nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} deleteKeyCode={null} fitView minZoom={0.5} maxZoom={1.5}
      defaultEdgeOptions={{ markerEnd: { type: MarkerType.ArrowClosed } }}
      onlyRenderVisibleElements={!props.filtering} aria-label={props.t('graphTitle')}>
      <Background />
    </ReactFlow>
    <div className={css.zoom}>
      <button onClick={() => void flow.zoomIn()} aria-label={props.t('graphZoomIn')}>+</button>
      <button onClick={() => void flow.zoomOut()} aria-label={props.t('graphZoomOut')}>−</button>
      <button onClick={() => void flow.fitView({ padding: .15 })}>{props.t('graphFit')}</button>
    </div>
  </div>
}

/** Browse actual relationships without changing the investigation or execution state.
 * @param props - project snapshot, shared activity and explicit detail navigation.
 * @returns graph/list controls and a readable selected-record inspector.
 */
export function InvestigationGraph(props: Props) {
  const { t } = props
  const graph = useMemo(() => {
    const value = investigation(props.view, props.activity.usage)
    if (value.direction?.record.kind === 'checkpoint') {
      const id = value.direction.record.value.id
      const brief = props.activity.briefs.find(item => item.checkpointId === id)
      if (brief && brief.updatedAt > value.direction.record.value.updatedAt) value.direction.summary = brief.text
    }
    return value
  }, [props.view, props.activity.usage, props.activity.briefs])
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const [focus, setFocus] = useState('')
  const [mode, setMode] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 800px)').matches ? 'list' : 'graph')
  const [preview, setPreview] = useState<ArtifactPreview>()
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [retry, setRetry] = useState(0)
  const all = useMemo(() => [...graph.cards, ...graph.cards.flatMap(card => card.members)], [graph])
  const chosen = all.find(node => node.id === selected)
  const ownerCard = chosen === undefined ? undefined
    : graph.cards.find(card => card.id === chosen.id)
      ?? graph.cards.find(card => card.members.some(member => member.id === chosen.id))
  const evidence = chosen?.record.kind === 'evidence' ? chosen.record.value : undefined
  const inspector = useRef<HTMLElement>(null)
  const select = (id: string) => { setSelected(id) }
  useEffect(() => { if (selected) inspector.current?.focus({ preventScroll: true }) }, [selected])
  useEffect(() => {
    let active = true
    setPreview(undefined); setError(''); setReading(Boolean(evidence && !evidence.http))
    if (evidence && !evidence.http) void props.projectArtifact(props.project, evidence.artifact.sha256).then((value) => {
      if (active) setPreview(JSON.parse(value) as ArtifactPreview)
    }).catch((_error: unknown) => { if (active) setError(t('dashboardReadFailed')) })
      .finally(() => { if (active) setReading(false) })
    return () => { active = false }
  }, [props.project, evidence?.artifact.sha256, retry])
  const matching = (text: string) => text.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  const memberHits = (card: InvestigationCard) => query
    ? card.members.filter(member => matching(`${member.title} ${member.summary}`)) : []
  const matches = (card: InvestigationCard) => !query
    || matching(`${card.title} ${card.summary}`) || memberHits(card).length > 0
    || card.results.some(result => matching(`${result.title} ${result.result}`))
  const branch = new Set<string>(focus ? [focus] : graph.cards.map(card => card.id))
  if (focus) {
    const queue = [focus]
    for (const id of queue) for (const edge of graph.edges) {
      if (edge.source === id && !branch.has(edge.target)) { branch.add(edge.target); queue.push(edge.target) }
    }
  }
  const visible = graph.cards.filter(card => branch.has(card.id)
    && (filter === 'all' || (filter === 'running' ? card.running : card.attention))
    && matches(card))
  const visibleIds = new Set(visible.map(card => card.id))
  const edges = graph.edges.filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))
  const columns = stages.map(stage => visible.filter(card => card.stage === stage && card.record.kind !== 'engagement').map(card => card.id))
  const conclusions = visible.filter(card => card.record.kind === 'engagement').map(card => card.id)
  const topology = JSON.stringify({ columns: [...columns, conclusions].filter(column => column.length) })
  const placed = useMemo(() => investigationPositions(topology), [topology])
  const title = (node: InvestigationItem) => node.record.kind === 'report'
    ? `${t('revision')} ${node.record.value.revision}` : node.title || t('unavailableReference')
  const hasJudgments = graph.cards.some(card => card.record.kind === 'judgment')
  const kindLabel = (item: InvestigationItem) => item.record.kind === 'checkpoint' && hasJudgments
    ? t('judgmentStage') : t(kinds[item.record.kind])
  const countLabels = (card: InvestigationCard): { label: string; count: number }[] => {
    const counts = card.counts
    const entries: { key: SecurityKey; count: number }[] = [
      { key: 'graphResults', count: card.results.length },
      { key: 'graphMemberAssets', count: card.members.filter(member => member.record.kind === 'asset').length },
      { key: 'reports', count: card.members.filter(member => member.record.kind === 'report').length },
      { key: 'graphPlan', count: counts.plans },
      { key: 'graphExecution', count: counts.executions },
      { key: 'graphEvidence', count: counts.observations },
      { key: 'graphReview', count: counts.reviews },
      { key: 'graphDelegation', count: counts.delegations },
    ]
    return entries.filter(entry => entry.count > 0).map(entry => ({ label: t(entry.key), count: entry.count }))
  }
  const nodes: CardNode[] = visible.map((card) => {
    const position = placed.get(card.id)
    if (!position) throw new Error('Missing investigation card layout')
    const chips = query ? memberHits(card) : expanded ? card.members : []
    const state = card.state ? t(card.state) : !graph.edges.some(edge => edge.source === card.id || edge.target === card.id) ? t('graphUnlinked') : ''
    const isJudgment = card.record.kind === 'judgment'
    return { id: card.id, type: 'investigation', position, width: nodeWidth, height: nodeHeight,
      selected: selected === card.id, data: { title: title(card), summary: card.summary,
        kind: isJudgment ? `${kindLabel(card)} · ${state}` : kindLabel(card), state: isJudgment ? '' : state,
        counts: countLabels(card), attention: card.attention,
        chips: chips.map(member => ({ label: title(member), kind: t(kinds[member.record.kind]), select: () => { select(member.id) } })),
        select: () => { select(card.id) } } }
  })
  const adjacency = ownerCard === undefined ? [] : graph.edges.filter(edge => edge.source === ownerCard.id || edge.target === ownerCard.id)
  const related = adjacency.flatMap((edge) => {
    if (chosen?.record.kind === 'engagement' && edge.relation === 'graphSubmitted') return []
    const card = graph.cards.find(node => node.id === (edge.source === ownerCard?.id ? edge.target : edge.source))
    return card ? [{ edge, card }] : []
  })
  const reference = (source: InvestigationItem) => <button className={css.reference} key={source.id}
    onClick={() => { select(source.id) }}>
    <small>{kindLabel(source)}{source.state && <> · {t(source.state)}</>}</small><span>{title(source)}</span>
  </button>
  const cited = (ids: readonly string[]) => [...new Set(ids)].map((id) => {
    const source = all.find(item => item.record.kind === 'evidence' && item.record.value.id === id)
    if (!source || (chosen === ownerCard && ownerCard?.members.some(item => item.id === source.id))) return null
    return reference(source)
  })
  const memberGroups = (card: InvestigationCard): { label: SecurityKey; members: InvestigationItem[] }[] => {
    const groups: { key: SecurityKey; kinds: InvestigationItem['record']['kind'][]; members: InvestigationItem[] }[] = [
      { key: 'graphMemberAssets', kinds: ['asset'], members: [] },
      { key: 'graphPlan', kinds: ['plan'], members: [] },
      { key: 'graphExecution', kinds: ['execution'], members: [] },
      { key: 'graphEvidence', kinds: ['evidence'], members: [] },
      { key: 'graphReview', kinds: ['review'], members: [] },
      { key: 'graphDelegation', kinds: ['delegation'], members: [] },
      { key: 'reports', kinds: ['report'], members: [] },
    ]
    for (const member of card.members) groups.find(group => group.kinds.includes(member.record.kind))?.members.push(member)
    return groups.flatMap(group => group.members.length ? [{ label: group.key, members: group.members }] : [])
  }
  return <section className={css.root} aria-label={t('graphTitle')}>
    <header className={css.toolbar}>
      <div className={css.modes}><button aria-pressed={mode === 'graph'} onClick={() =>{  setMode('graph') }}>{t('graphTitle')}</button>
        <button aria-pressed={mode === 'list'} onClick={() =>{  setMode('list') }}>{t('graphList')}</button></div>
      <input type="search" aria-label={t('graphSearch')} placeholder={t('graphSearch')} value={query} onChange={(event) =>{  setQuery(event.target.value) }} />
      <select aria-label={t('graphFilter')} value={filter} onChange={(event) =>{  setFilter(event.target.value) }}>
        <option value="all">{t('toolAll')}</option><option value="running">{t('running')}</option><option value="attention">{t('graphAttention')}</option>
      </select>
      <button aria-pressed={expanded} onClick={() =>{  setExpanded(value => !value) }}>{t(expanded ? 'graphFold' : 'graphExpand')}</button>
      {focus && <button onClick={() =>{  setFocus('') }}>{t('graphAllBranches')}</button>}
      <span role="status">{t(props.activity.connected ? 'activityLive' : 'activityDisconnected')}</span>
      {!props.activity.connected && <button onClick={props.activity.retry}>{t('dashboardRetry')}</button>}
    </header>
    {props.activity.error && <p role="alert">{t('graphConnectionFailed')}</p>}
    {graph.direction && <p className={css.direction} data-running={graph.direction.running}>
      <span className={css.kind}>{t('graphDirection')}</span>
      <strong>{graph.direction.title}</strong>
      {graph.direction.state && <span className={css.state}>{t(graph.direction.state)}</span>}
      <span className={css.summary}>{graph.direction.summary}</span>
    </p>}
    <div className={css.workspace}>
      <div className={css.visual}>
        {!visible.length ? <p className={css.empty}>{t(graph.cards.length ? 'graphNoMatches' : 'graphEmpty')}</p>
          : mode === 'graph' ? <ReactFlowProvider key={JSON.stringify([!!query, filter, focus])}><Canvas
            filtering={!!query || filter !== 'all' || !!focus}
            navigation={JSON.stringify([query, filter, focus, expanded])}
            nodes={nodes} edges={edges.map(edge => ({ ...edge,
              ariaLabel: `${graph.cards.find(card => card.id === edge.source)?.title || t('unavailableReference')} · ${t(edge.relation)} · ${graph.cards.find(card => card.id === edge.target)?.title || t('unavailableReference')}`,
              style: edge.relation === 'graphOpposes' ? { stroke: 'var(--dsw-alias-state-error-primary)', strokeDasharray: '5 4' }
                : edge.relation === 'graphNextDirection' ? { strokeDasharray: '5 4' } : {},
              label: edge.source === selected || edge.target === selected || edge.relation === 'graphOpposes' ? t(edge.relation) : undefined }))} t={t} /></ReactFlowProvider>
            : <div className={css.list}>{stages.flatMap(stage => visible.filter(card => card.stage === stage).map(card =>
              <button key={card.id} aria-pressed={selected === card.id} onClick={() => { select(card.id) }}>
                <span className={css.kind}>
                  {t(stageKeys[stage])} · {kindLabel(card)}{card.state && <> · {t(card.state)}</>}
                </span>
                <strong>{title(card)}</strong><span>{card.summary}</span>
                {countLabels(card).length > 0 && <small>{countLabels(card).map(count => `${count.count} ${count.label}`).join(' · ')}</small>}
              </button>))}</div>}
      </div>
      {chosen && <aside ref={inspector} tabIndex={-1} className={css.inspector} aria-label={t('graphDetails')}
        onKeyDown={(event) => { if (event.key === 'Escape') { setSelected(''); event.stopPropagation() } }}>
        <header><span className={css.kind}>{kindLabel(chosen)}</span><button onClick={() =>{  setSelected('') }}>{t('close')}</button></header>
        <h3>{title(chosen)}</h3>{chosen.state && <p className={css.state}>{t(chosen.state)}</p>}
        {chosen.record.kind === 'judgment'
          ? <JudgmentDetails key={chosen.id} judgment={chosen.record.value} view={props.view} t={t} />
          : <><h4>{t('graphResult')}</h4>
            {chosen.record.kind === 'checkpoint' && hasJudgments && <p>{t('judgmentStageHint')}</p>}
            {(chosen.record.kind !== 'engagement' || chosen.record.value.completion?.summary) &&
              <p>{chosen.summary || t('activityNoConclusion')}</p>}</>}
        {chosen.record.kind === 'engagement' && ownerCard && <>
          {chosen.record.value.completion?.limitations && <p>{chosen.record.value.completion.limitations}</p>}
          {ownerCard.results.length > 1 && !chosen.record.value.requirements && <p>{t('graphNoChecklist')}</p>}
          {ownerCard.results.map((result, index) => <section className={css.result} key={index} aria-label={result.title}>
            <h4>{result.title}</h4>
            <p>{result.result}</p>
            {result.check && reference(result.check)}
            {cited(result.evidenceIds)}
          </section>)}
        </>}
        {chosen.record.kind === 'check' && <>
          {chosen.record.value.criterion !== chosen.summary && <><h4>{t('criterion')}</h4><p>{chosen.record.value.criterion}</p></>}
          {chosen.record.value.progress?.reassessment && <><h4>{t('graphReassessment')}</h4><p>{chosen.record.value.progress.reassessment}</p></>}
          {chosen.record.value.progress?.next && <><h4>{t('activityNext')}</h4><p>{chosen.record.value.progress.next}</p></>}
          {chosen.record.value.coverage && <><h4>{t('graphConditions')}</h4><p>{chosen.record.value.coverage}</p></>}
          {cited(chosen.record.value.evidenceIds)}
        </>}
        {chosen.record.kind === 'checkpoint' && <><CheckpointNotes checkpoint={chosen.record.value}
          brief={props.activity.briefs.find(item => item.checkpointId === chosen.record.value.id)} t={t} />
        {chosen.record.value.next && <><h4>{t('activityNext')}</h4><p>{chosen.record.value.next}</p></>}
        {chosen.record.value.reason && <p>{chosen.record.value.reason}</p>}{cited(chosen.record.value.evidenceIds)}</>}
        {chosen.record.kind === 'finding' && <><h4>{t('graphConditions')}</h4><p>{chosen.record.value.conditions}</p></>}
        {chosen.record.kind === 'review' && <><p>{t('graphHistoricalReview')}</p><p>{chosen.record.value.uncertainty}</p></>}
        {chosen.record.kind === 'delegation' && <>
          <p>{chosen.record.value.disposition?.reason}</p><p>{chosen.record.value.report?.uncertainty}</p>
          <h4>{t('activityNext')}</h4><p>{chosen.record.value.report?.nextSteps.map((step, index) => <span key={index}>{step}<br /></span>)}</p>
          {chosen.record.value.child && <button onClick={() => { if (chosen.record.kind === 'delegation' && chosen.record.value.child) props.openChild(chosen.record.value.child) }}>{t('delegationOpenChild')}</button>}
        </>}
        {chosen.record.kind === 'plan' && <button onClick={props.openPlans}>{t('planApprovals')}</button>}
        {chosen.record.kind === 'report' && <a href={'/api/security.report?' + new URLSearchParams({
          projectId: chosen.record.value.engagementId, reportId: chosen.record.value.id,
        }).toString()} target="_blank" rel="noreferrer">{t('reports')}</a>}
        {evidence && <>{props.renderFactorySlot('security.resource.actions', { projectId: props.project, resource: { kind: 'evidence', evidenceId: evidence.id, sha256: evidence.artifact.sha256, label: evidence.title } })}
          <p>{evidence.provider} · {t(evidence.method === 'simulation' ? 'graphSimulation' : evidence.method === 'device' ? 'graphDevice' : evidence.method === 'static' ? 'graphStatic' : 'graphMethodUnknown')}</p>
          {evidence.failure && <p role="alert">{evidence.failure}</p>}{evidence.incomplete && <p>{t('incomplete')}</p>}
          {evidence.cleanup && <p>{t('dashboardCleanup')}: {evidence.cleanup}</p>}
          {reading && <div role="status" aria-label={t('dashboardLoading')} className={css.loading} />}
          {error && <p role="alert">{error} <button onClick={() =>{  setRetry(value => value + 1) }}>{t('dashboardRetry')}</button></p>}
          {evidence.http && props.httpRead && <HttpHistory {...props.httpRead} t={t} project={props.project}
            evidenceId={evidence.id} revision={props.view.revision} />}
          {preview && <>{preview.truncated && <p>{t('dashboardTruncated')}</p>}{preview.binary ? <p>{t('graphBinary')}</p>
            : <EvidencePreview text={preview.text} provider={evidence.provider} t={t} />}</>}
        </>}
        {ownerCard && ownerCard.id === chosen.id && memberGroups(ownerCard).map(group => <div key={group.label}>
          <h4>{t(group.label)}（{group.members.length}）</h4>
          {group.members.map(reference)}
        </div>)}
        {(related.length > 0 || !adjacency.length) && <h4>{t('graphRelated')}</h4>}
        {!adjacency.length && <p>{t('graphUnlinked')}</p>}
        {related.map(({ edge, card }) => <button className={css.reference} key={edge.id} onClick={() =>{  select(card.id) }}>
          <small>{t(edge.source === ownerCard?.id ? 'graphOutgoing' : 'graphIncoming')} · {t(relativeRelation(edge.relation, edge.source === ownerCard?.id))}
            {card.record.kind === 'judgment' && card.state && <> · {t(card.state)}</>}</small><span>{title(card)}</span></button>)}
        {!!graph.missing.get(chosen.id) && <p>{t('unavailableReference')}</p>}
        {ownerCard && ownerCard.id !== chosen.id && <button onClick={() => { select(ownerCard.id) }}>{t('graphOwnerCard')}</button>}
        {ownerCard && <button onClick={() => { setFocus(ownerCard.id); setQuery(''); setFilter('all') }}>{t('graphFocus')}</button>}
        <TechnicalDetails value={chosen.record.value} t={t} />
      </aside>}
    </div>
  </section>
}
