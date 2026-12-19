/** Environment-specific installation directory, independent of project selection. @module */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AnalysisScript } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { ScriptLibrary } from './ScriptLibrary.tsx'
import { DevicePanel, type DeviceActions } from './DevicePanel.tsx'
import { MiningPanel } from './MiningPanel.tsx'
import type { ToolboxDirectory, ToolboxConfiguration, ToolboxConfigurationResult, ToolCatalogSnapshot } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ToolSettings, type ToolConfigurationActions } from './ToolSettings.tsx'
import { ToolPacks, type ToolPackActions } from './ToolPacks.tsx'
import type { ToolInstallationActions } from './ToolInstallationManager.tsx'
import { ToolboxCache } from './ToolboxCache.tsx'
import type { NS } from './locales.ts'
import css from './Workbench.module.css'

/** Inventory and configuration actions supplied by the authenticated Host. */
export interface ToolboxActions extends ToolConfigurationActions, ToolPackActions, DeviceActions {
  installationActions?: Pick<ToolInstallationActions, 'pickInstallationDirectory' | 'listInstallationDirectory'>
  scriptCatalog(this: void): Promise<AnalysisScript[]>
  toolboxDirectory(this: void, environmentId?: string): Promise<ToolboxDirectory>
  toolboxInventory(this: void, environmentId?: string, toolIds?: string[]): Promise<ToolboxDirectory>
  toolboxEnvironment?(this: void, environmentId: string, action: 'start' | 'stop'): Promise<ToolboxDirectory>
  ghidraCaches?: Parameters<typeof ToolboxCache>[0]['read']
}

/** Initial Toolbox context supplied by a focused workflow entry. */
export interface ToolboxInitialContext {
  /** Environment to display on first render. */
  initialEnvironmentId?: string
  /** Tool domain to display on first render. */
  initialDomain?: 'mining'
}

/** Render installations for the loaded environment. Switching environments and retrying reads never run probes.
 * @param props - inventory reader and localized labels.
 * @returns environment selector and categorized installations.
 */
export function Toolbox(props: ToolboxActions & ToolboxInitialContext
  & { notifyImprovement?: (text: string) => void } & PropsLocale<typeof NS>) {
  const [tab, setTab] = useState<'tools' | 'scripts' | 'devices'>('tools')
  const id = useId()
  return <section aria-label={props.t('toolbox')}>
    <SegmentedTabs value={tab} onChange={setTab} label={props.t('toolbox')} items={[
      { value: 'tools', label: props.t('scriptToolsTab'), id: id + '-tools', panelId: id + '-tools-panel' },
      { value: 'scripts', label: props.t('scriptLibraryTab'), id: id + '-scripts', panelId: id + '-scripts-panel' },
      { value: 'devices', label: props.t('deviceTab'), id: id + '-devices', panelId: id + '-devices-panel' },
    ]} />
    <div role="tabpanel" id={id + '-' + tab + '-panel'} aria-labelledby={id + '-' + tab}>
      {tab === 'tools' ? <>
        <ToolInstallations {...props} />
        <MiningPanel t={props.t} />
      </> : tab === 'devices' ? <DevicePanel {...props} /> : <ScriptLibrary scriptCatalog={props.scriptCatalog} t={props.t} />}
    </div>
  </section>
}

