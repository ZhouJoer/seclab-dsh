/** Reports render submitted facts and fixed excerpts without model synthesis. @module */
import { expect, it } from 'vitest'
import { renderReport } from '../src/workbench/report.ts'
import { engagementSchema, evidenceSchema, findingSchema, workspaceAssetSchema, type SecurityRecord } from '../src/workbench/model.ts'
const limits = { reportMaxFindings: 1, maxOutputBytes: 16384 }
function fixture(): SecurityRecord[] {
  return [{ kind: 'engagement', value: engagementSchema.parse({ id: 'project', title: '源码调查', objective: '检查登录路径',
    environmentIds: [], stopped: false, maxAttempts: 3, completion: { status: 'running', updatedAt: 1, detail: '',
      summary: '静态分析发现可疑路径', methods: ['读取处理函数'], analysis: ['比较调用条件'],
      results: [{ title: '结果', result: '已定位处理函数', evidenceIds: ['evidence'] }], limitations: '未做运行验证',
      recommendations: [{ findingId: 'finding', text: '验证调用者权限' }] } }) },
  { kind: 'evidence', value: evidenceSchema.parse({ id: 'evidence', engagementId: 'project', assetId: 'workspace', title: 'src/login.ts:2-3',
    summary: '代码片段', artifact: { sha256: 'a'.repeat(64), size: 10, mediaType: 'application/json' }, provider: 'source-citation',
    operation: 'read', toolVersion: 'recorded-session', request: {}, source: { sessionId: 'session', callId: 'read' },
    incomplete: false, createdAt: 1, citation: { path: 'src/login.ts', startLine: 2, endLine: 3, resultSeq: 4, text: 'if (user) {\n  run();' } }) },
  { kind: 'finding', value: findingSchema.parse({ id: 'finding', engagementId: 'project', assetId: 'workspace', title: '待核实登录路径',
    explanation: '权限条件需要核实', conditions: '外部请求', status: 'suspected', evidenceIds: ['evidence'], review: '' }) }]
}
it('renders exact observed excerpts, supplied narrative and separate recommendations', () => {
  const records = fixture()
  records.push({ kind: 'asset', value: workspaceAssetSchema.parse({ kind: 'workspace', id: 'workspace', engagementId: 'project', label: 'Source workspace', root: '/source' }) })
  const report = renderReport(records, limits)
  expect(report.markdown).toContain('### 范围\n- Source workspace：/source')
  expect(report.markdown).toContain('src/login.ts:2-3')
  expect(report.markdown).toContain('        if (user) {\n          run();')
  expect(report.markdown).toContain('疑似')
  expect(report.markdown).toContain('[^reference-1]')
  expect(report.markdown).toContain('[^reference-1]: src/login.ts:2-3')
  expect(report.markdown).toContain('证据 ID：evidence')
  expect(report.markdown).toContain('会话：session；调用：read')
  expect(report.markdown).toContain('原始产物 SHA-256：' + 'a'.repeat(64))
  expect(report.markdown).not.toContain('<a id=')
  expect(report.markdown).toContain('验证调用者权限')
  expect(report.recommendationsMarkdown).toContain('验证调用者权限')
})

it('leads with the verdict and a finding table before any process section', () => {
  const records = fixture()
  const project = records.find(item => item.kind === 'engagement')!
  const finding = records.find(item => item.kind === 'finding')!
  finding.value = { ...finding.value, impact: '匿名请求可越权执行命令', status: 'confirmed' }
  project.value = { ...project.value, completion: { ...project.value.completion!, verdict: '登录校验可被绕过。' } }
  const markdown = renderReport(records, limits).markdown
  expect(markdown).toMatch(/^# 源码调查：安全分析报告\n\n## 结论\n登录校验可被绕过。\n/mu)
  expect(markdown).toContain('| 待核实登录路径 | 匿名请求可越权执行命令 | 外部请求 | 确认 |')
  expect(markdown.indexOf('## 结论')).toBeLessThan(markdown.indexOf('## 依据'))
  expect(markdown.indexOf('## 依据')).toBeLessThan(markdown.indexOf('## 附录'))
})

it('states an explicit no-finding conclusion with its coverage', () => {
  const records = fixture().filter(item => item.kind !== 'finding')
  const project = records.find(item => item.kind === 'engagement')!
  project.value = { ...project.value, completion: { ...project.value.completion!, verdict: '未发现可利用的越权路径。',
    recommendations: undefined, noFindingReason: '审阅了全部 12 个路由处理器及其鉴权中间件。' } }
  const markdown = renderReport(records, limits).markdown
  expect(markdown).toContain('## 结论\n未发现可利用的越权路径。')
  expect(markdown).toContain('**未发现可确认的漏洞。** 审阅了全部 12 个路由处理器及其鉴权中间件。')
  expect(markdown).not.toContain('| 发现 |')
})

it('falls back to the summary when no verdict was submitted', () => {
  const records = fixture()
  const markdown = renderReport(records, limits).markdown
  expect(markdown).toContain('## 结论\n静态分析发现可疑路径')
  expect(markdown).not.toContain('### 执行摘要')
})

it('includes reference definitions in a standalone findings appendix', () => {
  const records = fixture()
  const finding = records.find(item => item.kind === 'finding')!
  records.push({ kind: 'finding', value: { ...finding.value, id: 'second', title: 'Additional finding' } })
  expect(renderReport(records, limits).findingsMarkdown).toContain('[^reference-1]: src/login.ts:2-3')
})
it('does not require new narrative fields for legacy saved outcomes', () => {
  const records = fixture()
  const project = records.find(item => item.kind === 'engagement')!
  delete project.value.completion!.summary
  delete project.value.completion!.analysis
  expect(renderReport(records, limits).markdown).not.toContain('### 执行摘要')
})

it('preserves every captured call and failure in native log references', () => {
  const records = fixture()
  const evidence = records.find(item => item.kind === 'evidence')!.value
  delete evidence.citation
  evidence.provider = 'session-tool'
  evidence.request = { callIds: ['first', 'second'] }
  evidence.failure = 'output file missing'
  evidence.incomplete = true
  const markdown = renderReport(records, limits).markdown
  expect(markdown).toContain('调用：first、second')
  expect(markdown).toContain('执行失败：output file missing')
  expect(markdown).toContain('此观察不完整或未证明完整性。')
})
it('renders older uncertain evidence without asserting completeness', () => {
  const records = fixture()
  records.find(item => item.kind === 'evidence')!.value.incomplete = true
  expect(renderReport(records, limits).markdown).toContain('未证明完整性')
})
it('rejects missing evidence and oversized complete output', () => {
  expect(() => renderReport(fixture().filter(item => item.kind !== 'evidence'), limits)).toThrow('missing evidence')
  expect(() => renderReport(fixture(), { ...limits, maxOutputBytes: 10 })).toThrow('byte budget')
})
it('requires a saved submission and never manufactures one', () => {
  const records = fixture()
  delete records.find(item => item.kind === 'engagement')!.value.completion
  expect(() => renderReport(records, limits)).toThrow('Submit task results')
})
