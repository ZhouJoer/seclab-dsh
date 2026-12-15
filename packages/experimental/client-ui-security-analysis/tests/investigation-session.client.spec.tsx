// @vitest-environment jsdom
/** Recorded security workbench results retain their saved investigation relationships. @module */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import { InvestigationGraph } from '../src/client/InvestigationGraph.tsx'
import { progressPreview } from '../src/client/ConversationProgress.tsx'
import { investigation } from '../src/client/investigation.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('projects the canonical recorded Session result with its saved relationships', () => {
  const directory = join(process.cwd(), 'snapshots/session/security-workbench')
  const filename = readdirSync(directory).filter(name => /^session(?:\.v\d+)?\.jsonl$/.test(name))
    .sort((left, right) => Number(left.match(/\.v(\d+)/)?.[1] ?? 0) - Number(right.match(/\.v(\d+)/)?.[1] ?? 0)).at(-1)
  if (!filename) throw new Error('Missing canonical security workbench Session')
  type RecordedEvent = { type: string; data: { message?: { toolCallId: string; content: { type: string; text: string }[] } } }
  const recorded = readFileSync(join(directory, filename), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line) as RecordedEvent).find(event => event.type === 'tool/result' && event.data.message?.toolCallId === 'generate-security-report')
  if (!recorded?.data.message) throw new Error('Missing recorded report result')
  const result = JSON.parse(recorded.data.message.content.map(block => block.text).join('')) as { restoredProject: WorkbenchView }
  result.restoredProject.records = result.restoredProject.records.map(record => recordSchema.parse(record))
  expect(progressPreview(result.restoredProject)).toBeUndefined()
  const inProgress = { ...result.restoredProject, records: result.restoredProject.records.filter(row => row.kind !== 'report') }
  expect(progressPreview(inProgress)).toMatchInlineSnapshot(`
    {
      "next": "先核对源码和文件内容，再选择所需工具。",
      "text": "已导入混合材料，尚无安全结论。",
    }
  `)
  const graph = investigation(result.restoredProject)
  const titles = new Map(graph.cards.map(card => [card.id, card.title]))
  expect(graph.edges.map(edge => [titles.get(edge.source), edge.relation, titles.get(edge.target)])).toEqual([
    ['材料侦察', 'graphNextDirection', '证据评估'],
    ['证据评估', 'graphNextDirection', '补充侦察'],
  ])
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const props = { renderFactorySlot: () => null, view: result.restoredProject, project: 'recorded', t: makeTranslate(en, common),
    projectArtifact: vi.fn(), openChild: vi.fn(), openPlans: vi.fn() }
  const activity = { calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }
  const panel = render(<InvestigationGraph {...props} activity={activity} />)
  expect(screen.getAllByRole('button').map(button => button.textContent)).toMatchInlineSnapshot(`
    [
      "Investigation",
      "List",
      "Expand observations",
      "Materials · Materialhandler.js3 members",
      "Conclusions · Task outcome · Task report published; open Reports to read it静态安全简报1 Reports",
      "Conclusions · Research direction #1材料侦察已导入混合材料，尚无安全结论。",
      "Conclusions · Research direction #2证据评估已导入混合材料，尚无安全结论。",
      "Conclusions · Research direction #3补充侦察已导入混合材料，尚无安全结论。",
    ]
  `)

  const latest = result.restoredProject.records.filter(record => record.kind === 'checkpoint').at(-1)!
  const call = { checkpointId: latest.value.id, tool: 'source', verified: true,
    total: 1, running: 1, completed: 0, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }
  panel.rerender(<InvestigationGraph {...props} activity={{ ...activity, usage: [call] }} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'running' } })
  expect(screen.getAllByRole('button', { name: /Research direction/u }).map(button => button.textContent)).toMatchInlineSnapshot(`
    [
      "Conclusions · Research direction #3 · Running补充侦察已导入混合材料，尚无安全结论。",
    ]
  `)
  expect(screen.getByText(en.running, { selector: 'span' })).toBeTruthy()
})