function ToolInstallations(props: ToolboxActions & ToolboxInitialContext
  & { notifyImprovement?: (text: string) => void } & PropsLocale<typeof NS>) {
  const { toolboxDirectory, toolboxInventory, toolboxConfiguration, toolboxEnvironment, configureTool, toolboxFiles, t } = props
  const [environment, setEnvironment] = useState<string | undefined>(props.initialEnvironmentId)
  const [revision, setRevision] = useState(0)
  const [directory, setDirectory] = useState<ToolboxDirectory>()
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState('')
  const [error, setError] = useState<{ messageKey: 'toolDirectoryFailed' | 'toolRuntimeFailed' | 'toolInspectionFailed'; detail: string }>()
  const [configuration, setConfiguration] = useState<ToolboxConfiguration>()
  const [editing, setEditing] = useState<string>()
  const [catalog, setCatalog] = useState<ToolCatalogSnapshot>()
  const [tag, setTag] = useState(''), [pack, setPack] = useState(''), [query, setQuery] = useState('')
  const [domain, setDomain] = useState<string>(props.initialDomain ?? 'all')
  const [operation, setOperation] = useState('')
  const [state, setState] = useState('all')
  const generation = useRef(0)
  const refresh = useCallback(() => { setRevision(value => value + 1) }, [])
  const closeSettings = useCallback(() => { setEditing(undefined) }, [])
  const applyConfiguration = useCallback((result: ToolboxConfigurationResult) => {
    setConfiguration(result.configuration)
    refresh()
    const tool = result.tool
    if (!tool) {
      closeSettings()
      refresh()
      return
    }
    setDirectory(value => value && ({ ...value, inventory: { ...value.inventory, checkedAt: Date.now(),
      tools: [...value.inventory.tools.filter(item => item.id !== tool.id).map(item => item.dependency === tool.id
        ? { ...item, status: 'not-checked' as const, command: '', location: '', version: '', detail: '' } : item), tool] } }))
  }, [closeSettings, refresh])
  useEffect(() => {
    let current = true
    generation.current++
    setBusy(true); setError(undefined); setChecking(''); setConfiguration(undefined)
    void toolboxDirectory(environment).then(async (value) => {
      const [settings, definitions] = await Promise.all([toolboxConfiguration(value.inventory.environmentId), props.toolCatalog()])
      if (current) { setDirectory(value); setConfiguration(settings); setCatalog(definitions) }
    }).catch(
      (error: unknown) => { if (current) setError({ messageKey: 'toolDirectoryFailed', detail: String(error) }) })
      .finally(() => { if (current) setBusy(false) })
    return () => { current = false; generation.current++ }
  }, [environment, revision, toolboxDirectory, toolboxConfiguration, props.toolCatalog])
  const inventory = configuration && (environment === undefined || environment === directory?.inventory.environmentId)
    ? directory?.inventory : undefined
  const selected = directory?.environments.find(item => item.id === inventory?.environmentId)
  const management = { local: 'toolHost', 'managed-container': 'toolManagedContainer',
    'external-container': 'toolExternalContainer', device: 'toolDeviceEnvironment' } as const
  const platformName = (platform: string) => platform === 'win32' ? t('toolWindows')
    : platform === 'linux' ? t('toolLinux') : platform === 'darwin' ? t('toolMacOS') : platform
  const definitions = new Map(catalog?.tools.map(item => [item.id, item]))
  const capabilities = new Map<string, string[]>()
  for (const adapter of configuration?.adapters ?? []) {
    if (!['radare2', 'r2ghidra', 'ghidra-headless'].includes(adapter.id)) continue
    for (const name of adapter.operations) {
      const ids = capabilities.get(name) ?? []
      ids.push(adapter.id)
      capabilities.set(name, ids)
    }
  }
  const matchingTools = capabilities.get(operation)
  const visible = inventory?.tools.flatMap((tool) => {
    const definition = definitions.get(tool.id)
    const platforms = definition?.platforms ?? []
    const unsupported = tool.reason === 'unsupported-platform' || (selected?.platform !== undefined
      && platforms.length > 0 && !platforms.some(platform => platform === selected.platform))
    const inDomain = domain === 'all' || (domain === 'general'
      ? ['runtime', 'utility', 'custom'].includes(tool.category)
      : tool.category === domain || definition?.tags.includes(domain)
        || catalog?.collections.find(item => item.id === domain)?.toolIds.includes(tool.id))
    const inState = state === 'all' || state === 'configured' && tool.configured
      || state === 'unchecked' && !unsupported && tool.status === 'not-checked'
      || state === 'attention' && (unsupported || tool.status === 'error' || tool.status === 'missing'
        || !!tool.reason && tool.reason !== 'unchecked')
    return (!matchingTools || matchingTools.includes(tool.id)) && inDomain && inState && (!tag || definition?.tags.includes(tag))
      && (!pack || catalog?.packs.find(item => item.id === pack)?.tools.some(item => item.id === tool.id))
      && (!query || [tool.id, definition?.label, definition?.description, ...definition?.tags ?? []]
        .join(' ').toLowerCase().includes(query.toLowerCase()))
      ? [{ tool, definition, unsupported, platforms }] : []
  }) ?? []
  const checkable = visible.filter(row => !row.unsupported).map(row => row.tool.id)
  const check = async (environmentId: string, ids: string[]) => {
    if (!ids.length) return
    const current = generation.current
    setBusy(true); setError(undefined); setChecking(ids.length === 1 ? ids[0] ?? '' : String(ids.length))
    try {
      const result = await toolboxInventory(environmentId, ids)
      if (generation.current !== current) return
      const settings = await toolboxConfiguration(environmentId)
      if (generation.current !== current) return
      const measured = new Map(result.inventory.tools.map(item => [item.id, item]))
      setConfiguration(settings)
      setDirectory(value => value && ({ ...result, inventory: { ...result.inventory,
        tools: value.inventory.tools.map(tool => measured.get(tool.id) ?? tool) } }))
    } catch (error) { if (generation.current === current) setError({ messageKey: 'toolInspectionFailed', detail: String(error) }) }
    finally { if (generation.current === current) { setBusy(false); setChecking('') } }
  }
  const changeRuntime = async (environmentId: string, action: 'start' | 'stop') => {
    if (!toolboxEnvironment) return
    const current = generation.current
    setBusy(true); setError(undefined)
    let changed = false
    try {
      const result = await toolboxEnvironment(environmentId, action)
      if (generation.current !== current) return
      changed = true
      const settings = await toolboxConfiguration(environmentId)
      if (generation.current === current) { setDirectory(result); setConfiguration(settings) }
    } catch (error) {
      if (generation.current === current) {
        setConfiguration(undefined)
        setError({ messageKey: changed ? 'toolDirectoryFailed' : 'toolRuntimeFailed', detail: String(error) })
      }
    } finally { if (generation.current === current) setBusy(false) }
  }
  const states = { available: 'toolAvailable', missing: 'toolMissing', error: 'toolProbeError', 'not-checked': 'toolUnchecked' } as const
  const categories = { runtime: 'toolRuntime', reverse: 'toolReverse', device: 'toolDevice', web: 'toolWeb', utility: 'toolUtility', custom: 'toolCustom' } as const
  const invocations = { shell: 'toolViaShell', plugin: 'toolViaPlugin', python: 'toolViaPython', provider: 'toolViaProvider' } as const
  const adapterStates = { unconfigured: 'toolAdapterUnconfigured', unchecked: 'toolAdapterUnchecked',
    unavailable: 'toolAdapterUnavailable', ready: 'toolAdapterReady' } as const
  return <section aria-label={t('toolbox')}>
    <p>{t('toolboxHelp')}</p>
    <div className={css.card}>
      <label className={css.field}>{t('toolEnvironment')}
        <select disabled={busy || editing !== undefined} value={environment ?? directory?.inventory.environmentId ?? ''}
          onChange={(event) => { setEnvironment(event.target.value); setConfiguration(undefined); setOperation('') }}>
          {!directory && <option value="">{t('toolUnchecked')}</option>}
          {directory?.environments.map(item => <option key={item.id} value={item.id}>
            {item.label} · {item.management ? t(management[item.management]) : item.kind}{item.platform && ' · ' + platformName(item.platform)}
          </option>)}
        </select>
      </label>
      {inventory && <>
        <dl className={css.planFacts}>
          <dt>{t('toolEnvironmentId')}</dt><dd><code>{inventory.environmentId}</code></dd>
          {inventory.containerId && <><dt>{t('toolContainerName')}</dt><dd><code>{inventory.containerId}</code></dd></>}
          <dt>{t('toolWorkdir')}</dt><dd><code>{inventory.workdir}</code></dd>
        </dl>
        <p>{t(inventory.runtime === 'unchecked' ? 'toolUnchecked' : inventory.runtime === 'ready' ? 'toolRuntimeReady'
          : inventory.runtime === 'stopped' ? 'toolRuntimeStopped' : 'toolRuntimeUnavailable')}
        {inventory.checkedAt > 0 && <> · {t('toolCheckedAt')} {new Date(inventory.checkedAt).toLocaleString()}</>}</p>
        {inventory.detail && <p>{inventory.detail}</p>}
        {inventory.kind === 'docker' && <p className={css.summaryHint}>{t('toolContainerPathsHint')}</p>}
        {selected?.management === 'external-container' && <p className={css.summaryHint}>{t('toolExternalLimits')}</p>}
      </>}
      {busy && <p role="status">{checking ? <>{t('toolInspecting')} <code>{checking}</code></> : t('toolDirectoryBusy')}</p>}
      {error && <div role="alert"><p>{t(error.messageKey)}</p>
        <details><summary>{t('installationErrorDetails')}</summary><pre>{error.detail}</pre></details></div>}
      <button disabled={busy || editing !== undefined} onClick={refresh}>
        {t(error?.messageKey === 'toolDirectoryFailed' ? 'toolDirectoryRetry' : 'refresh')}
      </button>
      {toolboxEnvironment && inventory && selected?.actions?.filter(action => action === 'start' || action === 'stop')
        .map(action => <button key={action} disabled={busy || editing !== undefined}
          onClick={() => void changeRuntime(inventory.environmentId, action)}>
          {t(action === 'start' ? 'toolStartEnvironment' : 'toolStopEnvironment')}</button>)}
    </div>
    <div className={`${css.segments} ${css.toolDomains}`} role="group" aria-label={t('toolDomain')}>
      {([['all', 'toolAll'], ['mining', 'toolDomainMining'], ['reverse', 'toolDomainReverse'], ['web', 'toolWeb'],
        ['iot', 'toolDomainIot'], ['general', 'toolDomainGeneral']] as const)
        .map(([value, label]) => <button key={value} aria-pressed={domain === value}
          onClick={() => { setDomain(value); setOperation('') }}>{t(label)}</button>)}
    </div>
    {!!capabilities.size && (domain === 'all' || domain === 'reverse') && <details className={css.card}>
      <summary>{t('toolCapabilityIndex')}{matchingTools && ' · ' + operation}</summary>
      <p className={css.summaryHint}>{t('toolCapabilityHint')}</p>
      <label className={css.field}>{t('toolCapabilityFilter')}
        <select value={operation} onChange={(event) => { setOperation(event.target.value) }}>
          <option value="">{t('toolCapabilityAll')}</option>
          {[...capabilities].map(([name, ids]) => <option key={name} value={name}>{name} · {ids.length}</option>)}
        </select>
      </label>
      <dl className={css.planFacts}>{[...capabilities].filter(([name]) => !matchingTools || name === operation)
        .flatMap(([name, ids]) => [<dt key={'op-' + name}>{name}</dt>, <dd key={'tools-' + name}>{ids.join(' · ')}</dd>])}</dl>
    </details>}
    {catalog && <ToolPacks {...props} catalog={catalog} changed={refresh} />}
    <label className={css.field}>{t('toolPurposeSearch')}<input value={query} onChange={(event) => { setQuery(event.target.value) }} /></label>
    <label className={css.field}>{t('toolStateFilter')}<select value={state} onChange={(event) => { setState(event.target.value) }}>
      <option value="all">{t('toolAll')}</option><option value="configured">{t('toolConfigured')}</option>
      <option value="unchecked">{t('toolUnchecked')}</option><option value="attention">{t('toolNeedsAttention')}</option>
    </select></label>
    <label className={css.field}>{t('toolTagFilter')}<select value={tag} onChange={(event) => { setTag(event.target.value) }}><option value="">{t('toolAll')}</option>
      {[...new Set(catalog?.tools.flatMap(tool => tool.tags))].sort().map(tag => <option key={tag} value={tag}>{tag}</option>)}
    </select></label>
    <label className={css.field}>{t('toolPackFilter')}<select value={pack} onChange={(event) => { setPack(event.target.value) }}><option value="">{t('toolAll')}</option>
      {catalog?.packs.map(pack => <option key={pack.id} value={pack.id}>{pack.label}</option>)}
    </select></label>
    {inventory && <button disabled={busy || !checkable.length}
      onClick={() => void check(inventory.environmentId, checkable)}>{t('toolCheckFiltered')}</button>}
    {inventory && configuration?.editable && <button disabled={busy || editing !== undefined} onClick={() => { setEditing('') }}>{t('toolAddInstallation')}</button>}
    {editing !== undefined && configuration && inventory && <ToolSettings key={inventory.environmentId + ':' + editing}
      environmentId={inventory.environmentId} configuration={configuration} selectedId={editing}
      detected={inventory.tools.find(tool => tool.id === editing)}
      picker={props.installationActions}
      configureTool={configureTool} toolboxFiles={toolboxFiles} notify={props.notifyImprovement} t={t}
      onClose={closeSettings} onResult={applyConfiguration} />}
    {inventory && <>
      {!visible.length && <p>{t('toolNoMatches')}</p>}
      {Object.entries(categories).filter(([category]) => visible.some(({ tool }) => tool.category === category))
        .map(([category, label]) => <section key={category} aria-label={t(label)}>
          <h3>{t(label)}</h3>
          {visible.filter(({ tool }) => tool.category === category).map(({ tool, definition, unsupported, platforms }) => {
            const adapter = configuration?.adapters?.find(item => item.id === tool.id)
            return <article key={tool.id} className={css.card}>
              <strong>{definition?.label ?? tool.id} · {t(unsupported ? 'toolUnsupportedPlatform' : states[tool.status])}</strong>
              {!!platforms.length && <p>{t('toolSupportedPlatforms')} · {platforms.map(platformName).join(', ')}</p>}
              <p>{definition?.description}</p>
              <p>{adapter ? t(adapterStates[adapter.status]) : tool.provider ? t(invocations.provider) : t('toolNotAdapted')}</p>
              <button disabled={busy || unsupported} onClick={() => void check(inventory.environmentId, [tool.id])}>{t('toolCheckSelection')}</button>
              {configuration?.editable && (tool.invocation !== 'provider' || adapter) &&
                <button disabled={busy || editing !== undefined} onClick={() => {
                  setEditing(adapter && adapter.bindingId === adapter.id ? tool.id : tool.dependency ?? tool.id)
                }}>{t(tool.status === 'available' && !tool.configured ? 'toolAdoptInstallation' : 'toolConfigure')}</button>}
              <details><summary>{t('toolInstallationDetails')}</summary>
                {adapter && <section aria-label={t('toolAdapterConfiguration')}>
                  <p>{t('toolViaAdapter')}: <code>{adapter.toolName}</code> · {t(adapterStates[adapter.status])}</p>
                  <p>{t('toolAdapterOperations')}: {adapter.operations.join(', ')}</p>
                  <p>{t('toolDefaultEnvironment')}: {adapter.environmentId ?? t('toolInheritEnvironment')}</p>
                  {adapter.installationId && adapter.installationId !== adapter.id
                  && <p>{t('toolAdapterSharedInstallation')} {adapter.installationId}</p>}
                  {!!adapter.dependencies.length && <p>{t('toolDependency')} {adapter.dependencies.join(', ')}</p>}
                  {adapter.prerequisite && <p>{t(adapter.prerequisite === 'device' ? 'toolAdapterNeedsDevice' : 'toolAdapterNeedsProvider')}</p>}
                  {!adapter.installationId && <p>{t('toolProviderSetupHint')}</p>}
                  {adapter.status === 'ready' && <p>{t('toolAdapterReadinessHint')}</p>}
                </section>}
                {tool.provider && <p>{t('toolDedicatedInterface')} {tool.provider}</p>}
                {tool.command && <p><code>{tool.command}</code></p>}
                {tool.location && tool.location !== tool.command && <p><code>{tool.location}</code></p>}
                {tool.version && <pre>{tool.version.split(/\r?\n/u)[0]}</pre>}
                {tool.dependency && <p>{t('toolDependency')} {tool.dependency}</p>}
                {tool.detail === 'dependency-unavailable' && <p>{t('toolDependencyMissing')}</p>}
                {tool.detail === 'configuration-required' && <p>{t('toolConfigurationRequired')}</p>}
                {(tool.version.includes('\n') || (tool.detail && !['dependency-unavailable', 'configuration-required', 'unsupported-platform'].includes(tool.detail))) &&
            <details><summary>{t('toolDiagnostics')}</summary><pre>{tool.version}{'\n'}{tool.detail}</pre></details>}
                {tool.checks?.map(check => <p key={check.kind}>{t(({ installation: 'toolCheckInstallation', compatibility: 'toolCheckCompatibility',
                  connection: 'toolCheckConnection', target: 'toolCheckTarget' } as const)[check.kind])}: {t(({ passed: 'toolHealthPassed',
                  failed: 'toolHealthFailed', unknown: 'toolCheckUnknown', 'not-required': 'toolCheckNotRequired' } as const)[check.status])}
                {check.detail && <span> · {check.detail}</span>}</p>)}
                {tool.installUrl && <a href={tool.installUrl} target="_blank" rel="noreferrer">{t('toolInstallGuide')}</a>}
                {tool.id === 'ghidra-headless' && props.ghidraCaches && <ToolboxCache environmentId={inventory.environmentId} read={props.ghidraCaches} t={t} />}
              </details>
            </article>})}
        </section>)}
    </>}
  </section>
}
