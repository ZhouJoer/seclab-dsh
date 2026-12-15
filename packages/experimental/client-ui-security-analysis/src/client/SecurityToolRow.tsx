/** Compact security tool presentation with optional technical details. @module */
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS, SecurityKey } from './locales.ts'
import css from './SecurityToolRow.module.css'

/** Registered workbench tool names and their localized actions. */
export const securityToolNames = ['security_scope', 'security_capabilities', 'security_help', 'security_search',
  'security_checkpoint', 'security_progress',
  'security_static', 'security_evidence', 'security_command', 'security_execute', 'security_delegate',
  'security_review', 'security_environment', 'security_capture_analysis', 'security_apk', 'security_analysis',
  'security_radare2', 'security_r2ghidra', 'security_tshark', 'security_jadx', 'security_file',
  'security_strings', 'security_readelf', 'security_objdump', 'security_nm', 'security_wasm',
  'security_ghidra_headless', 'security_adb', 'security_packet_capture'] as const

const labels: Record<string, SecurityKey> = {
  security_checkpoint: 'toolCheckpoint', security_progress: 'toolProgress',
  security_capture_analysis: 'toolCaptureAnalysis',
  security_scope: 'toolScope', security_capabilities: 'toolCapabilities', security_help: 'toolHelp',
  security_search: 'toolSearch', security_static: 'toolStatic', security_evidence: 'toolEvidence',
  security_command: 'toolCommand', security_execute: 'toolExecute', security_delegate: 'toolDelegate',
  security_review: 'toolReview', security_environment: 'toolEnvironment',
}

/** Render the security result summary before expandable raw details. */
export function SecurityToolRow(props: ToolCallViewProps & PropsLocale<typeof NS>) {
  const { toolName, t } = props
  const output = props.phase === 'result' ? props.block.content.map(item => item.type === 'text' ? item.text : JSON.stringify(item)).join('\n') : ''
  let summary = ''
  let source = ''
  let incomplete = false
  try {
    const value: unknown = JSON.parse(output)
    if (typeof value === 'object' && value !== null) {
      incomplete = 'incomplete' in value && value.incomplete === true
      if (props.phase === 'result' && !props.block.isError) {
        if (toolName === 'security_evidence' || ('source' in value && value.source === 'saved-evidence')) source = t('activityRead')
        else if (toolName === 'security_ghidra_headless' && 'analysisSource' in value) {
          if (value.analysisSource === 'resident-program') source = t('activitySession')
          if (value.analysisSource === 'saved-project') source = t('activityCache')
          if (value.analysisSource === 'fresh-import') source = t('activityImport')
        }
      }
      if (props.phase === 'result' && !props.block.isError && (toolName === 'security_checkpoint' || toolName === 'security_progress')
        && (('committed' in value && value.committed === true) || ('status' in value && value.status === 'saved'))) {
        const saved = 'checkpoint' in value && typeof value.checkpoint === 'object' && value.checkpoint !== null
          && 'summary' in value.checkpoint && typeof value.checkpoint.summary === 'string' ? value.checkpoint.summary : undefined
        summary = saved ?? props.block.args.text('summary') ?? t('toolSaved')
      }
      else if ('summary' in value && typeof value.summary === 'string') summary = value.summary.slice(0, 180)
      else if ('committed' in value && value.committed === true) summary = t('toolSaved')
      else if ('total' in value && typeof value.total === 'number') summary = t('toolRecords') + ': ' + String(value.total)
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // Non-JSON output stays available in the technical details.
  }
  const state = props.phase !== 'result' ? t('toolRunning') : props.block.isError ? t('toolFailed')
    : t(toolName === 'security_delegate' ? 'toolDispatched' : 'toolDone')
  return <div className={css.row} data-tool={toolName}>
    <strong>{labels[toolName] ? t(labels[toolName]) : toolName.replace(/^security_/u, '')}</strong>
    <span>{state}</span>{source && <span>{source}</span>}{incomplete && <span>{t('activityIncomplete')}</span>}
    {summary && <span>{summary}</span>}
    {output && <details><summary>{t('toolDetails')}</summary><pre>{output}</pre></details>}
  </div>
}
