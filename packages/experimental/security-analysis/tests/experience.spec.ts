/** Data-driven selection, disclosure limits and invalid package resources. @module */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { ExperienceLibrary } from '../src/experience.ts'
import { experienceIndex } from '../src/experience-discovery.ts'
import { analysisModuleIdSchema } from '../src/analysis-modules.ts'

const generic = [] as const
const mining = [analysisModuleIdSchema.parse('mining')] as const

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-guidance-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return pathToFileURL(root + sep)
}

it('adds a method with one data file and refuses unknown triggers or oversized records', () => {
  const directory = fixture()
  const file = new URL('book-edition.json', directory)
  const detail = { summary: 'Distinguish editions.', conditions: 'An imprint is present.',
    actions: ['Read the publication date.'], pitfalls: ['印刷年份不代表出版年份。'] }
  const item = JSON.stringify({ ...detail, when: { operations: ['imprint'] } })
  writeFileSync(file, item)
  const limit = Buffer.byteLength(item)
  const catalog = new ExperienceLibrary(limit, directory)
  const request = catalog.forRequest()
  request.observe({ operation: 'imprint' }, generic)
  expect(request.take(false, generic)).toBe('Distinguish editions. Optional details via security_help(experience="book-edition").')
  expect(catalog.read('book-edition', generic)).toEqual(detail)
  expect(catalog.read('../book-edition', generic)).toBeUndefined()
  expect(() => new ExperienceLibrary(limit - 1, directory)).toThrow('book-edition.json')
  const pluginModule = analysisModuleIdSchema.parse('fixture.archive')
  writeFileSync(file, JSON.stringify({ ...detail, when: { modules: [pluginModule], operations: ['imprint'] } }))
  const pluginRequest = new ExperienceLibrary(1024, directory).forRequest()
  pluginRequest.observe({ operation: 'imprint' }, [pluginModule])
  expect(pluginRequest.take(false, [pluginModule])).toContain('Distinguish editions')
  for (const when of [{}, { modules: ['mining'] }, { modules: ['mining', 'mining'], operations: ['imprint'] },
    { modules: ['Invalid module'], operations: ['imprint'] }, { signals: ['other'] }, { linePrefixes: [' '] },
    { lineContains: [' '] }, { textContainsAll: ['one'] }, { lineIdentifiers: ['not an identifier'] }, { miningActions: [' '] }, { run: 'anything' }]) {
    writeFileSync(file, JSON.stringify({ ...detail, when }))
    expect(() => new ExperienceLibrary(1024, directory)).toThrow('book-edition.json')
  }
})

it('requires corroborating fragments from the same output before offering a method', () => {
  const request = new ExperienceLibrary(1024).forRequest()
  request.observe({ text: 'using System;\n.NETCoreApp,Version=v9.0' }, generic)
  request.observe({ text: 'System.Private.CoreLib.dll' }, generic)
  expect(request.take(false, generic)).toBeUndefined()
  request.observe({ text: 'system.private.corelib.dll\nframework: .NETCoreApp,Version=v8.0' }, generic)
  expect(request.take(false, generic)).toContain('managed-runtime')
  request.observe({ text: 'TargetFrameworkAttribute' }, generic)
  expect(request.take(false, generic)).toBeUndefined()
})

it('routes mining experience only for mining tasks and groups equivalent guard triggers', () => {
  const catalog = new ExperienceLibrary(1024)
  const unrelated = catalog.forRequest()
  unrelated.observe({ miningAction: 'register-queue' }, generic)
  unrelated.observe({ text: 'value = clip(value, 0, len);' }, generic)
  expect(unrelated.take(false, generic)).toBeUndefined()
  expect(catalog.read('guard-coverage', generic)).toBeUndefined()

  const triage = catalog.forRequest()
  triage.observe({ miningAction: 'register-queue' }, mining)
  triage.observe({ text: 'an ordinary line with no guard vocabulary' }, mining)
  expect(triage.take(false, mining)).toContain('exclusion-evidence')
  triage.observe({ text: '12:  if (offset > UINT32_MAX - width) return;' }, mining)
  expect(triage.take(false, mining)).toContain('guard-coverage')
  expect(triage.take(false, mining)).toBeUndefined()

  const falsePositive = catalog.forRequest()
  falsePositive.observe({ text: 'const values = new Uint8ClampedArray(bytes);\nclipboard.writeText(title);\nprintf("film clip");\n// clip value\nfilm clip' }, mining)
  expect(falsePositive.take(false, mining)).toBeUndefined()

  const neighbor = catalog.forRequest()
  neighbor.observe({ text: '12:  value = clip(value, 0, len);' }, mining)
  expect(neighbor.take(false, mining)).toContain('guard-coverage')
  neighbor.observe({ text: '13:  if (i > max_value) return;' }, mining)
  expect(neighbor.take(false, mining)).toBeUndefined()
  const laterBatch = catalog.forRequest()
  laterBatch.observe({ miningAction: 'record-queue' }, mining)
  expect(laterBatch.take(false, mining)).toBeUndefined()
  const detail = catalog.read('guard-coverage', mining)
  expect(detail?.actions.join(' ')).toContain('minimum, maximum and zero')
})

