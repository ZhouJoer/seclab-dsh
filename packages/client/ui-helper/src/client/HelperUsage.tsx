/** Session-scoped Helper switch and durable consultation cards. */
import { useCallback, useState } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HelperState, HelperMode, ReviewMethod } from '@deepseek-ai/dsh-helper/types'
import type { HelperKey } from './locales.ts'
import type { ToolCallPhaseProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import css from './Helper.module.css'

/** Actions scoped to the currently displayed session. */
export interface UsageActions {
  toggle: (enabled: boolean, mode?: HelperMode) => Promise<void>
  setReviewMethod: (method: ReviewMethod) => Promise<void>
  openChild: (id: SessionId) => void
  configure: () => void
}

const reviewOptions = {
  local: { labelKey: 'reviewLocal', hintKey: 'reviewLocalHint' },
  model: { labelKey: 'reviewModel', hintKey: 'reviewModelHint' },
  combined: { labelKey: 'reviewCombined', hintKey: 'reviewCombinedHint' },
} as const satisfies Record<ReviewMethod, { labelKey: HelperKey; hintKey: HelperKey }>

function ReviewControl({ t, method, setReviewMethod }: PropsLocale<'helper'> & Pick<UsageActions, 'setReviewMethod'>
  & { method: ReviewMethod }) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle')
  const close = useCallback(() => { setOpen(false) }, [])
  const select = useCallback((id: string) => {
    close()
    if (id === method || (id !== 'local' && id !== 'model' && id !== 'combined')) return
    setStatus('saving')
    void setReviewMethod(id).then(() => { setStatus('idle') }, () => { setStatus('failed') })
  }, [close, method, setReviewMethod])
  const items: MenuEntry[] = [
    { type: 'label', id: 'evidence', text: t('reviewEvidence') },
    ...Object.entries(reviewOptions).map(([id, option]) => ({ id, label: <>{t(option.labelKey)}
      <span className={css.reviewHint}>{t(option.hintKey)}</span></> })),
  ]
  return <>
    <Menu open={open} onClose={close} portal side="top" dense items={items} selectedId={method}
      anchor={<button type="button" className={css.trigger} aria-haspopup="menu" aria-expanded={open}
        disabled={status === 'saving'} onClick={() => { setOpen(!open) }}>
        {t('review')} · {t(reviewOptions[method].labelKey)}
      </button>}
      onSelect={select} />
    {status === 'failed' && <span className={css.error} role="alert">{t('reviewFailed')}</span>}
  </>
}

const metrics = [['inputTokens', 'input'], ['outputTokens', 'output'], ['cacheReadTokens', 'cache'], ['cacheWriteTokens', 'cacheWrite'], ['reasoningTokens', 'reasoning']] as const

function metricRows(calls: Readonly<HelperState['calls']>, t: (key: HelperKey) => string): string[] {
  return metrics.map(([key, label]) => {
    const reported = calls.flatMap(call => call.usage?.[key] === undefined ? [] : [call.usage[key]])
    return `${t(label)}: ${reported.length === 0 ? t('unreported') : reported.reduce((a, b) => a + b, 0).toLocaleString() + (reported.length < calls.length ? ` · ${t('unreported')}: ${calls.length - reported.length}` : '')}`
  })
}

/**
 * Show the persisted session policy and consultation totals.
 * @param props Durable projection and session command.
 * @returns Advisor menu and an independent review selector when the Session advertises one.
 */
export function HelperControl(props: Pick<PropsRuntime<'conversation.input.left'>, 'useProjection'> & PropsLocale<'helper'>
  & Pick<UsageActions, 'toggle' | 'configure' | 'setReviewMethod'>) {
  const state = props.useProjection('helper')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { t, configure, toggle } = props
  const close = useCallback(() => { setOpen(false) }, [])
  const select = useCallback((id: string) => {
    close()
    if (id === 'configure') { configure(); return }
    if (id !== 'off' && id !== 'normal' && id !== 'proactive') return
    setBusy(true)
    setError('')
    void toggle(id !== 'off', id === 'proactive' ? 'proactive' : 'normal').catch((reason: unknown) => { setError(String(reason)) })
      .finally(() => { setBusy(false) })
  }, [close, configure, toggle])
  if (!state) return null
  const selected = state.enabled ? state.mode : 'off'
  const items: MenuEntry[] = [
    ...(['off', 'normal', 'proactive'] as const).map(mode => ({ id: mode, label: t(mode), disabled: busy || selected === mode })),
    { type: 'label', id: 'mode-hint', text: t('modeHint') },
    { id: 'configure', label: t('configure') },
    ...(['completed', 'error', 'aborted', 'interrupted', 'running'] as const).map(status => ({ type: 'label' as const, id: status, text: `${t(status)}: ${state.calls.filter(call => call.status === status).length}` })),
    { type: 'label', id: 'elapsed', text: `${t('elapsed')}: ${(state.calls.reduce((sum, call) => sum + (call.elapsedMs ?? 0), 0) / 1000).toFixed(1)} ${t('seconds')}` },
    ...metricRows(state.calls, t).map((text, index) => ({ type: 'label' as const, id: `metric-${index}`, text })),
  ]
  return <span className={css.controls}>
    <Menu open={open} onClose={close} portal side="top" compact items={items}
      anchor={<button className={css.trigger} type="button" aria-haspopup="menu" aria-expanded={open} disabled={busy}
        onClick={() => { setOpen(!open) }}>{t('title')}: {t(selected)} · {state.calls.length}</button>}
      onSelect={select} />
    {state.reviewMethod && <ReviewControl t={t} method={state.reviewMethod} setReviewMethod={props.setReviewMethod} />}
    {error && <span role="alert">{error}</span>}
  </span>
}

/**
 * Present a consultation beside its model-visible tool result.
 * @param props Raw tool data plus its durable execution projection.
 * @returns Consultation status, materials and advice.
 */
export function HelperToolCard(props: Pick<PropsRuntime<'tool.call.toolview'>, 'callId' | 'useProjection'>
  & PropsLocale<'helper'> & Pick<UsageActions, 'openChild'> & ToolCallPhaseProps) {
  const state = props.useProjection('helper')
  const call = state?.calls.find(item => item.callId === props.callId)
  const { t } = props
  const output = props.phase === 'result' ? props.block.content.map(item => item.type === 'text' ? item.text : '').join('\n') : ''
  const status = call?.status ?? (props.phase === 'result' ? props.block.isError ? 'error' : 'completed' : 'running')
  return <section className={css.record} data-tool="advisor">
    <div><strong>{t('title')}</strong> · {t(status)}</div>
    {call && <div className={css.metrics}><span>{t(call.backend)} · {call.model}</span>
      <span>{t('effort')}: {call.reasoningEffort ?? t('providerDefault')}</span>
      <span>{t('elapsed')}: {call.elapsedMs === undefined ? t('unreported') : `${(call.elapsedMs / 1000).toFixed(1)} ${t('seconds')}`}</span></div>}
    {props.phase !== 'preparing' && <details><summary>{t('materials')}</summary><pre>{props.phase === 'start' ? props.block.argsRaw : props.block.call?.argsRaw}</pre></details>}
    {output && <details open><summary>{t('answer')}</summary><pre>{output}</pre></details>}
    <div className={css.metrics}>{metricRows(call ? [call] : [], t).map(text => <span key={text}>{text}</span>)}</div>
    {call?.childSessionId && <button type="button" onClick={() => { if (call.childSessionId) props.openChild(call.childSessionId) }}>{t('child')}</button>}
  </section>
}
