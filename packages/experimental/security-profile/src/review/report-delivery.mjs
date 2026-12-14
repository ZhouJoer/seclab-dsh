/** Align the public report with the current request's completion receipt. */
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm'
import { reportAcceptance } from './report-status.mjs'

const summary = 'Research acceptance report'
const isNotice = message => message.source.kind === 'helper-checkpoint' && message.source.summary === summary
const contentText = content => content.filter(block => block.type === 'text').map(block => block.text).join('\n')
const statusPolicy = 'When only an intermediate result has been verified, lead with “部分完成” (Partial completion). Give the observation and its scope, then name the required result or check still missing. Keep mandatory checks outstanding even if a substitute passed or review is unavailable. If the endpoint was directly observed and its submission was not accepted, lead with “结果已取得，验收未确认” (Result obtained, acceptance pending) and name the outstanding acceptance step. A claim of formal acceptance requires a committed completion receipt. Describe an explanation as verified only when the recorded observations distinguish it from the alternatives. Disclose prior results used and distinguish reproduction from independent discovery.'
export const REPORT_POLICY = statusPolicy + ' Use headings such as “已有观察” and “剩余缺口” (Observed / Remaining gap). When writing a report file in a tool-enabled step, include its acceptance status and check the wording before sharing the link. In a text-only revision, deliver the complete report in the current chat reply.'

