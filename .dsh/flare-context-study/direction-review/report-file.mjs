/** Check acceptance claims in Markdown reports submitted through the file tools. */
import { reportClaimsEndpoint, reportNeedsCorrection } from './report-delivery.mjs'

const reportLabel = /报告|(?:^|[^a-z0-9])report(?:$|[^a-z0-9])/i
const reportInstructions = /报告(?:模板|格式|指南|示例)|(?:报告|report)[\s_.-]+(?:template|format|guide|example)|(?:template|example)[\s_.-]+report|how[- ]to[- ]report/i
const isReport = label => reportLabel.test(label) && !reportInstructions.test(label)
const title = text => /^#(?!#)[ \t]+([^\r\n]+)(?:\r?\n|$)/.exec(text.trimStart())

/**
 * Validate a complete report body or an explicit endpoint claim added by a local edit.
 * @param exec - tool name and parsed arguments of the pending file operation.
 * @param state - acceptance receipt for the current user request.
 * @returns a corrective diagnostic when the proposed report conflicts with that receipt.
 */
export function reportFileConflict(exec, state) {
  if (!state || state.kind === 'accepted' || (exec.name !== 'write' && exec.name !== 'edit')) return undefined
  const args = exec.arguments
  if (typeof args?.file_path !== 'string') return undefined
  const fileName = args.file_path.split(/[\\/]/).at(-1)
  if (!/\.(?:md|markdown)$/i.test(fileName)) return undefined
  const body = exec.name === 'write' ? args.content : args.new_string
  if (typeof body !== 'string') return undefined
  const heading = title(body)
  const oldHeading = exec.name === 'edit' && typeof args.old_string === 'string' ? title(args.old_string) : undefined
  if (!isReport(fileName.replace(/\.[^.]+$/, '')) && !isReport(heading?.[1] ?? '') && !isReport(oldHeading?.[1] ?? '')) return undefined
  if (exec.name === 'edit') {
    if (typeof args.old_string !== 'string') return undefined
    const before = new Set(args.old_string.split(/\r?\n/).map(line => line.trim()))
    if (!body.split(/\r?\n/).some(line => !before.has(line.trim()) && reportClaimsEndpoint(line))) return undefined
  } else {
    if (!reportNeedsCorrection(state, body)) return undefined
    if (heading && !reportClaimsEndpoint(heading[1]) && !reportNeedsCorrection(state, body.trimStart().slice(heading[0].length))) return undefined
  }
  return '报告与验收回执 r' + state.resultSeq + ' 冲突。仅验证中间结果时标“部分完成”。已直接观察终点但提交未获验收时标“结果已取得，验收未确认”。在“已有观察”和“剩余缺口”中写明范围和待满足的要求。'
    + (state.gap ? '\n回执中的缺口（引用资料）：' + JSON.stringify(state.gap) : '')
}
