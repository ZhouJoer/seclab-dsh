/** Stable Markdown projection of a human-reviewed mining report. */

import type {
  MiningConfirmedFinding, MiningFindingEvidence, MiningReport, MiningSource, MiningSourceLocation,
} from './types.ts'

/**
 * Render one report without adding facts that are absent from durable project, snapshot, evidence, or review records.
 * @param report - Confirmed findings and the project snapshot they review.
 * @returns Markdown suitable for a human security reviewer.
 */
export function renderMiningReport(report: MiningReport): string {
  const lines = [
    `# Security review: ${text(report.project.title)}`,
    '',
    `- Report: ${text(report.id)}`,
    `- Generated at: ${timestamp(report.generatedAt)}`,
    `- Content digest: ${text(report.contentDigest)}`,
    `- Project: ${text(report.project.id)}`,
    `- State: ${text(report.project.state.kind)}`,
    `- Source: ${source(report.project.source)}`,
    `- Checks: ${report.project.checks.map(text).join(', ')}`,
    `- Snapshot: ${text(report.snapshot?.id ?? 'unavailable')}`,
  ]
  if (report.snapshot?.git !== undefined) {
    lines.push(`- Git commit: ${text(report.snapshot.git.commit)}`, `- Dirty worktree: ${report.snapshot.git.dirty ? 'yes' : 'no'}`)
  }
  lines.push('', '## Snapshot coverage', '')
  if (report.snapshot === undefined) {
    lines.push('The durable project predates snapshot binding; source coverage cannot be reconstructed.')
  } else {
    lines.push(`Files: ${report.snapshot.files.length}; bytes: ${report.snapshot.totalBytes}.`)
    if (report.snapshot.coverageGaps.length === 0) lines.push('', 'No recorded snapshot coverage gaps.')
    else {
      lines.push('')
      for (const gap of report.snapshot.coverageGaps) {
        const path = gap.path === undefined ? '' : ` at ${text(gap.path)}`
        lines.push(`- ${text(gap.kind)}${path}: ${text(gap.detail)}`)
      }
    }
  }
  lines.push('', `## Confirmed findings (${report.findings.length})`, '')
  if (report.findings.length === 0) lines.push('No finding passed both independent machine review and human signoff.')
  else for (const finding of report.findings) renderFinding(lines, finding)
  lines.push('', '## Excluded candidates', '', `${report.omittedFindings} candidate(s) were unconfirmed or rejected and are not included above.`)
  for (const findingId of report.omittedFindingIds) lines.push(`- ${text(findingId)}`)
  lines.push('')
  return lines.join('\n')
}

function renderFinding(lines: string[], finding: MiningConfirmedFinding): void {
  lines.push(`### [${finding.severity.toUpperCase()}] ${text(finding.title)}`, '')
  lines.push(text(finding.summary), '')
  lines.push(`- Kind: ${text(finding.kind)}`)
  lines.push(`- Finding: ${text(finding.id)}`)
  lines.push(`- Locations: ${finding.locations.map(location).join('; ')}`)
  renderEvidence(lines, finding.evidence)
  lines.push(`- Evidence producer: ${text(finding.evidence.producerRunId)}`)
  lines.push(`- Independent machine reviewer: ${text(finding.disposition.machineReview.reviewerRunId)}`)
  lines.push(`- Machine reviewed at: ${timestamp(finding.disposition.machineReview.reviewedAt)}`)
  lines.push(`- Machine review: ${text(finding.disposition.machineReview.rationale)}`)
  lines.push(`- Human reviewer: ${text(finding.disposition.humanSignoff.reviewerId)}`)
  lines.push(`- Human signed at: ${timestamp(finding.disposition.humanSignoff.signedAt)}`)
  lines.push(`- Human signoff: ${text(finding.disposition.humanSignoff.rationale)}`, '')
}

function renderEvidence(lines: string[], evidence: MiningFindingEvidence): void {
  if (evidence.kind === 'dynamic-confirmation') {
    lines.push('- Evidence: dynamic confirmation')
    lines.push(`- Environment: ${text(evidence.environment)}`)
    lines.push(`- Observed impact: ${text(evidence.observedImpact)}`)
    lines.push('- Reproduction:')
    evidence.reproduction.forEach((step, index) => { lines.push(`  ${index + 1}. ${text(step)}`) })
    lines.push('- Artifacts:')
    for (const artifact of evidence.artifactRefs) lines.push(`  - ${text(artifact)}`)
    return
  }
  lines.push('- Evidence: complete static proof')
  lines.push(`- Entry point: ${location(evidence.entryPoint)}`)
  lines.push(`- Dangerous operation: ${location(evidence.dangerousOperation)}`)
  lines.push('- Proof trace:')
  for (const step of evidence.trace) lines.push(`  - ${location(step.location)}: ${text(step.fact)}`)
  lines.push('- Required preconditions:')
  for (const precondition of evidence.requiredPreconditions) lines.push(`  - ${text(precondition)}`)
  lines.push('- Eliminated alternatives:')
  for (const alternative of evidence.eliminatedAlternatives) lines.push(`  - ${text(alternative)}`)
}

function source(value: MiningSource): string {
  return value.kind === 'git'
    ? `${text(value.url)} at ${text(value.revision)}`
    : text(value.path)
}

function location(value: MiningSourceLocation): string {
  const column = value.column === undefined ? '' : `:${value.column}`
  const symbol = value.symbol === undefined ? '' : ` (${text(value.symbol)})`
  return `${text(value.path)}:${value.line}${column}${symbol}`
}

function text(value: string): string {
  return value.replace(/[\r\n]+/gu, ' ').replace(/[\\`*_[\]<>#]/gu, '\\$&')
}

function timestamp(value: number): string {
  return new Date(value).toISOString()
}
