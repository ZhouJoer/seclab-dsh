/** Determine which acceptance or progress receipt belongs to the current user's report. */

function parseJson(text) {
  try { return JSON.parse(text) }
  catch (_error) { return undefined /* A malformed result cannot acknowledge a saved outcome. */ }
}

function callKind(call) {
  if (call.name === 'security_complete') return 'completion'
  if (call.name === 'security_checkpoint' || call.name === 'security_progress') return 'checkpoint'
  if (call.name !== 'security_command' && call.name !== 'premise_check') return undefined
  const args = typeof call.arguments === 'string' ? parseJson(call.arguments) : call.arguments
  if (call.name === 'premise_check') return args?.action === 'save' ? 'checkpoint' : undefined
  // Older sessions logged the command as an encoded string.
  const command = typeof args?.command === 'string' ? parseJson(args.command) : args
  const kind = command?.action?.kind
  if (kind === 'complete-task') return 'completion'
  if (kind === 'checkpoint' || kind === 'progress' || kind === 'finish') return 'checkpoint'
  return undefined
}

const committed = value => value?.committed === true && Number.isSafeInteger(value.revision) && value.revision >= 0

function acceptanceGap(result, code) {
  if (code === 'COMPLETION_REVIEW_STALE') return '提交期间目标或证据已变化，当前目标尚待重新验收。'
  if (code !== 'COMPLETION_REVIEW_REQUIRED' || result?.saved !== false) return '完成提交没有取得有效回执，整体验收状态尚未确认。'
  if (['reviewed', 'unreviewed'].includes(result.status) && ['missing-required-check', 'insufficient-evidence'].includes(result.decision)
    && typeof result.nextCheck === 'string' && result.nextCheck.trim()) return result.nextCheck.trim()
  if (result.issue === 'policy-disabled' || result.message === '当前用户策略未启用自动复核。完成声明未审核；可保存部分进展并交付已验证结果。')
    return '当前策略未启用自动复核，整体验收尚未确认。'
  if (['objective-items-missing', 'missing-requirements', 'pending-requirement', 'invalid-requirement'].includes(result.issue))
    return '原始要求尚未逐项验收，须保留所有未验证的必答项。'
  if (['uncited-result', 'unreadable-result', 'unmatched-evidence', 'unsupported-evidence', 'incomplete-item-review', 'unmatched-item-review'].includes(result.issue))
    return '部分结果缺少与该项验收条件对应的核验依据，其他项的成功不能替代。'
  if (result.issue === 'packet-over-budget' || result.referenceIssues?.length || result.missing?.length || result.unavailable?.length)
    return '已提交的来源未通过完成证据检查，仍需能覆盖目标终点的完整记录。'
  return '现有完成声明未通过验收，仍需说明目标终点及其直接验证。'
}

/**
 * Read completed operations in the current human request. Parallel rejections cannot undo a committed submission.
 * @param session - session containing public tool calls and their linked results.
 * @returns the latest applicable acceptance or progress status, or undefined before any such operation settles.
 */
export function reportAcceptance(session) {
  const events = session.snapshotEvents()
  const start = events.findLastIndex(event => event.type === 'user/message' && event.data.source?.kind === 'user')
  if (start < 0) return undefined
  const userSeq = events[start].seq
  const calls = new Map()
  let accepted, rejected, checkpoint
  for (let index = start + 1; index < events.length; index++) {
    const event = events[index]
    if (event.type === 'tool/call') {
      const kind = callKind(event.data)
      if (kind) {
        const pending = calls.get(event.data.callId) ?? new Map()
        pending.set(event.seq, kind)
        calls.set(event.data.callId, pending)
      }
      continue
    }
    if (event.type !== 'tool/result') continue
    const { message, error } = event.data
    const pending = calls.get(message.toolCallId)
    if (!pending) continue
    const linked = event.sourceEventSeqs?.filter(seq => pending.has(seq)) ?? [...pending.keys()]
    if (linked.length !== 1) continue
    const [callSeq] = linked
    const kind = pending.get(callSeq)
    pending.delete(callSeq)
    if (!pending.size) calls.delete(message.toolCallId)
    const body = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    const result = parseJson(message.isError ? body.replace(/^Error: /, '') : body)
    const receipt = { userSeq, resultSeq: event.seq }
    if (kind === 'checkpoint') {
      if (!message.isError && (committed(result) || result?.status === 'saved' && result.scientificallyVerified === false && committed(result.receipt)))
        checkpoint = { kind: 'checkpoint', ...receipt, gap: '仅保存了阶段进展，完整目标仍待验收。' }
    } else if (!message.isError && committed(result)) {
      accepted = { kind: 'accepted', ...receipt }
    } else if (!rejected || callSeq > rejected.callSeq) {
      rejected = { callSeq, status: { kind: 'unaccepted', ...receipt, gap: acceptanceGap(result, error?.code) } }
    }
  }
  if (accepted && (!rejected || rejected.callSeq <= accepted.resultSeq)) return accepted
  return rejected?.status ?? checkpoint
}
