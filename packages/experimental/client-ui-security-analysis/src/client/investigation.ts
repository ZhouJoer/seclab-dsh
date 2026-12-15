/** Read-only investigation cards and structural relations derived from committed domain references. @module */
import { requirementProgress } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { SecurityRecord, SecurityToolUsage, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { SecurityKey } from './locales.ts'

type GraphRecord = Extract<SecurityRecord, { kind: 'engagement' | 'asset' | 'check' | 'checkpoint' | 'judgment' | 'delegation' | 'evidence' | 'execution' | 'finding' | 'plan' | 'review' | 'report' }>
/** A saved interpretation and the references recorded with it. */
export type Judgment = Extract<GraphRecord, { kind: 'judgment' }>['value']
type Direction = Extract<GraphRecord, { kind: 'checkpoint' }>['value']

/** Resolve ties in update and creation time in favor of the later record in the committed view.
 * @param current - latest direction seen so far.
 * @param next - subsequent direction in record order.
 * @returns the more recent direction for the graph and progress panel.
 */
export function latestDirection(current: Direction, next: Direction): Direction {
  return next.updatedAt > current.updatedAt || (next.updatedAt === current.updatedAt && next.createdAt >= current.createdAt)
    ? next : current
}

/** Status labels describe the life of a judgment independently of the analyst's comparison. */
export const judgmentStates = {
  active: 'judgmentActive', withdrawn: 'judgmentWithdrawn', superseded: 'judgmentSuperseded', stale: 'judgmentStale',
} as const satisfies Record<Judgment['status'], SecurityKey>

/** Resolve the cited revision only while the saved direction still represents that revision.
 * @param view - current project records.
 * @param judgment - interpretation with an optional direction reference.
 * @returns the matching direction, if its identity and update time both match.
 */
export function citedDirection(view: WorkbenchView, judgment: Judgment): SecurityRecord | undefined {
  const source = judgment.checkpoint
  if (!source) return
  return view.records.find(item => item.kind === 'checkpoint' && item.value.id === source.id && item.value.updatedAt === source.updatedAt)
}

/** Checklist state labels shared by the activity panel and investigation. */
export const requirementStates = {
  passed: 'itemPassed', waiting: 'itemWaiting', working: 'itemInProgress', blocked: 'itemBlocked',
  review: 'itemReview', ready: 'itemReady',
} as const satisfies Record<ReturnType<typeof requirementProgress>[number]['state'], SecurityKey>

type JudgmentLink = { kind: 'judgment' | 'evidence'; id: string; relation: SecurityKey; outgoing: boolean }

/** Orient dependencies and replacements from the earlier record to the later judgment.
 * @param judgment - the saved references on one judgment.
 * @returns links shared by the timeline and investigation graph.
 */
export function judgmentReferences(judgment: Judgment): JudgmentLink[] {
  const links: JudgmentLink[] = []
  for (const id of judgment.evidenceIds) links.push({ kind: 'evidence', id, relation: 'graphBasis', outgoing: false })
  for (const id of judgment.dependsOn) links.push({ kind: 'judgment', id, relation: 'judgmentUsedBy', outgoing: false })
  if (judgment.replaces) links.push({ kind: 'judgment', id: judgment.replaces, relation: 'judgmentReplacedBy', outgoing: false })
  if (judgment.replacedBy) links.push({ kind: 'judgment', id: judgment.replacedBy, relation: 'judgmentReplacedBy', outgoing: true })
  return links
}

/** Name the relationship from the reader's selected record.
 * @param relation - forward edge label.
 * @param outgoing - whether the selected record starts the edge.
 * @returns a directional label for dependency and replacement links.
 */
export function relativeRelation(relation: SecurityKey, outgoing: boolean): SecurityKey {
  if (!outgoing && relation === 'judgmentUsedBy') return 'judgmentDependsOn'
  if (!outgoing && relation === 'judgmentReplacedBy') return 'judgmentReplaces'
  if (!outgoing && relation === 'graphNextDirection') return 'graphPreviousDirection'
  if (!outgoing && relation === 'graphProgress') return 'graphProgressFor'
  if (!outgoing && relation === 'graphSubmitted') return 'graphSubmittedFrom'
  return relation
}
/** A readable domain record; its stable identity is never used as display text. */
export interface InvestigationItem {
  id: string
  record: GraphRecord
  title: string
  summary: string
  state: SecurityKey | undefined
  attention: boolean
  running: boolean
}
/** A card owns the records that answer one material, check, finding or saved conclusion. */
export interface InvestigationCard extends InvestigationItem {
  /** The outcome preserves each submitted statement and its own references, including shared evidence. */
  results: { title: string; result: string; check?: InvestigationItem; evidenceIds: string[] }[]
  stage: 'material' | 'assessment' | 'validation' | 'conclusion'
  /** Records folded into this card, in creation order; each stays directly selectable. */
  members: InvestigationItem[]
  /** Per-class folded counts rendered on the card. */
  counts: {
    members: number
    plans: number
    executions: number
    observations: number
    reviews: number
    delegations: number
  }
}
/** Directed references between cards retain their meaning rather than claiming causation. */
export interface InvestigationEdge {
  id: string
  source: string
  target: string
  relation: SecurityKey
  /** Exact observations represented by this link, including those folded into a source card. */
  evidenceIds: string[]
}
/** Complete project projection, including unresolved references for detail readers. */
export interface Investigation {
  cards: InvestigationCard[]
  edges: InvestigationEdge[]
  missing: Map<string, number>
  /** Latest saved research direction, also shown in the banner. */
  direction: InvestigationItem | undefined
}

const key = (kind: string, id: string) => `${kind}:${id}`

/** Follow the selected record to its sources and to its consumers, without crossing into sibling work.
 * @param edges - directed references in the project.
 * @param focus - card selected as the root.
 * @returns upstream and downstream cards and only the links traversed in those directions.
 */
export function investigationBranch(edges: readonly InvestigationEdge[], focus: string): { cards: Set<string>; edges: Set<string> } {
  const cards = new Set([focus])
  const traversed = new Set<string>()
  for (const direction of ['source', 'target'] as const) {
    const links = new Map<string, InvestigationEdge[]>()
    for (const edge of edges) {
      const from = edge[direction]
      const group = links.get(from) ?? []
      group.push(edge)
      links.set(from, group)
    }
    const visited = new Set([focus])
    for (const id of visited) for (const edge of links.get(id) ?? []) {
      const next = direction === 'source' ? edge.target : edge.source
      traversed.add(edge.id)
      visited.add(next)
      cards.add(next)
    }
  }
  return { cards, edges: traversed }
}

/** Read one record's display fields without deriving relationships from order.
 * @param record - committed domain record.
 * @param view - project revision the record belongs to.
 * @returns display fields, or undefined for records that never appear alone.
 */
function itemOf(record: GraphRecord, view: WorkbenchView): InvestigationItem | undefined {
  let title: string
  let summary: string
  let state: SecurityKey | undefined
  let running = false
  let attention = false
  switch (record.kind) {
    case 'engagement': {
      const outcome = record.value.completion
      if (!outcome) return undefined
      title = record.value.title; summary = outcome.summary ?? outcome.results.map(result => result.result).join('\n')
      state = !record.value.requirements && outcome.results.length > 1 ? 'graphSaved' : 'completed'
      break
    }
    case 'asset': title = record.value.label; summary = 'kind' in record.value && (record.value.kind === 'web' || record.value.kind === 'external-web') ? record.value.origin : ''; break
    case 'checkpoint': title = record.value.title; summary = record.value.summary; break
    case 'judgment':
      title = record.value.title
      summary = record.value.reason ?? record.value.comparison?.result ?? ''
      state = judgmentStates[record.value.status]
      attention = record.value.status === 'stale'
      break
    case 'check': {
      const value = record.value
      title = value.title; summary = value.progress?.summary ?? (value.rationale || value.criterion)
      state = value.status === 'planned' && value.progress ? value.progress.blocked ? 'itemBlocked' : 'itemInProgress' : value.status
      running = value.status === 'running'
      attention = value.status === 'blocked' || value.status === 'interrupted' || state === 'itemBlocked'
      break
    }
    case 'delegation': {
      const value = record.value
      title = value.question; summary = value.report?.summary || value.criterion
      state = value.status === 'completed' ? 'delegationReturned' : value.status === 'pending' ? 'delegationPending'
        : value.status === 'cancelled' ? 'activityCancelled' : value.status === 'interrupted' ? 'delegationInterrupted' : value.status
      running = value.status === 'running' || value.status === 'pending'
      attention = value.status === 'failed' || value.status === 'interrupted' || value.disposition?.decision === 'needs-more'
      break
    }
    case 'evidence': {
      const value = record.value
      title = value.title; summary = value.summary
      if (value.provider === 'tool-adapter' && title === value.provider + ' ' + value.operation) {
        const location = value.request.address ?? value.request.className ?? value.request.path
        title = typeof location === 'string' ? value.operation + ' · ' + location : value.operation
      }
      state = value.failure ? 'failed' : value.incomplete ? 'incomplete' : undefined
      attention = Boolean(value.failure || value.incomplete)
      break
    }
    case 'finding': title = record.value.title; summary = record.value.explanation; state = record.value.status; attention = state === 'inconclusive'; break
    case 'plan': title = record.value.hypothesis; summary = record.value.expectedObservation; state = record.value.status; attention = state === 'draft'; break
    case 'execution': {
      const plan = view.records.find(item => item.kind === 'plan' && item.value.id === record.value.planId)
      title = plan?.kind === 'plan' ? plan.value.hypothesis : record.value.id
      summary = record.value.detail
      state = record.value.status === 'running' ? 'running' : record.value.status === 'failed' ? 'failed'
        : record.value.status === 'interrupted' ? 'delegationInterrupted' : undefined
      running = record.value.status === 'running'
      attention = record.value.status === 'failed' || record.value.status === 'interrupted'
      break
    }
    case 'report': title = ''; summary = ''; state = 'reportDelivered'; break
    case 'review': {
      const finding = view.records.find(item => item.kind === 'finding' && item.value.id === record.value.findingId)
      title = finding?.kind === 'finding' ? finding.value.title : ''
      summary = record.value.explanation
      // A saved review may belong to an earlier finding revision; only finding records carry the current verdict.
      break
    }
    default: return undefined
  }
  return { id: key(record.kind, record.value.id), record, title, summary, state, running, attention }
}

/** Project one committed revision onto cards, their folded records and structural relations.
 * @param view - one committed project revision.
 * @param usage - tool counts for each direction when live activity is available.
 * @param display - group shared observations under their material while keeping a focused observation distinct.
 * @returns stable cards, card-level references, missing-reference counts and the current research direction.
 */
export function investigation(view: WorkbenchView, usage: readonly SecurityToolUsage[] = [],
  display: { groupShared?: boolean; focus?: string } = {}): Investigation {
  const checklist = new Map(requirementProgress(view).map(row => [row.checkId, row]))
  const runningDirections = new Set(usage.filter(row => row.running > 0).map(row => row.checkpointId))
  const items = new Map<string, InvestigationItem>()
  let direction: InvestigationItem | undefined
  for (const record of view.records) {
    if (record.kind !== 'asset' && record.kind !== 'engagement' && record.kind !== 'check' && record.kind !== 'checkpoint' && record.kind !== 'judgment'
      && record.kind !== 'delegation' && record.kind !== 'evidence' && record.kind !== 'finding' && record.kind !== 'plan'
      && record.kind !== 'review' && record.kind !== 'report' && record.kind !== 'execution') continue
    const item = itemOf(record, view)
    if (!item) {
      // A published report is the project's saved conclusion even without a completion record.
      if (record.kind === 'engagement' && !record.value.completion
        && view.records.some(other => other.kind === 'report' && other.value.engagementId === record.value.id)) {
        items.set(key('engagement', record.value.id), {
          id: key('engagement', record.value.id), record, title: record.value.title,
          summary: '', state: 'reportDelivered', running: false, attention: false,
        })
      }
      continue
    }
    items.set(item.id, item)
    if (record.kind === 'check') {
      const row = checklist.get(record.value.id)
      if (row) {
        item.state = requirementStates[row.state]
        item.summary = row.rationale || row.criterion
        item.attention ||= row.state === 'blocked' || row.state === 'review'
      }
    }
    if (record.kind === 'checkpoint') {
      if (runningDirections.has(record.value.id)) {
        item.running = true
        item.state = 'running'
      }
      const current = direction?.record
      if (current?.kind !== 'checkpoint' || latestDirection(current.value, record.value) === record.value) direction = item
    }
  }
  const planCheck = new Map<string, string>()
  for (const record of view.records) if (record.kind === 'plan') planCheck.set(record.value.id, record.value.checkId)
  const topAsset = (assetId: string): string => {
    let id = assetId
    for (;;) {
      const record = view.records.find(item => item.kind === 'asset' && item.value.id === id)
      const parentId = record?.kind === 'asset' && 'parentId' in record.value ? record.value.parentId : undefined
      if (!parentId) return id
      id = parentId
    }
  }
  // Each folded record names the card that owns it. Two passes keep the assignment
  // independent of record order: evidence consults delegation owners resolved first.
  const shared = new Set<string>()
  const checkForEvidence = new Map<string, string>()
  for (const record of view.records) {
    if (record.kind === 'judgment') for (const id of record.value.evidenceIds) shared.add(id)
    if (record.kind !== 'check') continue
    for (const id of record.value.evidenceIds) {
      const previous = checkForEvidence.get(id)
      if (previous && previous !== record.value.id) shared.add(id)
      checkForEvidence.set(id, record.value.id)
    }
  }
  const ownerOf = new Map<string, string>()
  const has = (id: string) => items.has(id)
  for (const record of view.records) {
    if (record.kind !== 'asset' && record.kind !== 'check' && record.kind !== 'checkpoint' && record.kind !== 'judgment' && record.kind !== 'delegation' && record.kind !== 'finding' && record.kind !== 'plan'
      && record.kind !== 'review' && record.kind !== 'report' && record.kind !== 'execution'
      && record.kind !== 'engagement') continue
    const id = key(record.kind, record.value.id)
    if (!items.has(id)) continue
    switch (record.kind) {
      case 'asset':
        ownerOf.set(id, key('asset', topAsset(record.value.id)))
        break
      case 'check':
      case 'checkpoint':
      case 'finding':
      case 'judgment':
        ownerOf.set(id, id)
        break
      case 'engagement':
        if (items.has(id)) ownerOf.set(id, id)
        break
      case 'delegation': {
        const checkId = record.value.checkId
        const findingId = record.value.finding?.id
        ownerOf.set(id, checkId !== undefined && has(key('check', checkId)) ? key('check', checkId)
          : findingId !== undefined && has(key('finding', findingId)) ? key('finding', findingId)
            : key('asset', topAsset(record.value.assetId)))
        break
      }
      case 'plan':
        ownerOf.set(id, key('check', record.value.checkId))
        break
      case 'review':
        ownerOf.set(id, key('finding', record.value.findingId))
        break
      case 'report':
        ownerOf.set(id, key('engagement', record.value.engagementId))
        break
      case 'execution': {
        const checkId = planCheck.get(record.value.planId)
        ownerOf.set(id, checkId !== undefined ? key('check', checkId) : key('asset', topAsset(record.value.assetId)))
        break
      }
    }
  }
  for (const record of view.records) {
    if (record.kind !== 'evidence') continue
    const id = key('evidence', record.value.id)
    if (!items.has(id)) continue
    if (display.focus === id) {
      ownerOf.set(id, id)
      continue
    }
    if (shared.has(record.value.id)) {
      const material = key('asset', topAsset(record.value.assetId))
      ownerOf.set(id, display.groupShared && has(material) ? material : id)
      continue
    }
    const owner = evidenceOwner(view, record.value, planCheck, ownerOf, topAsset)
    if (owner) ownerOf.set(id, owner)
  }
  const cards: InvestigationCard[] = []
  const cardOf = new Map<string, InvestigationCard>()
  for (const [id, item] of items) {
    if (ownerOf.get(id) !== id) continue
    const record = item.record
    const stage = record.kind === 'asset' || record.kind === 'evidence' ? 'material'
      : record.kind === 'check' && record.value.phase === 'validation' ? 'validation'
        : record.kind === 'check' ? 'assessment' : 'conclusion'
    const card: InvestigationCard = { ...item, stage, members: [], results: [],
      counts: { members: 0, plans: 0, executions: 0, observations: 0, reviews: 0, delegations: 0 } }
    cards.push(card)
    cardOf.set(id, card)
  }
  const missing = new Map<string, number>()
  const createdAtOf = (item: InvestigationItem): number =>
    item.record.kind === 'checkpoint' ? 0 : (item.record.value as { createdAt?: number }).createdAt ?? view.records.length
  for (const [id, item] of items) {
    const owner = ownerOf.get(id)
    if (owner === undefined) continue
    const card = cardOf.get(owner)
    if (!card) { missing.set(id, (missing.get(id) ?? 0) + 1); continue }
    if (owner === id) continue
    card.members.push(item)
    card.counts.members++
    if (item.record.kind === 'plan') card.counts.plans++
    else if (item.record.kind === 'execution') card.counts.executions++
    else if (item.record.kind === 'evidence') card.counts.observations++
    else if (item.record.kind === 'review') card.counts.reviews++
    else if (item.record.kind === 'delegation') card.counts.delegations++
    card.attention = card.attention || item.attention
    card.running = card.running || item.running
  }
  for (const card of cards) card.members.sort((a, b) => createdAtOf(a) - createdAtOf(b) || a.id.localeCompare(b.id))
  const edges = new Map<string, InvestigationEdge>()
  const link = (owner: string, source: string, target: string, relation: SecurityKey, evidenceId?: string) => {
    const from = cardOf.get(source)
    const to = cardOf.get(target)
    if (!from || !to) { missing.set(owner, (missing.get(owner) ?? 0) + 1); return }
    const id = JSON.stringify([source, target, relation])
    if (source === target) return
    const edge: InvestigationEdge = edges.get(id) ?? { id, source, target, relation, evidenceIds: [] }
    if (evidenceId && !edge.evidenceIds.includes(evidenceId)) edge.evidenceIds.push(evidenceId)
    edges.set(id, edge)
  }
  const evidenceCheck = (evidenceId: string): string | undefined => {
    const record = view.records.find(item => item.kind === 'evidence' && item.value.id === evidenceId)
    if (record?.kind !== 'evidence') return undefined
    const checkId = record.value.checkId ?? (record.value.planId !== undefined ? planCheck.get(record.value.planId) : undefined)
    if (checkId !== undefined) return checkId
    return shared.has(evidenceId) ? undefined : checkForEvidence.get(evidenceId)
  }
  const cite = (card: InvestigationCard, ids: readonly string[], primary?: string) => {
    for (const id of new Set(ids)) {
      const source = ownerOf.get(key('evidence', id)) ?? key('evidence', id)
      if (source === card.id) continue
      const primaryRelation = card.record.kind === 'checkpoint' ? 'graphProgress' : 'graphSubmitted'
      link(card.id, source, card.id, source === primary ? primaryRelation : 'graphBasis', id)
    }
  }
  for (const card of cards) {
    const record = card.record
    if (record.kind === 'engagement') {
      const { requirements, completion } = record.value
      const at = completion?.checkpointId
      if (at) link(card.id, key('checkpoint', at), card.id, 'graphAtSubmission')
      for (const result of completion?.results ?? []) {
        const item = requirements?.items.find(row => row.key === result.requirement)
        const check = item && items.get(key('check', item.checkId))
        if (item) link(card.id, key('check', item.checkId), card.id, 'graphSubmitted')
        else if (result.requirement) missing.set(card.id, (missing.get(card.id) ?? 0) + 1)
        card.results.push({ ...result, ...(check && { check }) })
        cite(card, result.evidenceIds, check?.id)
      }
      for (const member of card.members) {
        if (member.record.kind !== 'report') continue
        const report = member.record.value
        if (report.checkpointId && report.checkpointId !== at)
          link(card.id, key('checkpoint', report.checkpointId), card.id, 'graphAtReport')
        cite(card, report.evidenceIds ?? [])
      }
    } else if (record.kind === 'checkpoint') {
      const { checkId, previousCheckpointId, evidenceIds } = record.value
      const origin = checkId && key('check', checkId)
      if (origin) link(card.id, origin, card.id, 'graphProgress')
      if (previousCheckpointId) link(card.id, key('checkpoint', previousCheckpointId), card.id, 'graphNextDirection')
      for (const finding of record.value.findings) link(card.id, key('finding', finding.id), card.id, 'graphCitedFinding')
      cite(card, evidenceIds, origin)
    } else if (record.kind === 'evidence') {
      link(card.id, key('asset', topAsset(record.value.assetId)), card.id, 'graphSubject')
    } else if (record.kind === 'check') {
      link(card.id, key('asset', topAsset(record.value.assetId)), card.id, 'graphExamines')
      for (const id of record.value.dependencies) link(card.id, key('check', id), card.id, 'graphDepends')
      cite(card, record.value.evidenceIds)
    } else if (record.kind === 'judgment') {
      if (record.value.checkpoint && citedDirection(view, record.value)) {
        link(card.id, key('checkpoint', record.value.checkpoint.id), card.id, 'graphBasis')
      }
      for (const reference of judgmentReferences(record.value)) {
        const related = ownerOf.get(key(reference.kind, reference.id)) ?? key(reference.kind, reference.id)
        if (reference.outgoing) link(card.id, card.id, related, reference.relation)
        else link(card.id, related, card.id, reference.relation, reference.kind === 'evidence' ? reference.id : undefined)
      }
    } else if (record.kind === 'finding') {
      let hasBasis = false
      for (const id of new Set(record.value.evidenceIds)) {
        const checkId = evidenceCheck(id)
        const source = checkId === undefined ? ownerOf.get(key('evidence', id)) : key('check', checkId)
        if (source === card.id) continue
        if (source) hasBasis = true
        link(card.id, source ?? key('evidence', id), card.id, 'graphBasis', id)
      }
      if (!hasBasis) link(card.id, key('asset', topAsset(record.value.assetId)), card.id, 'graphSubject')
    }
  }
  for (const card of cards) if (missing.has(card.id)) card.attention = true
  return { cards, edges: [...edges.values()], missing, direction }
}

/** Resolve the card that owns one observation, by its strongest recorded association.
 * @param view - project revision holding the observation.
 * @param evidence - committed observation.
 * @param planCheck - validation-plan identities mapped to their checks.
 * @param ownerOf - already-resolved owners, consulted for delegation-cited observations.
 * @param topAsset - resolver for a member asset's top-level material card.
 * @returns owning card identity, or undefined when nothing can own the observation.
 */
function evidenceOwner(view: WorkbenchView, evidence: Extract<SecurityRecord, { kind: 'evidence' }>['value'],
  planCheck: Map<string, string>, ownerOf: Map<string, string>, topAsset: (id: string) => string): string | undefined {
  const listing = view.records.find(item => item.kind === 'check' && item.value.evidenceIds.includes(evidence.id))
  const checkId = evidence.checkId ?? (evidence.planId !== undefined ? planCheck.get(evidence.planId) : undefined)
    ?? (listing?.kind === 'check' ? listing.value.id : undefined)
  if (checkId !== undefined) return key('check', checkId)
  const citingFinding = view.records.find(item => item.kind === 'finding' && item.value.evidenceIds.includes(evidence.id))
  if (citingFinding?.kind === 'finding') return key('finding', citingFinding.value.id)
  const citingReview = view.records.find(item => item.kind === 'review'
    && [...item.value.supportingEvidenceIds, ...item.value.opposingEvidenceIds].includes(evidence.id))
  if (citingReview?.kind === 'review') return key('finding', citingReview.value.findingId)
  const citingDelegation = view.records.find(item => item.kind === 'delegation'
    && (item.value.report?.evidenceIds ?? []).includes(evidence.id))
  if (citingDelegation?.kind === 'delegation')
    return ownerOf.get(key('delegation', citingDelegation.value.id)) ?? key('asset', topAsset(evidence.assetId))
  return key('asset', topAsset(evidence.assetId))
}
