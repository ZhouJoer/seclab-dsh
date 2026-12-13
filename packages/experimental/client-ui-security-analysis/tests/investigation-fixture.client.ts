/** Independent investigation records with dependency, review and incomplete-output cases. @module */
import { recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'

/** Create a checkpoint for an archive whose entries have not been opened.
 * @returns a saved excerpt and its source in a committed tool result.
 */
export function archiveCheckpointFixture(): WorkbenchView {
  return { revision: 1, records: [recordSchema.parse({ kind: 'checkpoint', value: {
    id: 'directory', engagementId: 'project', phase: 'recon', title: 'Read archive directory',
    reason: 'Inventory the archive', summary: 'The directory lists an appendix.', next: 'Read the appendix.',
    evidenceIds: [], findings: [], createdAt: 1, updatedAt: 2,
    observations: [{ sessionId: 'archive-session', callId: 'archive-directory-reader', resultSeq: 18,
      quote: 'entry: appendix.txt\n  pages: 4', scope: 'Directory listing only.', unknown: 'The four pages have not been read.' }],
  } })] }
}

/** An archive entry was corrected and a separate page count lost its supporting judgment.
 * @returns linked interpretations and the saved directory observation.
 */
export function archiveJudgmentFixture(): WorkbenchView {
  const checkpoint = archiveCheckpointFixture().records.find(item => item.kind === 'checkpoint')!.value
  const base = { engagementId: 'project', dependsOn: [], evidenceIds: [], observations: [] }
  const judgments = [
    { ...base, id: 'old', title: 'The appendix is missing', status: 'superseded', replacedBy: 'current' },
    { ...base, id: 'current', title: 'The directory lists the appendix', status: 'active', replaces: 'old',
      checkpoint: { id: checkpoint.id, updatedAt: checkpoint.updatedAt }, evidenceIds: ['listing'], observations: checkpoint.observations,
      comparison: { criterion: 'Look for the exact entry name.', result: 'The listing contains appendix.txt.', outcome: 'supports' } },
    { ...base, id: 'count', title: 'All pages are present', status: 'withdrawn', reason: 'Only the directory was read.' },
    { ...base, id: 'complete', title: 'The archive is complete', status: 'stale', dependsOn: ['count'] },
  ]
  return { revision: 8, records: [
    { kind: 'checkpoint', value: { ...checkpoint, evidenceIds: ['listing'] } },
    recordSchema.parse({ kind: 'evidence', value: { id: 'listing', engagementId: 'project', assetId: 'archive',
      title: 'Directory listing', summary: 'One appendix', artifact: { sha256: 'a'.repeat(64), size: 12, mediaType: 'text/plain' },
      provider: 'source', operation: 'read', toolVersion: '1', request: {}, source: { sessionId: 'archive-session', callId: 'archive-directory-reader' },
      incomplete: false, method: 'static', createdAt: 1 } }),
    ...judgments.map(value => recordSchema.parse({ kind: 'judgment', value })),
  ] }
}

/** Create independently mutable records for each graph test.
 * @returns project records including one missing historical reference.
 */
export function investigationFixture(): WorkbenchView {
  const artifact = { sha256: 'a'.repeat(64), size: 100, mediaType: 'text/plain' }
  const records = [
    { kind: 'asset', value: { id: 'input', engagementId: 'project', label: 'Invoice service', artifact, format: 'other', identity: 'measured' } },
    ...['read', 'verify'].map((id, index) => ({ kind: 'check', value: { id, engagementId: 'project', assetId: 'input', title: index ? 'Check ownership' : 'Read handler',
      phase: 'assessment', criterion: 'Compare owner access', dependencies: index ? ['read'] : [], evidenceIds: index ? [] : ['source'], status: index ? 'blocked' : 'completed', attempts: 1, rationale: index ? 'Target unavailable' : '' } })),
    { kind: 'evidence', value: { id: 'source', engagementId: 'project', assetId: 'input', checkId: 'read', title: 'Handler source', summary: 'No owner comparison',
      artifact, provider: 'source', operation: 'read', toolVersion: '1', request: {}, source: { sessionId: 'session', callId: 'call' }, incomplete: false, method: 'static', createdAt: 1 } },
    { kind: 'evidence', value: { id: 'partial', engagementId: 'project', assetId: 'input', title: 'Partial response', summary: 'Capture interrupted',
      artifact, provider: 'web', operation: 'request', toolVersion: '1', request: {}, source: { sessionId: 'session', callId: 'other' }, incomplete: true, failure: 'Timeout', createdAt: 2 } },
    { kind: 'finding', value: { id: 'finding', engagementId: 'project', assetId: 'input', title: 'Missing ownership check', explanation: 'Caller can select another invoice', status: 'suspected', evidenceIds: ['source', 'missing'], conditions: 'Runtime reachability unverified', review: '' } },
    { kind: 'review', value: { id: 'review', engagementId: 'project', assetId: 'input', findingId: 'finding', findingHash: 'b'.repeat(64), reviewerSessionId: 'reviewer',
      verdict: 'confirmed', supportingEvidenceIds: ['source'], opposingEvidenceIds: ['partial'], explanation: 'Inspect the caller', uncertainty: 'Historical review', createdAt: 2 } },
    { kind: 'checkpoint', value: { id: 'first', engagementId: 'project', phase: 'recon', title: 'Locate entry point', summary: 'One handler', reason: '', next: 'Read authorization', evidenceIds: [], findings: [], createdAt: 1, updatedAt: 1 } },
    { kind: 'checkpoint', value: { id: 'second', engagementId: 'project', previousCheckpointId: 'first', phase: 'assessment', title: 'Inspect authorization', summary: '', reason: '', next: '', evidenceIds: [], findings: [{ id: 'finding', title: 'Old title', status: 'confirmed' }], createdAt: 2, updatedAt: 2 } },
  ]
  return { revision: 5, records: records.map(record => recordSchema.parse(record)) }
}

/** Two statements share a reading in projects with and without item verification.
 * @param checklist - include registered checks with matching direction and result references.
 * @returns committed inventory records.
 */
export function inventoryFixture(checklist: boolean): WorkbenchView {
  const asset = { kind: 'asset', value: { id: 'catalog', engagementId: 'project', label: 'Input catalog',
    kind: 'workspace', root: '/catalog' } }
  const rows = ['Count entries', 'Compare entries'].map((title, index) => ({
    title, key: 'key-' + String(index), checkId: 'check-' + String(index), result: index ? 'Both colors appear' : 'Two entries',
  }))
  const completion = { status: 'saved', detail: '', updatedAt: 4, summary: 'Catalog reviewed', limitations: 'One catalog',
    checkpointId: 'last', results: rows.map(row => ({ ...(checklist && { requirement: row.key }),
      title: row.title + ' result', result: row.result, evidenceIds: ['catalog-read'] })) }
  const direction = { engagementId: 'project', phase: 'recon', summary: 'Compared records', reason: '', next: '',
    evidenceIds: [], findings: [], createdAt: 2, updatedAt: 2 }
  const records = [
    asset,
    { kind: 'engagement', value: { id: 'project', title: 'Inventory', objective: 'Review catalog',
      environmentIds: ['local'], maxAttempts: 1, stopped: false, completion,
      ...(checklist && { requirements: { version: 1, items: rows.map(({ key, checkId }) => ({ key, checkId, required: true })) } }) } },
    ...(checklist ? rows.map((row, index) => ({ kind: 'check', value: {
      id: row.checkId, engagementId: 'project', assetId: 'catalog', title: row.title,
      phase: 'recon', criterion: 'Inspect the catalog', dependencies: index ? ['check-0'] : [],
      evidenceIds: ['catalog-read'], status: 'completed', attempts: 1, rationale: row.result, coverage: 'Current entries',
    } })) : []),
    ...(checklist ? [{ kind: 'checkpoint', value: { ...direction, id: 'previous', title: 'First review', checkId: 'check-0' } }] : []),
    { kind: 'checkpoint', value: { ...direction, id: 'last', title: 'Final review', updatedAt: 3,
      ...(checklist && { previousCheckpointId: 'previous', checkId: 'check-1', evidenceIds: ['catalog-read'] }) } },
    { kind: 'evidence', value: { id: 'catalog-read', engagementId: 'project', assetId: 'catalog', title: 'Catalog lines',
      summary: 'Two rows', provider: 'source', operation: 'read', toolVersion: '1', request: {}, incomplete: false,
      artifact: { sha256: 'a'.repeat(64), size: 20, mediaType: 'text/plain' },
      source: { sessionId: 'session', callId: 'call' }, createdAt: 1 } },
  ]
  return { revision: 4, records: records.map(record => recordSchema.parse(record)) }
}
