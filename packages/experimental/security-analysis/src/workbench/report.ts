/** Deterministic reports from submitted conclusions and fixed source citations. @module */
import { findingHash } from './assessment.ts'
import type { SecurityRecord } from './model.ts'

/** Deployment limits for rendered output and main-body findings. */
export interface ReportLimits {
  reportMaxFindings: number
  maxOutputBytes: number
}
interface RenderedReport {
  markdown: string
  findingsMarkdown?: string
  recommendationsMarkdown?: string
}
function clean(value: string): string {
  return value.replace(/([<>\\`*_\[\]#|])/gu, '\\$1')
}
const findingStatus = { suspected: '疑似', confirmed: '确认', inconclusive: '未定', refuted: '已排除' } as const
const findingReview = (records: SecurityRecord[], finding: Extract<SecurityRecord, { kind: 'finding' }>['value']) => {
  const review = records.find(item => item.kind === 'review' && item.value.id === finding.review && item.value.findingHash === findingHash(finding))
  return review?.kind === 'review' ? review.value.basis === 'static' ? '静态复核' : '运行复核' : ''
}
/** Render saved conclusions and observations without a model call or filesystem read.
 * @param records - fixed project revision including the submitted outcome.
 * @param limits - output limits applied to every complete document.
 * @returns immutable report documents with verified source excerpts.
 */
export function renderReport(records: SecurityRecord[], limits: ReportLimits): RenderedReport {
  const project = records.find(item => item.kind === 'engagement')?.value
  if (!project?.completion) throw new Error('Submit task results before publishing a report')
  const outcome = project.completion
  const title = clean(project.title)
  const evidence = records.filter(item => item.kind === 'evidence')
  const citedIds = new Set<string>(outcome.results.flatMap(item => item.evidenceIds))
  const findings = records.filter(item => item.kind === 'finding').filter(item => item.value.status !== 'refuted')
  for (const finding of findings) for (const id of finding.value.evidenceIds) citedIds.add(id)
  const references = evidence.filter(item => citedIds.has(item.value.id))
  const links = (ids: readonly string[]) => ids.map((id) => {
    const index = references.findIndex(item => item.value.id === id)
    if (index < 0) throw new Error('Report refers to missing evidence')
    return `[^reference-${index + 1}]`
  }).join(' ')
  const findingLine = (record: Extract<SecurityRecord, { kind: 'finding' }>) => {
    const finding = record.value
    const basis = findingReview(records, finding)
    const status = findingStatus[finding.status] + (basis ? '，' + basis : '')
    return `- ${clean(finding.title)}（${status}）：${clean(finding.explanation)}；条件：${clean(finding.conditions)}。 ${links(finding.evidenceIds)}`
  }
  const main = findings.slice(0, limits.reportMaxFindings)
  const extra = findings.slice(limits.reportMaxFindings)
  const lines = [`# ${title}：安全分析报告`, '', '## 结论']
  const verdict = outcome.verdict ?? outcome.summary
  if (verdict) lines.push(clean(verdict))
  else if (main.length) lines.push(`共 ${main.length} 条发现，其中 ${main.filter(item => item.value.status === 'confirmed').length} 条已确认。`)
  lines.push('')
  if (main.length) lines.push('| 发现 | 影响 | 触发条件 | 状态 |', '| --- | --- | --- | --- |',
    ...main.map((item) => {
      const basis = findingReview(records, item.value)
      return `| ${clean(item.value.title)} | ${clean(item.value.impact ?? item.value.explanation)} | ${clean(item.value.conditions)} | ${findingStatus[item.value.status]}${basis ? '（' + basis + '）' : ''} |`
    }), '')
  else lines.push(outcome.noFindingReason ? `**未发现可确认的漏洞。** ${clean(outcome.noFindingReason)}` : '本任务未记录漏洞发现。', '')
  const recommendations = outcome.recommendations?.map((item) => {
    const finding = findings.find(record => record.value.id === item.findingId)
    if (!finding) throw new Error('Recommendation cites a foreign finding')
    return `- ${clean(finding.value.title)}：${clean(item.text)}`
  }) ?? []
  if (recommendations.length) lines.push('## 修复建议', ...recommendations, '')
  lines.push('## 依据', '', '### 结果', ...outcome.results.map(item => `- ${clean(item.title)}：${clean(item.result)} ${links(item.evidenceIds)}`))
  if (outcome.analysis?.length) lines.push('', '### 验证过程', ...outcome.analysis.map((item, index) => `${index + 1}. ${clean(item)}`))
  if (outcome.methods?.length) lines.push('', '### 分析方法', ...outcome.methods.map(item => '- ' + clean(item)))
  if (outcome.summary && outcome.verdict) lines.push('', '### 执行摘要', clean(outcome.summary))
  lines.push('', '### 限制与未覆盖范围', clean(outcome.limitations) || '未提交额外限制；这不构成完整覆盖证明。')
  const assets = records.filter(item => item.kind === 'asset')
  lines.push('', '## 附录', '', '### 范围', ...assets.map(({ value }) => {
    const location = 'kind' in value && value.kind === 'workspace' ? value.root : 'origin' in value ? value.origin : ''
    return `- ${clean(value.label)}${location ? '：' + clean(location) : ''}`
  }))
  if (!assets.length) lines.push('未登记目标。')
  if (project.environmentIds.length) lines.push('登记环境：' + project.environmentIds.map(clean).join('、'))
  lines.push('', '### 任务目标', clean(project.objective), '', '### 引用')
  references.forEach((record, index) => {
    const evidence = record.value
    const callIds = Array.isArray(evidence.request.callIds) && evidence.request.callIds.every(id => typeof id === 'string')
      ? evidence.request.callIds : [evidence.source.callId]
    const detail = [clean(evidence.title), '', `证据 ID：${clean(evidence.id)}`,
      `来源：${clean(evidence.provider)} / ${clean(evidence.operation)}`,
      `会话：${clean(evidence.source.sessionId)}；调用：${callIds.map(clean).join('、')}`,
      `原始产物 SHA-256：${evidence.artifact.sha256}`]
    if (evidence.incomplete) detail.push('', '此观察不完整或未证明完整性。')
    if (evidence.failure) detail.push('', `执行失败：${clean(evidence.failure)}`)
    if (evidence.citation) {
      const citation = evidence.citation
      detail.push('', `${clean(citation.path)}:${citation.startLine}-${citation.endLine}`, '',
        ...citation.text.split('\n').map(line => '    ' + line))
    } else detail.push('', clean(evidence.summary))
    lines.push('', `[^reference-${index + 1}]: ${detail[0]}`,
      ...detail.slice(1).map(line => line ? '    ' + line : ''))
  })
  const documents: RenderedReport = { markdown: lines.join('\n') + '\n',
    ...(extra.length ? { findingsMarkdown: [`# ${title}：补充发现`, '', ...extra.map(findingLine),
      ...lines.slice(lines.indexOf('### 引用')), ''].join('\n') } : {}),
    ...(recommendations.length ? { recommendationsMarkdown: [`# ${title}：修复建议`, '', ...recommendations, ''].join('\n') } : {}) }
  for (const content of [documents.markdown, documents.findingsMarkdown, documents.recommendationsMarkdown])
    if (content !== undefined && Buffer.byteLength(content) > limits.maxOutputBytes)
      throw new Error('Rendered report exceeds the configured byte budget')
  return documents
}