it('prefers scope limitations, repeats no tip in a request and offers no extra action during closing', () => {
  const catalog = new ExperienceLibrary(1024)
  const request = catalog.forRequest()
  request.observe({ text: 'A note mentioning .assembly extern in passing' }, generic)
  expect(request.take(false, generic)).toBeUndefined()
  request.observe({ text: '4:  .assembly extern Library' }, generic)
  request.observe({ signal: 'incomplete' }, generic)
  const first = request.take(false, generic)
  expect(first).toContain('partial-result')
  expect(first).toContain('managed-runtime')
  expect(request.take(false, generic)).toBeUndefined()
  request.observe({ operation: 'decompile' }, generic)
  expect(request.take(false, generic)).toContain('static-evidence')
  request.observe({ text: 'TargetFrameworkAttribute' }, generic)
  request.observe({ operation: 'callgraph' }, generic)
  expect(request.take(false, generic)).toBeUndefined()
  const another = catalog.forRequest()
  another.observe({ text: '12: [assembly: Sample]' }, generic)
  expect(another.take(true, generic)).toBe(catalog.read('managed-runtime', generic)?.summary)
})

it('delivers a coverage limit and a method from one batch, then drains overflow without another match', () => {
  const request = new ExperienceLibrary(4096).forRequest()
  const delivery = { slots: 2, result: () => undefined, delivered: [] }
  request.observe({ signal: 'incomplete' }, generic)
  request.observe({ signal: 'sampled' }, generic)
  request.observe({ operation: 'symbols' }, generic)
  request.observe({ operation: 'exports' }, generic)
  request.observe({ text: 'TargetFrameworkAttribute' }, generic)
  const first = request.take(false, generic, delivery)
  expect(first?.match(/experience="[^"]+"/gu)).toEqual(['experience="partial-result"', 'experience="static-evidence"'])
  const next = request.take(false, generic, delivery)
  expect(next?.match(/experience="[^"]+"/gu)).toEqual(['experience="sample-coverage"', 'experience="managed-runtime"'])
  expect(request.take(false, generic, delivery)).toBeUndefined()
})

it('checks module scope again at delivery and suppresses restored notices', () => {
  const request = new ExperienceLibrary(4096).forRequest()
  request.observe({ miningAction: 'register-queue' }, mining)
  request.observe({ signal: 'incomplete' }, generic)
  expect(request.take(false, generic, { slots: 2, result: () => 1, delivered: ['partial-result'] })).toBeUndefined()
  expect(request.take(false, mining)).toBeUndefined()
})

it('discovers published methods by topic without exposing excluded or superseded notes', () => {
  const library = new ExperienceLibrary(4096)
  const entry = { category: 'experience' as const, title: 'Compare editions', summary: 'Read the date.',
    conditions: 'Publication dates differ', tags: ['图书版本'], actions: ['Check the imprint.'], pitfalls: [] }
  const base = { id: 'book', engagementId: 'owner', title: entry.title, content: entry.summary, conditions: entry.conditions,
    tags: entry.tags, evidenceIds: [], published: true, entry }
  const index = experienceIndex(library, generic, [base, { ...base, id: 'private', published: false },
    { ...base, id: 'excluded', excluded: true }, { ...base, id: 'old', supersededBy: 'book' }]
    .map(value => ({ kind: 'knowledge' as const, value })), [])
  const hits = index.search('核对图书版本')
  expect(hits).toHaveLength(1)
  expect(index.read(hits[0]!.key)).toEqual({ origin: 'published', referenceOnly: true, data: entry })
  expect(index.search('').map(item => item.key)).not.toContain('guard-coverage')
  expect(experienceIndex(library, generic, [], []).read(hits[0]!.key)).toBeUndefined()
})

it('separates complete topic labels from incidental words and identifier fragments', () => {
  const index = experienceIndex(new ExperienceLibrary(4096), generic, [], [])
  expect(index.search('Submit the result with its citation.').filter(item => item.exact || item.score >= 2)).toEqual([])
  expect(index.search('Check demo.network and resampling.').filter(item => item.exact)).toEqual([])
  expect(index.search('Check sampling.')[0]).toMatchObject({ key: 'sample-coverage', exact: true })
  expect(index.search('核对分页')[0]).toMatchObject({ key: 'partial-result', exact: true })
})

it('routes managed metadata and reconstruction diagnostics to separate reviewed methods', () => {
  const catalog = new ExperienceLibrary(4096)
  const managed = catalog.forRequest()
  managed.observe({ text: '12: TargetFrameworkAttribute' }, generic)
  expect(managed.take(false, generic)).toContain('managed-runtime')
  expect(catalog.read('managed-runtime', generic)?.actions).toContain(
    'Treat unmanaged pointers, fixed buffers and by-reference lengths as interface clues. Verify which side reads and writes them.',
  )

  const reconstructed = catalog.forRequest()
  reconstructed.observe({ text: 'candidate 3 printable ratio: 0.41' }, generic)
  expect(reconstructed.take(false, generic)).toContain('reconstructed-bytes')
  const disassembly = catalog.forRequest()
  disassembly.observe({ text: 'Decoder: CANNOT DISASSEMBLE candidate' }, generic)
  expect(disassembly.take(false, generic)).toContain('reconstructed-bytes')
  reconstructed.observe({ text: 'ordinary output' }, generic)
  expect(reconstructed.take(false, generic)).toBeUndefined()
})
