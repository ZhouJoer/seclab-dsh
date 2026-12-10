/** Readable investigation graph and accessible list over the same committed records. @module */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Graph, layout } from '@dagrejs/dagre'
import { ReactFlow, ReactFlowProvider, Background, Handle, Position, MarkerType, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { PropsRenderFactories, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { ActivityActions } from './ActivityPanel.tsx'
import type { ProjectActivity } from './useProjectActivity.ts'
import { investigation, relativeRelation, visibleInvestigation, type InvestigationNode } from './investigation.ts'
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
const kinds: Record<InvestigationNode['record']['kind'], SecurityKey> = {
  engagement: 'graphOutcome', judgment: 'judgment',
  asset: 'graphMaterial', check: 'graphCheck', checkpoint: 'graphDirection', delegation: 'graphDelegation',
  evidence: 'graphEvidence', finding: 'graphFinding', plan: 'graphPlan', review: 'graphReview', report: 'reports',
}
type CardNode = Node<{ title: string; summary: string; kind: string; state: string; attention: boolean; select: () => void }, 'investigation'>
function Card({ data }: NodeProps<CardNode>) {
  return <><Handle type="target" position={Position.Left} /><button className={css.card} data-attention={data.attention}
    onClick={data.select} aria-label={`${data.kind}: ${data.title}`}>
    <span className={css.kind}>{data.kind}</span><strong>{data.title}</strong><span className={css.summary}>{data.summary}</span>
    {data.state && <span className={css.state}>{data.state}</span>}
  </button><Handle type="source" position={Position.Right} /></>
}
const nodeTypes = { investigation: Card }
const nodeWidth = 240
const nodeHeight = 150
const nodeGap = 28
const rankGap = 90
const maxRankRows = 4

/** Lay out dense graph ranks in bounded-height columns so fit-to-view keeps cards readable.
 * @param topology - stable JSON containing visible node identities and directed edges.
 * @returns top-left card positions for the visible graph.
 */
export function investigationPositions(topology: string) {
  const input = JSON.parse(topology) as { ids: string[]; edges: { source: string; target: string }[] }
  const graph = new Graph().setGraph({ rankdir: 'LR', nodesep: nodeGap, ranksep: rankGap }).setDefaultEdgeLabel(() => ({}))
  for (const id of input.ids) graph.setNode(id, { width: nodeWidth, height: nodeHeight })
  for (const edge of input.edges) graph.setEdge(edge.source, edge.target)
  layout(graph)
  const ranks = new Map<number, { id: string; y: number }[]>()
  for (const id of input.ids) {
    const node = graph.node(id) as { x: number; y: number }
    const rank = Math.round(node.x)
    const members = ranks.get(rank) ?? []
    members.push({ id, y: node.y })
    ranks.set(rank, members)
  }
  const result = new Map<string, { x: number; y: number }>()
  let left = 0
  for (const [, members] of [...ranks].sort(([a], [b]) => a - b)) {
    members.sort((a, b) => a.y - b.y || a.id.localeCompare(b.id))
    const columns = Math.ceil(members.length / maxRankRows)
    const rows = Math.min(members.length, maxRankRows)
    const rankHeight = rows * nodeHeight + Math.max(0, rows - 1) * nodeGap
    for (const [index, member] of members.entries()) {
      const column = Math.floor(index / maxRankRows)
      const row = index % maxRankRows
      const columnRows = Math.min(maxRankRows, members.length - column * maxRankRows)
      const columnHeight = columnRows * nodeHeight + Math.max(0, columnRows - 1) * nodeGap
      result.set(member.id, {
        x: left + column * (nodeWidth + nodeGap),
        y: (rankHeight - columnHeight) / 2 + row * (nodeHeight + nodeGap),
      })
    }
    left += columns * nodeWidth + Math.max(0, columns - 1) * nodeGap + rankGap
  }
  return result
}
type CanvasProps = PropsLocale<typeof NS> & {
  navigation: string
  nodes: CardNode[]
  edges: Edge[]
}
function Canvas(props: CanvasProps) {
  const flow = useReactFlow<CardNode>()
  useEffect(() => {
    const frame = requestAnimationFrame(() => { void flow.fitView({ padding: .15 }) })
    return () => { cancelAnimationFrame(frame) }
  }, [props.navigation])
  return <div className={css.canvas}>
    <ReactFlow<CardNode> nodes={props.nodes} edges={props.edges} nodeTypes={nodeTypes} nodesDraggable={false}
      nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} deleteKeyCode={null} fitView minZoom={0.15} maxZoom={1.5}
      defaultEdgeOptions={{ markerEnd: { type: MarkerType.ArrowClosed } }}
      onlyRenderVisibleElements aria-label={props.t('graphTitle')}>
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
    const value = investigation(props.view)
    for (const node of value.nodes) {
      if (node.record.kind !== 'checkpoint') continue
      node.running = props.activity.usage.some(item => item.checkpointId === node.record.value.id && item.running > 0)
      if (node.running) node.state = 'running'
    }
    return value
  }, [props.view, props.activity.usage])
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
  const chosen = graph.nodes.find(node => node.id === selected)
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
  const shown = visibleInvestigation(graph, expanded || Boolean(query) || focus.startsWith('evidence:'))
  const branch = new Set<string>(focus ? [focus] : shown.nodes.map(node => node.id))
  if (focus) {
    const queue = [focus]
    for (const id of queue) for (const edge of shown.edges) {
      if (edge.source === id && !branch.has(edge.target)) { branch.add(edge.target); queue.push(edge.target) }
    }
  }
  const visible = shown.nodes.filter(node => branch.has(node.id)
    && (filter === 'all' || (filter === 'running' ? node.running : node.attention))
    && `${node.title} ${node.summary}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const visibleIds = new Set(visible.map(node => node.id))
  const edges = shown.edges.filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))
  const topology = JSON.stringify({ ids: visible.map(node => node.id), edges: edges.map(({ source, target }) => ({ source, target })) })
  const placed = useMemo(() => investigationPositions(topology), [topology])
  const title = (node: InvestigationNode) => node.record.kind === 'report'
    ? `${t('revision')} ${node.record.value.revision}` : node.title || t('unavailableReference')
  const hasJudgments = graph.nodes.some(node => node.record.kind === 'judgment')
  const kindLabel = (node: InvestigationNode) => node.record.kind === 'checkpoint' && hasJudgments
    ? t('judgmentStage') : t(kinds[node.record.kind])
  const nodes: CardNode[] = visible.map((node) => {
    const position = placed.get(node.id)
    if (!position) throw new Error('Missing investigation node layout')
    const state = node.state ? t(node.state) : !graph.edges.some(edge => edge.source === node.id || edge.target === node.id) ? t('graphUnlinked') : ''
    const isJudgment = node.record.kind === 'judgment'
    return { id: node.id, type: 'investigation', position,
      selected: selected === node.id, data: { title: title(node), summary: node.summary,
        kind: isJudgment ? kindLabel(node) + ' · ' + state : kindLabel(node), state: isJudgment ? '' : state,
        attention: node.attention, select: () => { select(node.id) } } }
  })
  const adjacent = chosen ? graph.edges.filter(edge => edge.source === chosen.id || edge.target === chosen.id) : []
  const related = adjacent.flatMap((edge) => {
    const node = graph.nodes.find(node => node.id === (edge.source === selected ? edge.target : edge.source))
    return node ? [{ edge, node }] : []
  })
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
    <div className={css.workspace}>
      <div className={css.visual}>
        {!visible.length ? <p className={css.empty}>{t(graph.nodes.length ? 'graphNoMatches' : 'graphEmpty')}</p>
          : mode === 'graph' ? <ReactFlowProvider><Canvas navigation={JSON.stringify([query, filter, focus, expanded, Boolean(chosen)])} nodes={nodes} edges={edges.map(edge => ({ ...edge,
            ariaLabel: `${graph.nodes.find(node => node.id === edge.source)?.title || t('unavailableReference')} · ${t(edge.relation)} · ${graph.nodes.find(node => node.id === edge.target)?.title || t('unavailableReference')}`,
            style: edge.relation === 'graphOpposes' ? { stroke: 'var(--dsw-alias-state-error-primary)', strokeDasharray: '5 4' } : {},
            label: edge.source === selected || edge.target === selected || edge.relation === 'graphOpposes' ? t(edge.relation) : undefined }))} t={t} /></ReactFlowProvider>
            : <div className={css.list}>{visible.map(node => <button key={node.id} aria-pressed={selected === node.id}
              onClick={() => { select(node.id) }}>
              <span className={css.kind}>{kindLabel(node)}{node.state && <> · {t(node.state)}</>}</span>
              <strong>{title(node)}</strong><span>{node.summary}</span>
              {!graph.edges.some(edge => edge.source === node.id || edge.target === node.id) && <small>{t('graphUnlinked')}</small>}
            </button>)}</div>}
      </div>
      {chosen && <aside ref={inspector} tabIndex={-1} className={css.inspector} aria-label={t('graphDetails')}
        onKeyDown={(event) => { if (event.key === 'Escape') { setSelected(''); event.stopPropagation() } }}>
        <header><span className={css.kind}>{kindLabel(chosen)}</span><button onClick={() =>{  setSelected('') }}>{t('close')}</button></header>
        <h3>{title(chosen)}</h3>{chosen.state && <p className={css.state}>{t(chosen.state)}</p>}
        {chosen.record.kind === 'judgment'
          ? <JudgmentDetails key={chosen.id} judgment={chosen.record.value} view={props.view} t={t} />
          : <><h4>{t('graphResult')}</h4>
            {chosen.record.kind === 'checkpoint' && hasJudgments && <p>{t('judgmentStageHint')}</p>}
            <p>{chosen.summary || t('activityNoConclusion')}</p></>}
        {chosen.record.kind === 'engagement' && <p>{chosen.record.value.completion?.limitations}</p>}
        {chosen.record.kind === 'checkpoint' && <><CheckpointNotes checkpoint={chosen.record.value}
          brief={props.activity.briefs.find(item => item.checkpointId === chosen.record.value.id)} t={t} />
        <h4>{t('activityNext')}</h4><p>{chosen.record.value.next}</p><p>{chosen.record.value.reason}</p></>}
        {chosen.record.kind === 'finding' && <><h4>{t('graphConditions')}</h4><p>{chosen.record.value.conditions}</p></>}
        {chosen.record.kind === 'review' && <><p>{t('graphHistoricalReview')}</p><p>{chosen.record.value.uncertainty}</p></>}
        {chosen.record.kind === 'delegation' && <>
          <p>{chosen.record.value.disposition?.reason}</p><p>{chosen.record.value.report?.uncertainty}</p>
          <h4>{t('activityNext')}</h4>{chosen.record.value.report?.nextSteps.map((step, index) => <p key={index}>{step}</p>)}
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
        <h4>{t('graphRelated')}</h4>
        {!related.length && <p>{t('graphUnlinked')}</p>}
        {related.map(({ edge, node }) => <button className={css.reference} key={edge.id} onClick={() =>{  select(node.id) }}>
          <small>{t(edge.source === selected ? 'graphOutgoing' : 'graphIncoming')} · {t(relativeRelation(edge.relation, edge.source === selected))}
            {node.record.kind === 'judgment' && node.state && <> · {t(node.state)}</>}</small><span>{title(node)}</span></button>)}
        {!!graph.missing.get(chosen.id) && <p>{t('unavailableReference')}</p>}
        <button onClick={() => { setFocus(chosen.id); setQuery(''); setFilter('all') }}>{t('graphFocus')}</button>
        <TechnicalDetails value={chosen.record.value} t={t} />
      </aside>}
    </div>
  </section>
}