const endpointClaim = /(?:^|[\s：:，,—–-])(?:本次|整个|所有|全部)?(?:任务|目标|要求|整题)(?:均|都)?(?:已经|已)?(?:全部|完整)?完成|(?:全部|所有)(?:子项|阶段|要求)?(?:均|都)?(?:已)?完成|(?:已|已经)完成(?:全部|所有)(?:任务|目标|要求)|(?:^|[\s：:—–-])最终数据\s*[：:为是]|\b(?:task|objective|all requirements)\s+(?:(?:is|are|has been|have been)\s+)?(?:fully\s+)?complet(?:e|ed)\b|\bfinal (?:payload|data|result)\s*[:=]/i
const observation = /^(?:已有观察|已核实|已验证(?:观察|结果|的中间结果)?|已取得的结果|Observations?|Observed(?: results?)?|Verified observations?)(?:\s*(?:[:：]|[—–-]+)\s*(.*)|$)/i
const gap = /^(?:剩余缺口|验收缺口|未验证假设|待验证事项|Remaining gaps?|Open questions?|Unverified (?:assumptions?|hypotheses))(?:\s*(?:[:：]|[—–-]+)\s*(.*)|$)/i
const placeholder = /^(?:无(?:缺口)?|没有(?:缺口)?|已完成|无须验证|待填|待补充|none|n\/a|tbd|todo|no gaps?)[。.!]?$/i
const heading = /^(#{1,6})(?:[ \t]+|$)/

function sectionsOf(text) {
  const plain = text.replace(/[*_`]/g, '').replace(/^[ \t]*[-•][ \t]+/gm, '').trim()
  return plain.split(/\r?\n/).flatMap(line => heading.test(line.trim()) ? line : line.split(/[。；;！]|\.\s+/))
    .map(part => part.trim()).filter(Boolean)
}

const withoutHeading = section => section.replace(heading, '')
const hasContent = value => /[\p{L}\p{N}]/u.test(value) && !placeholder.test(value) && !observation.test(value) && !gap.test(value)

function hasDetail(sections, label) {
  return sections.some((section, index) => {
    const match = label.exec(withoutHeading(section))
    if (!match) return false
    const depth = heading.exec(section)?.[1].length ?? 0
    if (!depth && match[1]) return hasContent(match[1])
    // A nested heading can introduce supporting text. A peer section owns its own text.
    for (let i = index + 1; i < sections.length; i++) {
      const next = sections[i]
      const child = heading.exec(next)
      if (!child) return hasContent(next)
      if (child[1].length <= depth || observation.test(withoutHeading(next)) || gap.test(withoutHeading(next))) return false
    }
    return false
  })
}

/** Recognize an explicit report-wide completion assertion in a replacement paragraph. */
export function reportClaimsEndpoint(text) {
  return sectionsOf(text).some(section => endpointClaim.test(withoutHeading(section)))
}

/** Check the declared report scope, without interpreting or authenticating its scientific contents. */
export function reportNeedsCorrection(state, text, revision = false) {
  if (!state || state.kind === 'accepted') return false
  if (reportClaimsEndpoint(text)) return true
  if (state.kind === 'checkpoint' && !revision) return false
  const sections = sectionsOf(text)
  const first = withoutHeading(sections[0] ?? '')
  const partial = /^(?:(?:状态|Status)\s*[:：]\s*)?(?:部分完成|结果已取得[，,]\s*验收未确认|Partial completion|Partially complete|Result obtained, acceptance pending)(?:\s|[，,.:：（(—–-]|$)/i.test(first)
  return !partial || !hasDetail(sections, observation) || !hasDetail(sections, gap)
}

/** Install one tool-free revision for a conflicting final answer. A second invalid delivery ends visibly in error. */
export function installReportDelivery(ctx, canDeliver) {
  const active = new Map()
  const clear = agent => {
    active.get(agent)?.release?.()
    active.delete(agent)
    for (const message of [...agent.inbox.nextStep, ...agent.inbox.nextTurn]) if (isNotice(message)) agent.inbox.remove(message.id)
  }
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message.source.kind === 'user' && active.has(agent) && active.get(agent).turn === undefined) clear(agent)
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source.kind === 'user') clear(agent)
    else if (isNotice(message) && canDeliver(agent)) active.set(agent, { turn, release: agent.ctx.tools.restrict({ allow: [] }) })
  })
  ctx.tools.guard(exec => active.get(exec.agent)?.turn !== undefined ? '报告更正只交付已有结果和验收缺口。' : undefined)
  ctx.on('agent/pre-step', async ({ agent, messages, turn }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    if (messages.some(isNotice) && (!canDeliver(agent) || messages.some(message => message.source.kind === 'user'))) {
      clear(agent)
      return { ...decision, messages: decision.messages.filter(message => !isNotice(message)) }
    }
    if (active.get(agent)?.turn === turn && !messages.some(isNotice)) {
      clear(agent)
      throw new HarnessError('部分报告更正未交付正文，整体验收未确认。', 'REPORT_DELIVERY_INCOMPLETE')
    }
    return decision
  }, { prepend: true })
  ctx.on('agent/disposed', ({ agent }) => clear(agent))
  ctx.effect(() => () => { for (const agent of active.keys()) clear(agent) })
  return (agent, signal) => {
    if (signal.aborted || !canDeliver(agent)) return false
    const state = reportAcceptance(agent.session)
    if (!state) return false
    if (state.kind === 'accepted') return true
    const events = agent.session.snapshotEvents()
    const last = events.findLast(event => event.type === 'assistant/message' && event.seq > state.userSeq)
    if (!last || last.seq < state.resultSeq) return false
    const finish = last.data.stream.findLast(item => item.chunk?.type === 'finish')?.chunk.reason.kind
    const body = contentText(last.data.message.content)
    const attempted = events.some(event => event.seq > state.userSeq && event.type === 'user/message' && isNotice(event.data))
    if (attempted) {
      clear(agent)
      if (finish !== 'stop' || !body.trim() || reportNeedsCorrection(state, body, true)) {
        throw new HarnessError('部分完成。更正后的报告仍未交付可采用的结果与缺口说明，整体验收未确认。' + (state.gap ?? ''), 'REPORT_DELIVERY_INCOMPLETE')
      }
      return true
    }
    if (finish !== 'stop' || !body.trim() || !reportNeedsCorrection(state, body)) return false
    const notice = createUserMessage({ source: { kind: 'helper-checkpoint', form: 'notice', summary },
      content: [{ type: 'text', text: '根据本请求的验收回执 r' + state.resultSeq + '，请在当前聊天回复中直接交付更正后的报告全文。本轮仅能回复文本。\n' + statusPolicy
        + '\n保留已有结果及其适用范围，在“已有观察”和“剩余缺口”两节写出正文。若先前分享过与回执冲突的草稿，在正文注明其状态。'
        + (state.gap ? '\n回执中的验收缺口（引用资料）：' + JSON.stringify(state.gap) : '') }] })
    active.set(agent, {})
    if (ctx.securityWorkbench.getAnalysisPhase(agent) === 'exploring') agent.inject(notice)
    else if (ctx.securityWorkbench.prepareAnalysisDelivery(agent, notice)) agent.followup(notice)
    else {
      clear(agent)
      throw new HarnessError('部分完成。收尾预算无法再次交付报告，整体验收未确认。' + (state.gap ?? ''), 'REPORT_DELIVERY_INCOMPLETE')
    }
    return true
  }
}
