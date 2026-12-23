// Keyless assembled-browser coverage for the opt-in security Web profiles
// over the real Host Typert Remote flow.
import type {} from '@deepseek-ai/dsh-experimental-security-analysis'
import { analysisTaskIdSchema } from '../../../packages/experimental/security-analysis/src/task-definitions.ts'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterEach, beforeEach, describe, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import {
  launchWebScaffold, watchConsole, captureStableAria, compareOrRefreshGolden, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const HOST_PATCH = fileURLToPath(new URL('../../../packages/experimental/security-profile/cordis.patch.yml', import.meta.url))
const WEB_PATCH = fileURLToPath(new URL('../../../packages/experimental/security-web-profile/cordis.patch.yml', import.meta.url))
const INSTALL_ANCHORS = [
  fileURLToPath(new URL('../../../packages/experimental/security-profile/package.json', import.meta.url)),
  fileURLToPath(new URL('../../../packages/experimental/security-web-profile/package.json', import.meta.url)),
]

describe('Security Web profile', () => {
  const entries = loadOverlayPatches('security Web profile', WEB_PATCH)
  it('uses an independent default port and preserves explicit CLI port selection', () => {
    const row = entries.find(entry => entry.id === 'webserver')
    expect(row).toBeDefined()
    expect(interpolate({ ctx: { webStartup: {} } }, row?.config))
      .toMatchObject({ host: '127.0.0.1', port: 3081, compression: 'gzip' })
    for (const port of [0, 4567])
      expect(interpolate({ ctx: { webStartup: { port } } }, row?.config)).toMatchObject({ port })
  })
  it('disables harness development context', () => {
    expect(entries).toContainEqual({ id: 'harness-dev-context', disabled: true })
  })
})

describe('web e2e: Security workbench', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeEach(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: [HOST_PATCH, WEB_PATCH, fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: INSTALL_ANCHORS,
      agentPresets: { default: 'security' }, profile: { hmr: false, packages: [{
        dir: fileURLToPath(new URL('../../../packages/experimental/research-workbench-bundle', import.meta.url)), enabled: true,
      }] } })
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-security-workbench'))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await expect.poll(async () => ({ frame: await page.locator('[class*="frame"]').first().isVisible(),
      errors: tripwire.pageErrors }), { timeout: 30_000 }).toEqual({ frame: true, errors: [] }).catch(async (error: unknown) => {
      await page.screenshot({ path: '.artifacts/security-startup-failure.png' })
      throw new Error(await page.locator('body').innerText(), { cause: error })
    })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    await page.getByRole('region', { name: 'Security analysis', exact: true }).waitFor()
  })
  afterEach(async () => {
    await browser?.close()
    await scaffold?.close()
  })
  it('selects task review independently of Advisor before the first message', async () => {
    const agent = scaffold.ctx.agents.list()[0]!
    const review = page.getByRole('button', { name: /^Review · / })
    expect(agent.ctx.tools.get('premise_check', agent)).toBeDefined()
    expect(scaffold.ctx.helper.state(agent)).toMatchObject({ reviewMethod: 'local', enabled: false, calls: [] })
    await page.getByRole('button', { name: 'Review · Local checks' }).waitFor()
    await review.click()
    await page.getByRole('menuitem', { name: /^Combined/ }).click()
    await page.getByRole('button', { name: 'Review · Combined' }).waitFor()
    expect(scaffold.ctx.helper.state(agent)).toMatchObject({ reviewMethod: 'combined', enabled: false, calls: [] })
    await page.getByRole('button', { name: /^Advisor: Off/ }).click()
    await page.getByRole('menuitem', { name: 'Normal', exact: true }).click()
    await page.getByRole('button', { name: /^Advisor: Normal/ }).waitFor()
    await review.click()
    await page.getByRole('menuitem', { name: /^Independent model/ }).click()
    await page.getByRole('button', { name: 'Review · Independent model' }).waitFor()
    expect(scaffold.ctx.helper.state(agent)).toMatchObject({ reviewMethod: 'model', enabled: true, mode: 'normal', calls: [] })
    await page.reload()
    await page.getByRole('button', { name: 'Review · Independent model' }).waitFor()
    await review.click()
    await page.getByRole('menuitem', { name: /^Local checks/ }).click()
    await page.getByRole('button', { name: 'Review · Local checks' }).waitFor()
    expect(scaffold.ctx.helper.state(agent)).toMatchObject({ reviewMethod: 'local', enabled: true, calls: [] })
    expect(tripwire.pageErrors).toEqual([])
  })

  it('restores archived tasks directly from the deleted list without leaving it', async () => {
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    const created = await controller.importMaterials(agent.id, {
      operationId: 'restore-material', expectedRevision: controller.view(agent.id).revision,
      task: { title: 'Restore fixture with a deliberately long name for narrow screens',
        objective: 'Review owned fixture', environmentIds: ['local'], maxAttempts: 3 },
      material: { kind: 'text', name: 'restore.txt', text: 'Owned restore fixture' },
    })
    const task = created.records.find(item => item.kind === 'engagement')!.value
    await controller.manageProject(task.id, { operationId: 'restore-archive', expectedRevision: created.revision,
      action: { kind: 'archive' } })
    const agentsBefore = scaffold.ctx.agents.list().length
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: 'Deleted tasks', exact: true }).click()
    const row = dashboard.locator('article').filter({ has: page.getByRole('button', { name: /Restore fixture/ }) })
    await row.getByRole('button', { name: 'Restore task', exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await row.screenshot({ path: '.dsh/task-restore-actions.png' })
    await row.getByRole('button', { name: 'Restore task', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'Deleted tasks 0', exact: true }).waitFor()
    expect(await dashboard.getByRole('button', { name: 'Deleted tasks', exact: true }).getAttribute('aria-current')).toBe('page')
    expect(controller.projects().find(item => item.id === task.id)).toMatchObject({ archived: false, stopped: true })
    expect(controller.binding(agent.id)).toBeUndefined()
    expect(scaffold.ctx.agents.list()).toHaveLength(agentsBefore)
    expect(scaffold.ctx.agents.list().every(item => item.status !== 'running')).toBe(true)
    await dashboard.getByRole('button', { name: 'Tasks', exact: true }).click()
    await row.getByRole('button', { name: 'Delete task', exact: true }).waitFor()
    expect(tripwire.pageErrors).toEqual([])
  })
  it('uses one save-or-cancel action for first-message settings without creating a task', async () => {
    const setup = page.getByRole('region', { name: 'Security analysis', exact: true })
    await setup.getByText('Configure', { exact: true }).click()
    const mode = setup.getByRole('combobox', { name: 'Execution mode', exact: true })
    await mode.selectOption('unsealed')
    const save = setup.getByRole('button', { name: 'Save task settings', exact: true })
    const cancel = setup.getByRole('button', { name: 'Cancel task settings', exact: true })
    expect(await cancel.count()).toBe(0)
    await save.click()
    await cancel.waitFor()
    expect(await save.count()).toBe(0)
    const controller = await scaffold.ctx.securityWorkbench.ready
    expect(controller.projects()).toHaveLength(0)
    await page.reload({ waitUntil: 'load' })
    await setup.getByText('Configure', { exact: true }).click()
    await cancel.waitFor()
    expect(await mode.inputValue()).toBe('unsealed')
    const limits = setup.locator('summary').filter({ hasText: 'Execution limits' })
    await limits.click()
    expect(await setup.getByRole('spinbutton').isVisible()).toBe(true)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    const summary = setup.locator(':scope > details > summary')
    await summary.scrollIntoViewIfNeeded()
    const summaryBounds = await summary.boundingBox()
    expect(summaryBounds).not.toBeNull()
    expect(summaryBounds!.y).toBeGreaterThanOrEqual(0)
    expect(await summary.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })).toBe(true)
    await cancel.scrollIntoViewIfNeeded()
    const bounds = await cancel.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: '.artifacts/startup-settings-dark-narrow.png' })
    await cancel.click()
    await setup.getByText('Workspace defaults', { exact: true }).waitFor()
    expect(await mode.inputValue()).toBe('sealed')
    expect(await save.count()).toBe(0)
    expect(await cancel.count()).toBe(0)
    await mode.selectOption('unsealed')
    await mode.press('Escape')
    await setup.getByText('Workspace defaults', { exact: true }).waitFor()
    expect(await setup.getByText('Security analysis · selected', { exact: true }).isVisible()).toBe(true)
    expect(await mode.isVisible()).toBe(false)
    expect(controller.projects()).toHaveLength(0)
    expect(tripwire.pageErrors).toEqual([])
  })

  it('creates an empty native security chat and follows workspace materials through its sidebar link', async () => {
    await mkdir(join(scaffold.workspaceCwd, 'workspace', 'src'), { recursive: true })
    await writeFile(join(scaffold.workspaceCwd, 'workspace', 'src', 'sample.txt'), 'Owned workspace material')
    await page.getByRole('button', { name: 'Choose conversation type', exact: true }).click()
    await page.getByRole('menuitem', { name: 'New analysis', exact: true }).click()
    const views = page.getByRole('navigation', { name: 'Task views', exact: true })
    await views.waitFor()
    const controller = await scaffold.ctx.securityWorkbench.ready
    const task = controller.projects().find(item => item.mainSessionId)
    expect(task?.objective).toBe('')
    expect(task?.workspaceMaterials?.root).toBe(join(scaffold.workspaceCwd, 'workspace'))
    expect(scaffold.ctx.agents.list().every(agent => agent.status !== 'running')).toBe(true)
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    await page.getByRole('heading', { name: 'Tasks 1', exact: true }).waitFor()
    expect(controller.projects()).toHaveLength(1)
    await page.getByRole('button', { name: `Security workspace · ${task!.title}`, exact: true }).click()
    await page.getByRole('button', { name: 'Open linked conversation', exact: true }).click()
    await page.reload({ waitUntil: 'load' })
    await views.waitFor()
    const composer = page.locator('[contenteditable="true"]').first()
    await composer.fill('Keep this investigation draft')
    const composerNode = await composer.elementHandle()
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('heading', { name: 'Workspace', exact: true }).waitFor()
    expect(controller.projectView(task!.id).records.filter(item => item.kind === 'asset')).toMatchObject([{ value: { kind: 'workspace', root: join(scaffold.workspaceCwd, 'workspace') } }])
    expect(await composer.isVisible()).toBe(true)
    expect(await composer.innerText()).toBe('Keep this investigation draft')
    expect(await composer.evaluate((node, original) => node === original, composerNode)).toBe(true)
    const chatBounds = await composer.boundingBox()
    const workbenchBounds = await dashboard.boundingBox()
    expect(chatBounds).not.toBeNull()
    expect(workbenchBounds).not.toBeNull()
    expect(chatBounds!.x + chatBounds!.width).toBeLessThanOrEqual(workbenchBounds!.x)
    const mode = dashboard.getByRole('region', { name: 'Execution mode', exact: true })
    const modeAction = mode.getByRole('button', { name: 'Unseal', exact: true })
    expect(await mode.count()).toBe(1)
    expect(await dashboard.locator('details').filter({ has: modeAction }).count()).toBe(0)
    await modeAction.click()
    await mode.getByRole('button', { name: 'Seal again', exact: true }).waitFor()
    expect(controller.projectView(task!.id).records.some(record => record.kind === 'engagement' && record.value.unsealed)).toBe(true)
    await mode.getByRole('button', { name: 'Seal again', exact: true }).click()
    await modeAction.waitFor()
    await dashboard.getByRole('heading', { name: 'Security analysis', exact: true }).hover()
    await modeAction.hover()
    await page.getByRole('tooltip').waitFor()
    await dashboard.getByRole('heading', { name: 'Security analysis', exact: true }).hover()
    await modeAction.blur()
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await page.keyboard.press('Tab')
    await modeAction.focus()
    await page.getByRole('tooltip').waitFor()
    await modeAction.blur()
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    await modeAction.scrollIntoViewIfNeeded()
    const modeBounds = await mode.boundingBox()
    expect(modeBounds).not.toBeNull()
    expect(modeBounds!.x).toBeGreaterThanOrEqual(0)
    expect(modeBounds!.x + modeBounds!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: '.artifacts/execution-mode-dark-narrow.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await compareOrRefreshGolden(fileURLToPath(new URL('./expected/security-workbench/chat-sidebar.expected.md', import.meta.url)),
      `${await views.ariaSnapshot()}\n\n${await captureStableAria(page, 'section[aria-label="Security analysis"]:has(h1)', scaffold.workspaceCwd, {
        replacements: [[join(scaffold.workspaceCwd, 'workspace'), '{{workspace}}'],
          [JSON.stringify(join(scaffold.workspaceCwd, 'workspace')).slice(1, -1), '{{workspace}}']],
      })}`,
      webSnapshotMode())
    await page.screenshot({ path: '.artifacts/security-workbench-chat.png' })
    await dashboard.getByRole('button', { name: 'Materials', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'Workspace', exact: true }).waitFor()
    expect(await dashboard.getByText('No materials yet.', { exact: false }).count()).toBe(0)
    await dashboard.getByRole('button', { name: 'Open workspace chat', exact: true }).click()
    const expand = page.locator('[data-sidebar-right-expand]')
    if (await expand.isVisible()) await expand.click()
    await page.locator('[data-dockkit-add-tab]').click()
    await page.locator('[data-sidebar-right-guide-entry="files"]').click()
    await page.locator('[data-files-entry="directory"]').getByRole('button', { name: 'src', exact: true }).click()
    await page.locator('[data-files-entry="file"]').getByRole('button', { name: 'sample.txt', exact: true }).click()
    const preview = page.locator('[data-textpreview-url]')
    await preview.getByText('Owned workspace material', { exact: true }).waitFor()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    await preview.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: '.artifacts/workspace-files-dark-narrow.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    const taskRow = page.getByRole('treeitem').filter({ has: page.getByRole('button', { name: 'Security workspace · New security analysis', exact: true }) })
    await taskRow.hover()
    await taskRow.getByRole('button', { name: 'Session actions for New security analysis', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').fill('Workspace review')
    await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'Workspace review', exact: true }).waitFor()
    expect(await dashboard.getByRole('button', { name: 'Open linked conversation', exact: true }).count()).toBe(0)
    await views.getByText('Workspace review', { exact: true }).waitFor()
    const badge = page.getByRole('button', { name: 'Security workspace · Workspace review', exact: true })
    await views.hover()
    const badgeBeforeHover = await badge.boundingBox()
    expect(badgeBeforeHover).not.toBeNull()
    await badge.hover()
    expect(await badge.boundingBox()).toEqual(badgeBeforeHover)
    await badge.click()
    await dashboard.getByRole('heading', { name: 'Workspace review', exact: true }).waitFor()
    expect(controller.projects()).toHaveLength(1)
    await page.screenshot({ path: '.artifacts/security-workspace-desktop.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await dashboard.getByRole('heading', { name: 'Workspace review', exact: true }).waitFor()
    await page.screenshot({ path: '.artifacts/security-workspace-mobile.png', fullPage: true })
    expect(tripwire.pageErrors).toEqual([])
  })
  it('edits optional task context in task settings without an assistant turn', async () => {
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    const created = await controller.importMaterials(agent.id, {
      operationId: 'context-card-task', expectedRevision: controller.view(agent.id).revision,
      task: { title: 'Context card fixture', objective: 'Review owned text', environmentIds: ['local'], maxAttempts: 3 },
      material: { kind: 'text', name: 'note.txt', text: 'Owned fixture' },
    })
    const task = created.records.find(item => item.kind === 'engagement')!.value
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: /Context card fixture/ }).click()
    await dashboard.locator('summary').getByText('Task settings', { exact: true }).click()
    const summary = dashboard.locator('summary').filter({ hasText: 'Authorization and task background' })
    const card = summary.locator('..')
    await summary.waitFor()
    expect(await card.getAttribute('open')).toBeNull()
    expect(await summary.innerText()).toContain('No declaration (optional)')
    await summary.click()
    const background = card.getByRole('textbox', { name: 'Task background (optional)', exact: true })
    await background.fill('Saved from the task header')
    await summary.click()
    expect(await card.getAttribute('open')).toBeNull()
    expect(controller.projectView(task.id).revision).toBe(created.revision)
    await summary.click()
    expect(await background.inputValue()).toBe('Saved from the task header')
    expect(await card.getByRole('checkbox', { name: 'Include an authorization declaration (optional)' }).isChecked()).toBe(false)
    await card.getByRole('button', { name: 'Save task context', exact: true }).click()
    await expect.poll(() => controller.projectView(task.id).records.find(item => item.kind === 'engagement')?.value.taskContext)
      .toEqual({ background: 'Saved from the task header' })
    await expect.poll(() => card.getAttribute('open')).toBeNull()
    expect(await summary.innerText()).toContain('Background provided')
    await dashboard.getByRole('navigation', { name: 'Task detail navigation' }).getByRole('button', { name: 'Overview', exact: true }).click()
    expect(await summary.isVisible()).toBe(true)
    await dashboard.screenshot({ path: '.dsh/task-context-header-light.png' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 480, height: 900 })
    await dashboard.screenshot({ path: '.dsh/task-context-header-dark-narrow.png' })
    await summary.click()
    expect(await background.inputValue()).toBe('Saved from the task header')
    await card.getByRole('button', { name: 'Save as workspace default', exact: true }).click()
    await card.getByRole('button', { name: 'Saved as workspace default', exact: true }).waitFor()
    expect((await scaffold.ctx.securityWorkbench.configuration(agent)).workspace?.taskContext)
      .toEqual({ background: 'Saved from the task header' })
    expect(await dashboard.getByRole('region', { name: 'Analysis assistant', exact: true }).count()).toBe(0)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await dashboard.getByRole('button', { name: 'New analysis', exact: true }).click()
    await page.getByRole('navigation', { name: 'Task views', exact: true }).waitFor()
    expect(controller.projects().find(item => item.mainSessionId)?.taskContext).toEqual({ background: 'Saved from the task header' })
    expect(tripwire.pageErrors).toEqual([])
  })
  it('browses analysis domains and keeps unavailable tool groups disabled in a blank task', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-analysis-toolbox'))
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: 'Analysis toolbox', exact: true }).click()
    await dashboard.getByText('tshark · Not checked', { exact: true }).waitFor()
    await dashboard.getByText('Compare static tools by capability', { exact: true }).click()
    await dashboard.getByLabel('Filter operations').selectOption('decompile')
    await dashboard.locator('dd').filter({ hasText: 'r2ghidra' }).filter({ hasText: 'ghidra-headless' }).waitFor()
    expect(await dashboard.getByText('radare2 · Not checked', { exact: true }).count()).toBe(0)
    await dashboard.getByRole('button', { name: 'IoT', exact: true }).click()
    await dashboard.getByText('tshark · Not checked', { exact: true }).waitFor()
    expect(await dashboard.getByText('nuclei · Not checked', { exact: true }).count()).toBe(0)
    await dashboard.screenshot({ path: '.dsh/analysis-toolbox-en-light.png' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 480, height: 900 })
    await dashboard.screenshot({ path: '.dsh/analysis-toolbox-en-dark-narrow.png' })
    await dashboard.getByRole('button', { name: 'Web tools', exact: true }).click()
    await dashboard.getByText('curl · Not checked', { exact: true }).waitFor()
    expect(await dashboard.getByText('radare2 · Not checked', { exact: true }).count()).toBe(0)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await dashboard.getByRole('button', { name: 'New analysis', exact: true }).click()
    const views = page.getByRole('navigation', { name: 'Task views', exact: true })
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    await dashboard.locator('summary').getByText('Task settings', { exact: true }).click()
    await dashboard.getByRole('button', { name: 'Environments and tools', exact: true }).click()
    const settings = dashboard.getByRole('complementary', { name: 'Task settings', exact: true })
    await settings.getByText('Active session tool preferences', { exact: true }).click()
    expect(await settings.getByRole('checkbox', { name: 'IoT / 物联网', exact: true }).isDisabled()).toBe(true)
    await settings.getByRole('button', { name: 'Restore automatic selection', exact: true }).click()
    await settings.getByText('Applied to the next model request.', { exact: true }).waitFor()
    expect(await settings.getByRole('alert').count()).toBe(0)
    const chinese = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', colorScheme: 'dark' })
    try {
      await chinese.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await chinese.getByRole('button', { name: '安全分析', exact: true }).click()
      const panel = chinese.getByRole('region', { name: '安全分析', exact: true })
      await panel.getByRole('button', { name: '分析工具箱', exact: true }).click()
      await panel.getByText('tshark · 未检查', { exact: true }).waitFor()
      await panel.getByRole('button', { name: 'IoT', exact: true }).click()
      await chinese.setViewportSize({ width: 480, height: 900 })
      await panel.screenshot({ path: '.dsh/analysis-toolbox-zh-dark-narrow.png' })
      await chinese.emulateMedia({ colorScheme: 'light' })
      await panel.screenshot({ path: '.dsh/analysis-toolbox-zh-light-narrow.png' })
    } finally { await chinese.close() }
    expect(tripwire.pageErrors).toEqual([])
  })
  it('registers an HTTP target, configures login, approves a plan and reads redacted responses through Remote', async () => {
    const requests: string[] = []
    const target = createServer((request, response) => {
      requests.push(request.url!); response.setHeader('Content-Type', 'text/plain')
      if (request.url === '/login') { response.setHeader('Set-Cookie', 'session=private-browser-cookie; Path=/; HttpOnly'); response.end('signed in') }
      else { response.statusCode = request.headers.cookie ? 200 : 401; response.end(request.headers.cookie ?? 'anonymous') }
    })
    onTestFinished(async () => { target.closeAllConnections()
      if (target.listening) await new Promise<void>((resolve, reject) =>
        target.close((error) =>{  if (error) reject(error)
        else resolve() })) })
    onTestFailed(() => saveFailureShot(page, 'web-e2e-http'))
    target.listen(0, '127.0.0.1'); await once(target, 'listening')
    const address = target.address(); if (!address || typeof address === 'string') throw new Error('Missing target listener')
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    await scaffold.ctx.securityWorkbench.importMaterials(agent, JSON.stringify({ operationId: 'browser-http-task', expectedRevision: controller.view(agent.id).revision,
      title: 'Owned HTTP application', objective: 'Check an authorized response', resources: { environmentIds: ['local'], maxAttempts: 3 } }))
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: /Owned HTTP application/ }).click()
    await dashboard.locator('summary').getByText('Task settings', { exact: true }).click()
    await dashboard.locator('summary').getByText('Analysis modules', { exact: true }).click()
    await dashboard.getByRole('group', { name: 'Analysis modules', exact: true }).getByRole('combobox').selectOption('manual')
    await dashboard.getByRole('checkbox', { name: 'Web analysis', exact: true }).check()
    await dashboard.getByRole('button', { name: 'Save module selection', exact: true }).click()
    await expect.poll(() => controller.moduleSelection(agent.id)?.modules).toEqual(['web'])
    await dashboard.getByText('More features', { exact: true }).click()
    await dashboard.getByRole('button', { name: 'HTTP validation', exact: true }).click()
    const http = dashboard.getByRole('region', { name: 'HTTP validation', exact: true })
    await http.getByRole('button', { name: 'Connect analysis conversation' }).click()
    const registration = http.locator('details').filter({ has: page.locator('summary').getByText('Web targets', { exact: true }) })
    await registration.getByLabel('Name', { exact: true }).fill('Authorized local site')
    await registration.getByLabel('Site origin', { exact: true }).fill(`http://127.0.0.1:${address.port}`)
    await registration.getByLabel('Allowed IPs or CIDRs (one per line)', { exact: true }).fill('127.0.0.1/32')
    await registration.getByRole('button', { name: 'Register target' }).click()
    await http.getByText('Test identities', { exact: true }).click()
    const authentication = http.locator('details').filter({ has: page.locator('summary').getByText('Test identities', { exact: true }) })
    await authentication.getByLabel('Name', { exact: true }).fill('Test reader')
    await authentication.getByLabel('Username', { exact: true }).fill('browser-user')
    await authentication.getByLabel('Password', { exact: true }).fill('browser-password')
    await authentication.getByRole('button', { name: 'Save identity', exact: true }).click()
    await expect.poll(async () => ({ options: await http.getByLabel('Identity', { exact: true }).last().innerText(),
      errors: await http.getByRole('alert').allTextContents() })).toMatchObject({ options: expect.stringContaining('Test reader') as string, errors: [] })
    await expect.poll(() => controller.view(agent.id).records.filter(item => item.kind === 'asset').length).toBe(1)
    await http.getByLabel('Identity', { exact: true }).last().selectOption({ label: 'Test reader' })
    await http.getByRole('button', { name: 'Add request', exact: true }).last().click()
    await http.getByRole('spinbutton', { name: 'Expected observation', exact: true }).last().fill('401')
    await http.getByLabel('What will be verified', { exact: true }).fill('Can the test identity read its authorized response?')
    await http.getByRole('textbox', { name: 'Expected observation', exact: true }).fill('HTTP 200 after successful login')
    await http.getByLabel('Impact', { exact: true }).fill('Create one test login session')
    await http.getByLabel('Cleanup', { exact: true }).fill('Clear temporary cookies')
    await http.getByRole('button', { name: 'Prepare validation plan' }).click()
    await expect.poll(async () => ({ errors: await http.getByRole('alert').allTextContents(),
      prepared: await http.getByText('Plan prepared. Review it before execution.', { exact: true }).isVisible() }))
      .toEqual({ errors: [], prepared: true })
    expect(requests).toEqual([])
    await http.getByRole('button', { name: 'Approve this version', exact: true }).click()
    await http.getByRole('button', { name: 'Execute plan', exact: true }).click()
    await http.getByText('This approval has been used. Prepare a new plan to repeat the check.', { exact: true }).waitFor()
    await expect.poll(() => requests).toEqual(['/login', '/', '/'])
    expect(await http.getByRole('button', { name: 'Execute plan', exact: true }).isDisabled()).toBe(true)
    await http.getByRole('button', { name: /^GET \/ · 200/ }).click()
    await http.getByText('session=[redacted]', { exact: true }).waitFor()
    expect(await http.innerText()).not.toContain('private-browser-cookie')
    await http.getByRole('checkbox', { name: 'Select for comparison' }).last().check()
    await http.getByRole('button', { name: 'Compare selected requests', exact: true }).click()
    await http.getByText(/The displayed content differs/).waitFor()
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await http.getByText(/The displayed content differs/).scrollIntoViewIfNeeded()
    await page.screenshot({ path: '.dsh/http-evidence-en-dark-narrow.png' })
    const chinese = await browser.newPage({ viewport: { width: 1000, height: 900 }, locale: 'zh-CN', colorScheme: 'light' })
    try {
      await chinese.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await chinese.getByRole('button', { name: '安全分析', exact: true }).click()
      const panel = chinese.getByRole('region', { name: '安全分析', exact: true })
      await panel.getByRole('button', { name: /Owned HTTP application/ }).click()
      await panel.getByText('更多功能', { exact: true }).click()
      await panel.getByRole('button', { name: 'HTTP 验证', exact: true }).click()
      await panel.getByRole('button', { name: /^GET \/ · 401/ }).click()
      await panel.getByText('anonymous', { exact: true }).waitFor()
      await panel.screenshot({ path: '.dsh/http-evidence-zh-light.png' })
    } finally { await chinese.close() }
    expect(tripwire.pageErrors).toEqual([])
  })
  it.skipIf(process.platform !== 'win32' || !process.env.DSH_SECURITY_TSHARK)('inspects Windows interfaces and analyzes imported captures through the browser Remote', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-wireless'))
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    controller.options.environments.find(item => item.id === 'local')!.tools.push({ id: 'tshark',
      command: process.env.DSH_SECURITY_TSHARK!, prefixArgs: [], versionArgs: ['--version'], source: 'Offline test installation' })
    const capture = Buffer.from('d4c3b2a1020004000000000000000000ffff000069000000', 'hex')
    const imported = await scaffold.ctx.securityWorkbench.importMaterials(agent, JSON.stringify({
      operationId: 'wireless-upload', expectedRevision: controller.view(agent.id).revision,
      title: 'Wireless recording', objective: 'Review an owned offline capture', resources: { environmentIds: ['local'], maxAttempts: 1 },
      material: { kind: 'files', directory: false, files: [{ name: 'radio.pcap', base64: capture.toString('base64') }] },
    }))
    const asset = imported.records.find(item => item.kind === 'asset')!
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: 'Analysis toolbox', exact: true }).click()
    await dashboard.getByRole('tab', { name: 'Devices', exact: true }).click()
    await dashboard.getByText('Physical capture validation · Not checked', { exact: true }).waitFor()
    expect(scaffold.ctx.securityWorkbench.deviceDirectory('local').inventory.checkedAt).toBe(0)
    await dashboard.getByRole('button', { name: 'Inspect devices', exact: true }).click()
    await expect.poll(() => scaffold.ctx.securityWorkbench.deviceDirectory('local').inventory.checkedAt, { timeout: 30000 }).toBeGreaterThan(0)
    await dashboard.getByText('Physical capture validation · Not checked', { exact: true }).waitFor()
    await dashboard.screenshot({ path: '.dsh/wireless-devices-en-light.png' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await dashboard.screenshot({ path: '.dsh/wireless-devices-en-dark.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await dashboard.getByRole('button', { name: 'Tasks', exact: true }).click()
    await dashboard.getByRole('button', { name: /Wireless recording/ }).click()
    await dashboard.getByRole('button', { name: 'Materials', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Analyze capture', exact: true }).click()
    await dashboard.getByRole('button', { name: /packet-capture/ }).waitFor()
    const observation = controller.view(agent.id).records.find(item => item.kind === 'evidence')!
    expect(observation.value).toMatchObject({ provider: 'packet-capture', incomplete: false })
    await dashboard.getByRole('button', { name: /packet-capture/ }).click()
    await dashboard.getByText(/"matchedFrames":0/).waitFor()
    if (!('artifact' in asset.value)) throw new Error('Expected imported file')
    expect(await controller.artifacts.read(asset.value.artifact)).toEqual(capture)
    await dashboard.screenshot({ path: '.dsh/wireless-evidence-en.png' })
    const chinese = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', colorScheme: 'dark' })
    try {
      await chinese.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await chinese.getByRole('button', { name: '安全分析', exact: true }).click()
      const panel = chinese.getByRole('region', { name: '安全分析', exact: true })
      await panel.getByRole('button', { name: '分析工具箱', exact: true }).click()
      await panel.getByRole('tab', { name: '设备', exact: true }).click()
      await panel.getByText('真机采集验证 · 未检查', { exact: true }).waitFor()
      await panel.screenshot({ path: '.dsh/wireless-devices-zh-dark.png' })
    } finally { await chinese.close() }
    expect(tripwire.pageErrors).toEqual([])
  })
  it('shows checklist acceptance and unlocks dependent work in the chat sidebar', async () => {
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    const created = await controller.importMaterials(agent.id, {
      operationId: 'inventory', expectedRevision: controller.view(agent.id).revision,
      task: { title: 'Review inventory', objective: 'Count and compare the records', environmentIds: ['local'], maxAttempts: 3 },
      material: { kind: 'text', name: 'counts.txt', text: 'first 1\nsecond 2' },
    })
    const assetId = created.records.find(item => item.kind === 'asset')!.value.id
    const first = { key: 'count', title: 'Read the input records', phase: 'recon', assetId, criterion: 'Observe both lines' }
    const view = await controller.command(agent.id, { operationId: 'items', expectedRevision: created.revision,
      action: { kind: 'requirements', items: [first, { ...first, key: 'compare', title: 'Compare both entries', dependsOn: ['count'] }] } })
    const checkId = view.records.find(item => item.kind === 'check')!.value.id
    await page.getByTitle('Tools & progress', { exact: true }).click()
    const panel = page.getByRole('region', { name: 'Tools & progress', exact: true })
    await panel.getByText('Required items accepted 0 / 2').waitFor()
    await panel.getByText('Waiting for prerequisites', { exact: true }).waitFor()
    expect(await panel.getByRole('list', { name: 'Required items accepted' }).getByRole('listitem').count()).toBe(2)
    await controller.command(agent.id, { operationId: 'partial', expectedRevision: view.revision,
      action: { kind: 'progress', requirement: 'count', status: 'working', summary: 'One line seen', next: 'Check the second line' } })
    await panel.getByText('One line seen', { exact: false }).first().waitFor()
    await panel.getByText('Check the second line', { exact: false }).first().waitFor()
    await panel.getByText('Waiting for prerequisites', { exact: true }).waitFor()
    await panel.getByText(/Evidence references 0/).waitFor()
    const activity = controller.activity!
    const request = await activity.start({ projectId: controller.binding(agent.id)!.engagementId, sessionId: agent.id,
      checkpointId: '', callId: 'inventory-tools', shell: 'pwsh', tools: ['reader', 'writer'], verified: false, parameters: 'Get-Command reader, writer' })
    await activity.finish(request.id, { status: 'failed', incomplete: true, outputIssue: 'truncated', detail: 'exit code: 1' })
    const shell = panel.getByRole('group', { name: 'PowerShell ×1' })
    await shell.getByText('Failed', { exact: false }).waitFor()
    await shell.getByText('Output truncated', { exact: false }).waitFor()
    expect(await shell.getByText('Full output unverified', { exact: false }).count()).toBe(0)
    expect(await panel.getByRole('group', { name: /^(reader|writer) ×/ }).count()).toBe(0)
    await panel.getByText('Inspect calls and evidence', { exact: true }).click()
    await panel.getByText('Tools mentioned (execution unconfirmed) · reader, writer', { exact: true }).waitFor()
    await page.screenshot({ path: '.artifacts/checklist-partial.png' })
    const evidence = await controller.observe(agent.id, { provider: 'source', operation: 'read', assetId,
      environmentId: 'local', impact: 'observe', parameters: { path: 'counts.txt' } }, 'read-counts', new AbortController().signal)
    if (evidence.kind !== 'evidence') throw new Error('Missing observed lines')
    await controller.command(agent.id, { operationId: 'verify-count', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'finish', checkId, evidenceIds: [evidence.value.id], rationale: 'Both lines present', coverage: 'Both lines' } })
    await panel.getByText('Required items accepted 1 / 2').waitFor()
    await panel.getByRole('list', { name: 'Required items accepted' }).getByText('Ready', { exact: true }).waitFor()
    expect(await panel.getByText('Waiting for prerequisites', { exact: true }).count()).toBe(0)
    await panel.getByText('Both lines present', { exact: false }).first().waitFor()
    expect(await panel.getByText('Check the second line', { exact: false }).count()).toBe(0)
    await panel.locator('summary').filter({ hasText: 'Calls · 1' }).click()
    await page.screenshot({ path: '.artifacts/checklist-progress.png' })
    await controller.command(agent.id, { operationId: 'compare-entries', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'progress', requirement: 'compare', status: 'passed', summary: 'The two lines differ',
        coverage: 'Both lines', evidenceIds: [evidence.value.id] } })
    await controller.command(agent.id, { operationId: 'save-inventory', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'complete-task', summary: 'Reviewed the uploaded inventory', limitations: 'This catalog only',
        results: [{ requirement: 'count', title: 'Entry count', result: 'Two entries', evidenceIds: [] },
          { requirement: 'compare', title: 'Entry comparison', result: 'Different entries', evidenceIds: [] }] } })
    await panel.getByText('Required items accepted 2 / 2').waitFor()
    await expect.poll(() => panel.getByText(/Evidence references 1/).count()).toBe(2)
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByRole('button', { name: /Review inventory/ }).click()
    await dashboard.getByText('More features', { exact: true }).click()
    await dashboard.getByRole('button', { name: 'Investigation', exact: true }).click()
    const graph = dashboard.getByRole('region', { name: 'Investigation', exact: true })
    const outcome = graph.getByRole('button', { name: 'Task outcome: Review inventory', exact: true })
    await outcome.click()
    const detail = graph.getByRole('complementary', { name: 'Investigation details' })
    const comparison = detail.getByRole('region', { name: 'Entry comparison', exact: true })
    await comparison.getByRole('button', { name: /Accepted.*Compare both entries/ }).waitFor()
    await expect.poll(async () => {
      const [button, panel] = await Promise.all([outcome.boundingBox(), detail.boundingBox()])
      return !!button && !!panel && button.x + button.width <= panel.x
    }).toBe(true)
    await graph.screenshot({ path: '.artifacts/checklist-investigation.png' })
    await graph.getByRole('button', { name: 'List', exact: true }).click()
    await page.setViewportSize({ width: 420, height: 1280 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await detail.evaluate((node) => { node.scrollIntoView({ block: 'center' }) })
    await detail.getByRole('button', { name: 'Close', exact: true }).click({ trial: true })
    await detail.screenshot({ path: '.artifacts/checklist-investigation-list.png' })
    await comparison.getByRole('button').filter({ hasText: evidence.value.title }).click()
    await detail.getByRole('heading', { name: evidence.value.title, exact: true }).waitFor()
    expect(tripwire.pageErrors).toEqual([])
  })

  it('browses evidence without rebinding and preserves the native chat draft through settings and reconnect', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-security-dashboard'))
    const agent = scaffold.ctx.agents.list()[0]!
    const controller = await scaffold.ctx.securityWorkbench.ready
    const created = await controller.importMaterials(agent.id, {
      operationId: 'dashboard-material', expectedRevision: controller.view(agent.id).revision,
      task: { title: 'Demo task with a deliberately long name to check wrapping on narrow screens',
        objective: 'Review owned fixture input handling', environmentIds: ['local'], maxAttempts: 3 },
      material: { kind: 'text', name: 'example.js', text: 'function name(input) { return input.name.trim() }' },
    })
    const task = created.records.find(item => item.kind === 'engagement')!.value
    const asset = created.records.find(item => item.kind === 'asset')!.value
    await page.getByTitle('Tools & progress', { exact: true }).click()
    const chatProgress = page.getByRole('region', { name: 'Tools & progress', exact: true })
    await chatProgress.getByText(task.title, { exact: true }).waitFor()
    await controller.command(agent.id, { operationId: 'main-page-checkpoint', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'checkpoint', phase: 'recon', title: 'Entry inventory', reason: '',
        summary: 'Read the owned fixture', next: 'Check input handling', evidenceIds: [], findingIds: [] } }, true)
    await chatProgress.getByRole('heading', { name: /Entry inventory/ }).waitFor()
    await controller.observe(agent.id, { provider: 'source', operation: 'read', assetId: asset.id,
      environmentId: 'local', impact: 'observe', parameters: { path: 'example.js' } }, 'main-page-source', new AbortController().signal)
    const sourceEvidence = controller.view(agent.id).records.find(item => item.kind === 'evidence' && item.value.provider === 'source')
    if (sourceEvidence?.kind !== 'evidence') throw new Error('Expected source evidence')
    await chatProgress.getByRole('group', { name: 'source ×1' }).waitFor()
    await chatProgress.getByText('Inspect calls and evidence', { exact: true }).click()
    await chatProgress.getByText(/Requested environment/).waitFor()
    await page.screenshot({ path: '.artifacts/security-progress.png' })
    await expect.poll(async () => page.getByTitle('Tools & progress', { exact: true }).textContent()).toContain('1')
    const chatInput = page.locator('[contenteditable="true"],textarea').first()
    await chatInput.fill('Keep this correction draft')
    expect(await chatInput.evaluate(node => node instanceof HTMLTextAreaElement ? node.value : node.textContent)).toBe('Keep this correction draft')
    const observed = await controller.captureAnalysis(agent.id, asset.id, ['fixture-call'],
      Buffer.from('Demo observation: input handling requires review'), new AbortController().signal)
    if (observed.kind !== 'evidence') throw new Error('Expected evidence')
    await controller.command(agent.id, { operationId: 'dashboard-finding', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'finding', finding: { assetId: asset.id, title: 'Input requires validation', explanation: 'Fixture observation only',
        status: 'suspected', evidenceIds: [observed.value.id, sourceEvidence.value.id], conditions: 'Owned example', review: '' } } }, true)
    const before = controller.projectView(task.id)
    const sessionsBefore = scaffold.ctx.agents.list().length
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    const dashboard = page.getByRole('region', { name: 'Security analysis', exact: true })
      .filter({ has: page.getByRole('heading', { name: 'Security analysis', exact: true }) })
    await dashboard.getByLabel('Search tasks or objectives').fill('deliberately')
    await dashboard.getByRole('button', { name: /Demo task/ }).click()
    await dashboard.getByRole('heading', { name: task.title, exact: true }).waitFor()
    expect(controller.projectView(task.id)).toEqual(before)
    expect(scaffold.ctx.agents.list()).toHaveLength(sessionsBefore)
    await dashboard.getByText('More features', { exact: true }).click()
    await dashboard.getByRole('button', { name: 'Investigation', exact: true }).click()
    const graph = dashboard.getByRole('region', { name: 'Investigation', exact: true })
    await graph.getByText('Live updates', { exact: true }).waitFor()
    await expect.poll(() => graph.locator('button[aria-label]').count()).toBeGreaterThan(0)
    expect(await graph.locator('button[aria-label]').evaluateAll(nodes => nodes.some(node => /[0-9a-f]{8}-[0-9a-f-]{27}/i.test(node.getAttribute('aria-label') ?? '')))).toBe(false)
    await graph.scrollIntoViewIfNeeded()
    await page.screenshot({ path: '.artifacts/security-investigation.png' })
    await graph.getByRole('button', { name: 'Finding: Input requires validation', exact: true }).click()
    const graphDetails = graph.getByRole('complementary', { name: 'Investigation details' })
    // The finding card owns its cited observations; its members list opens the original evidence.
    await graphDetails.getByRole('button', { name: new RegExp(observed.value.title) }).click()
    await graphDetails.getByText('Demo observation: input handling requires review', { exact: true }).waitFor()
    expect(await graphDetails.locator('details').getAttribute('open')).toBeNull()
    await graphDetails.getByRole('button', { name: 'Close', exact: true }).click()
    await graph.getByRole('button', { name: 'Expand observations', exact: true }).click()
    // Expanded cards surface their folded observations as chips on the canvas.
    await graph.getByRole('button', { name: 'source read', exact: true }).click()
    await graphDetails.getByRole('heading', { name: 'example.js', level: 4 }).waitFor()
    const sourcePreview = await graphDetails.locator('section pre').innerText()
    expect(sourcePreview).toBe('1: function name(input) { return input.name.trim() }')
    expect(await graphDetails.locator('details').filter({ hasText: 'Original output' }).getAttribute('open')).toBeNull()
    await graphDetails.getByRole('button', { name: 'Close', exact: true }).click()
    const viewport = graph.locator('.react-flow__viewport')
    await graph.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect.poll(() => viewport.getAttribute('style')).toContain('transform')
    const position = await viewport.getAttribute('style')
    await dashboard.getByRole('button', { name: 'Tools & progress', exact: true }).click()
    const activity = dashboard.getByRole('region', { name: 'Analysis progress', exact: true })
    await activity.getByText('Live updates', { exact: true }).waitFor()
    const checkpoint = async (operationId: string, phase: string, title: string, id?: string) => {
      return controller.command(agent.id, { operationId, expectedRevision: controller.view(agent.id).revision,
        action: { kind: 'checkpoint', phase, title, ...(id ? { id } : {}), reason: 'Inspect the owned fixture',
          summary: 'Input handling is unverified', next: 'Read the caller', evidenceIds: [observed.value.id], findingIds: [] } }, true)
    }
    const initial = await checkpoint('web-recon', 'recon', 'Entry inventory')
    const direction = initial.records.find(item => item.kind === 'checkpoint')!
    await checkpoint('web-recon-update', 'recon', 'Entry inventory', direction.value.id)
    await activity.getByRole('heading', { name: /Entry inventory/ }).waitFor()
    expect(await activity.getByRole('heading', { level: 4 }).count()).toBe(1)
    await checkpoint('web-assess', 'assessment', 'Access checks')
    await checkpoint('web-more-recon', 'recon', 'Supplemental reconnaissance')
    await controller.observe(agent.id, { provider: 'source', operation: 'read', assetId: asset.id,
      environmentId: 'local', impact: 'observe', parameters: { path: 'example.js' } }, 'web-live-observation', new AbortController().signal)
    const recent = activity.locator('article').filter({ has: page.getByRole('heading', { name: 'Supplemental reconnaissance', exact: true }) })
    await recent.getByRole('group', { name: 'source ×1' }).waitFor()
    expect(await activity.getByRole('heading', { level: 4 }).count()).toBe(3)
    await recent.getByText('Inspect calls and evidence', { exact: true }).click()
    await recent.getByText('Technical details', { exact: true }).click()
    await recent.getByText(/web-live-observation/).waitFor()
    await page.screenshot({ path: '.artifacts/security-calls.png' })
    const assignment = await controller.admitDelegation(agent.id, 'web-delegation', {
      assetId: asset.id, role: 'reviewer', task: analysisTaskIdSchema.parse('review'), question: 'Check the ownership evidence',
      criterion: 'Identify what the saved observation establishes', reason: 'Independent evidence assessment',
      inputEvidenceIds: [observed.value.id],
    })
    const childWork = activity.getByRole('article', { name: 'Check the ownership evidence' })
    await childWork.getByText('Awaiting start', { exact: true }).waitFor()
    await controller.bindDelegationChild(assignment.id, 'web-review-child')
    await childWork.getByText('Running', { exact: true }).waitFor()
    await controller.settleDelegation(assignment.id, { status: 'completed', report: {
      summary: 'The observation does not establish an authorization failure.', evidenceIds: [observed.value.id],
      uncertainty: 'The caller has not been inspected.', nextSteps: ['Inspect the calling implementation.'],
    } })
    await childWork.getByText('The observation does not establish an authorization failure.', { exact: true }).waitFor()
    await controller.command(agent.id, { operationId: 'web-delegation-decision', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'delegation-disposition', delegationId: assignment.id, decision: 'needs-more', reason: 'Need caller evidence before concluding.' } })
    await childWork.getByText('Need caller evidence before concluding.', { exact: true }).waitFor()
    expect(controller.projectView(task.id).records.filter(item => item.kind === 'finding').map(item => item.value.status)).toEqual(['suspected'])
    await dashboard.getByRole('button', { name: 'Investigation', exact: true }).click()
    expect(await viewport.getAttribute('style')).toBe(position)
    for (let index = 0; index < 50; index++) await checkpoint(`long-direction-${index}`, 'assessment', `Additional question ${index}`)
    expect(await viewport.getAttribute('style')).toBe(position)
    // Research directions stay in the banner and never re-lay the cards out.
    await graph.getByRole('paragraph').getByText('Additional question 49', { exact: true }).waitFor()
    await graph.getByRole('searchbox', { name: 'Search questions or results' }).fill('source read')
    // A folded observation surfaces through its owning card.
    await graph.getByRole('button', { name: 'source read', exact: true }).first().waitFor()
    await graph.getByRole('button', { name: 'Finding: Input requires validation', exact: true }).waitFor()
    await graph.screenshot({ path: '.artifacts/security-search.png' })
    await graph.getByRole('searchbox', { name: 'Search questions or results' }).fill('')
    await dashboard.getByRole('button', { name: 'Findings', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'Input requires validation' }).waitFor()
    await dashboard.locator('article details summary').click()
    await dashboard.getByRole('button', { name: 'source read', exact: true }).click()
    await dashboard.getByRole('heading', { name: 'example.js', level: 4 }).waitFor()
    expect(await dashboard.locator('pre').filter({ hasText: /^1: function name/ }).innerText()).toBe(sourcePreview)
    await dashboard.getByRole('button', { name: 'Evidence', exact: true }).click()
    await dashboard.getByLabel('Search evidence titles or summaries').fill(observed.value.title)
    await dashboard.getByRole('button', { name: new RegExp(observed.value.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click()
    await dashboard.getByText('Demo observation: input handling requires review', { exact: true }).waitFor()
    await dashboard.getByRole('button', { name: '← Back to evidence' }).click()
    expect(await dashboard.getByLabel('Search evidence titles or summaries').inputValue()).toBe(observed.value.title)
    await dashboard.getByLabel('Search evidence titles or summaries').fill('source read')
    await dashboard.getByRole('button', { name: /^source read/ }).first().click()
    await dashboard.getByRole('heading', { name: 'example.js', level: 4 }).waitFor()
    expect(await dashboard.locator('pre').filter({ hasText: /^1: function name/ }).innerText()).toBe(sourcePreview)
    expect(await dashboard.locator('details').filter({ hasText: 'Original output' }).getAttribute('open')).toBeNull()
    await dashboard.getByRole('button', { name: 'Reports', exact: true }).click()
    await dashboard.getByText('No reports yet.', { exact: false }).waitFor()
    await dashboard.getByRole('button', { name: 'Open linked conversation', exact: true }).click()
    const editor = page.locator('textarea,[contenteditable="true"]').first()
    expect(await editor.evaluate(node => node instanceof HTMLTextAreaElement ? node.value : node.textContent)).toBe('Keep this correction draft')
    await editor.fill('Keep this unsent draft')
    const views = page.getByRole('navigation', { name: 'Task views', exact: true })
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Plan approvals', exact: true }).first().click()
    const assistant = dashboard.getByRole('complementary', { name: 'Task settings', exact: true })
    const separator = assistant.getByRole('separator')
    const widthBefore = (await assistant.boundingBox())!.width
    const handle = (await separator.boundingBox())!
    expect(await separator.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.className
    })).toBe(await separator.getAttribute('class'))
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x - 100, handle.y + handle.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await assistant.boundingBox())!.width).toBeGreaterThan(widthBefore)
    await assistant.getByRole('button', { name: 'Expand to full page' }).click()
    expect(Math.abs((await assistant.boundingBox())!.width - (await dashboard.boundingBox())!.width)).toBeLessThan(2)
    await assistant.getByRole('button', { name: 'Restore split view' }).click()
    await controller.command(agent.id, { operationId: 'approval-check', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'check', check: { assetId: asset.id, title: 'Read selected source', phase: 'validation',
        criterion: 'Record source contents', dependencies: [], evidenceIds: [] } } }, true)
    const check = controller.view(agent.id).records.find(item => item.kind === 'check')!
    controller.options.environments.find(item => item.id === 'local')!.tools.push({ id: 'python',
      command: process.env.DSH_SECURITY_SCRIPT_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
      versionArgs: ['--version'], source: 'Browser test interpreter' })
    await controller.command(agent.id, { operationId: 'approval-plan', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'plan', checkId: check.value.id,
        operation: { provider: 'native', operation: 'python', assetId: asset.id, environmentId: 'local', parameters: {}, impact: 'observe' },
        script: 'print("Native validation complete")\n',
        hypothesis: 'Run owned native fixture', expectedObservation: 'Native validation complete', impact: 'Print output', cleanup: 'No files created', durationMs: 30000 } }, true)
    await dashboard.getByText('Plans await approval.', { exact: false }).waitFor()
    await assistant.getByRole('button', { name: 'Close', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Plan approvals', exact: true }).first().click()
    const approval = assistant.getByRole('region', { name: 'Advanced details', exact: true })
    await approval.getByText('Run owned native fixture', { exact: true }).waitFor()
    await approval.getByText('Native Python on the computer running the Host', { exact: true }).waitFor()
    await approval.getByText('Python executable and version', { exact: true }).waitFor()
    await approval.getByText('Working directory', { exact: true }).waitFor()
    await approval.getByRole('heading', { name: 'What will be verified' }).waitFor()
    expect(await approval.getByText('Prepare validation plan', { exact: true }).count()).toBe(0)
    const technical = approval.locator('details').filter({ has: page.getByText('Technical details (parameters and version)', { exact: true }) })
    expect(await technical.getAttribute('open')).toBeNull()
    await dashboard.screenshot({ path: '.dsh/security-plan-approvals.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await assistant.getByRole('button', { name: 'Expand to full page' }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await assistant.screenshot({ path: '.dsh/security-plan-approvals-narrow-dark.png' })
    await assistant.getByRole('button', { name: 'Restore split view' }).click()
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1400, height: 1000 })
    expect(await approval.getByRole('button', { name: 'Execute plan' }).isDisabled()).toBe(true)
    await approval.getByRole('button', { name: 'Approve this version' }).click()
    await expect.poll(() => controller.view(agent.id).records.find(item => item.kind === 'plan')?.value.status).toBe('approved')
    await approval.getByRole('button', { name: 'Execute plan' }).click()
    await expect.poll(() => controller.view(agent.id).records.find(item => item.kind === 'execution')?.value.status,
      { timeout: 30_000 }).toBe('completed')
    await approval.getByText('Execution result: Completed', { exact: true }).waitFor()
    await controller.command(agent.id, { operationId: 'blocked-plan', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'plan', checkId: check.value.id,
        operation: { provider: 'native', operation: 'python', assetId: asset.id, environmentId: 'local', parameters: {}, impact: 'observe' },
        script: 'raise RuntimeError("Owned fixture blocker")\n', hypothesis: 'Retain a failed local observation',
        expectedObservation: 'Failure is recorded', impact: 'Print error', cleanup: 'No files created', durationMs: 30000 } }, true)
    const blockedPlan = controller.view(agent.id).records.filter(item => item.kind === 'plan').at(-1)!
    await controller.command(agent.id, { operationId: 'approve-blocked-plan', expectedRevision: controller.view(agent.id).revision,
      action: { kind: 'approve', planId: blockedPlan.value.id } }, true)
    await expect(controller.execute(agent.id, blockedPlan.value.id, 'browser-blocked-execution', controller.view(agent.id).revision,
      'browser-blocked', new AbortController().signal)).rejects.toThrow()
    expect(controller.view(agent.id).records.find(item => item.kind === 'check')?.value.status).toBe('blocked')
    await assistant.getByRole('button', { name: 'Close', exact: true }).click()
    expect(await dashboard.getByRole('button', { name: 'Open linked conversation', exact: true }).count()).toBe(0)
    expect(await editor.evaluate(node => node instanceof HTMLTextAreaElement ? node.value : node.textContent)).toBe('Keep this unsent draft')
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    await page.context().setOffline(true)
    await page.context().setOffline(false)
    await dashboard.getByRole('button', { name: 'Refresh', exact: true }).click()
    await dashboard.getByRole('heading', { name: task.title, exact: true }).waitFor()
    if (!await dashboard.getByRole('button', { name: 'Tools & progress', exact: true }).isVisible())
      await dashboard.getByText('More features', { exact: true }).click()
    await dashboard.getByRole('button', { name: 'Tools & progress', exact: true }).click()
    await activity.getByText('Live updates', { exact: true }).waitFor()
    await activity.getByText('Needs attention', { exact: true }).waitFor()
    await dashboard.getByRole('button', { name: 'Overview', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Stop task', exact: true }).click()
    await dashboard.getByText('This task is stopped.', { exact: false }).waitFor()
    expect(await dashboard.getByRole('button', { name: 'Open linked conversation', exact: true }).count()).toBe(0)
    await editor.waitFor({ state: 'visible' })
    await editor.fill('Keep stopped; inspect the caller before resuming')
    expect(controller.projects().find(item => item.id === task.id)?.stopped).toBe(true)
    await views.getByRole('button', { name: 'Security workspace', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Overview', exact: true }).click()
    await dashboard.getByRole('checkbox', { name: 'Blocked checks only' }).check()
    await dashboard.getByRole('button', { name: 'Resolve blocker', exact: true }).click()
    await assistant.waitFor()
    const focusedCheck = assistant.locator('article').filter({ has: page.getByText('Read selected source', { exact: true }) })
    await focusedCheck.getByRole('button', { name: 'Reconcile and retry', exact: true }).waitFor()
    await expect.poll(() => focusedCheck.evaluate(element => ({
      focused: element === document.activeElement,
      activeTag: document.activeElement?.tagName,
      activeLabel: document.activeElement?.getAttribute('aria-label'),
    }))).toMatchObject({ focused: true })
    await focusedCheck.getByLabel('Review or recovery rationale').fill('The owned error output was reviewed; keep this task stopped.')
    await focusedCheck.getByRole('button', { name: 'Reconcile and retry', exact: true }).click()
    await expect.poll(() => controller.view(agent.id).records.find(item => item.kind === 'check')?.value.status).toBe('planned')
    expect(controller.projects().find(item => item.id === task.id)?.stopped).toBe(true)
    expect(controller.view(agent.id).records.filter(item => item.kind === 'execution')).toHaveLength(2)
    await dashboard.screenshot({ path: '.dsh/security-blocker-reconciled.png' })
    await assistant.getByRole('button', { name: 'Close', exact: true }).click()
    await dashboard.getByRole('button', { name: 'Resume task', exact: true }).click()
    await expect.poll(() => controller.projects().find(item => item.id === task.id)?.stopped).toBe(false)
    await assistant.waitFor({ state: 'hidden' })
    expect(controller.view(agent.id).records.filter(item => item.kind === 'execution')).toHaveLength(2)
    await page.getByRole('button', { name: 'Security analysis', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await dashboard.getByRole('button', { name: '← Back to tasks' }).click()
    await dashboard.getByRole('button', { name: /Demo task/ }).waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const taskRow = dashboard.locator('article').filter({ has: page.getByRole('button', { name: /Demo task/ }) })
    await taskRow.getByRole('button', { name: 'Delete task', exact: true }).click()
    await taskRow.getByRole('group', { name: 'Confirm deletion', exact: true }).waitFor()
    expect(controller.projects().some(item => item.id === task.id)).toBe(true)
    await taskRow.getByRole('button', { name: 'Cancel', exact: true }).click()
    await taskRow.getByRole('button', { name: 'Delete task', exact: true }).click()
    await taskRow.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await dashboard.getByText('Task deleted', { exact: false }).waitFor()
    expect(await dashboard.getByRole('button', { name: /Demo task/ }).count()).toBe(0)
    await dashboard.getByRole('button', { name: 'Undo deletion', exact: true }).click()
    await dashboard.getByRole('button', { name: /Demo task/ }).waitFor()
    expect(controller.projects().find(item => item.id === task.id)?.stopped).toBe(true)
    await taskRow.getByRole('button', { name: 'Delete task', exact: true }).click()
    await taskRow.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await dashboard.getByText('Task deleted', { exact: false }).waitFor()
    await dashboard.getByRole('button', { name: 'Deleted tasks', exact: true }).click()
    await taskRow.getByRole('button', { name: 'Delete permanently', exact: true }).click()
    const confirmPurge = taskRow.getByRole('button', { name: 'Confirm permanent deletion', exact: true })
    expect(await confirmPurge.isDisabled()).toBe(false)
    expect(await taskRow.getByRole('textbox').count()).toBe(0)
    expect(controller.projects(true).some(item => item.id === task.id)).toBe(true)
    await taskRow.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(controller.projects(true).some(item => item.id === task.id)).toBe(true)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await taskRow.getByRole('button', { name: 'Delete permanently', exact: true }).click()
    await taskRow.getByRole('group', { name: 'Confirm permanent deletion', exact: true })
      .screenshot({ path: '.dsh/task-delete-confirmation.png' })
    await confirmPurge.click()
    await dashboard.getByText('Task permanently deleted', { exact: false }).waitFor()
    expect(controller.projects(true).some(item => item.id === task.id)).toBe(false)
    expect(() => controller.projectView(task.id)).toThrow(/Unknown/)
    expect(await dashboard.getByRole('button', { name: 'Undo deletion', exact: true }).count()).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  })
})
