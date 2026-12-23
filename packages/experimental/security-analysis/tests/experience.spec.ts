/** Data-driven selection, disclosure limits and invalid package resources. @module */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { ExperienceLibrary } from '../src/experience.ts'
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
    { lineContains: [' '] }, { lineIdentifiers: ['not an identifier'] }, { miningActions: [' '] }, { run: 'anything' }]) {
    writeFileSync(file, JSON.stringify({ ...detail, when }))
    expect(() => new ExperienceLibrary(1024, directory)).toThrow('book-edition.json')
  }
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
  expect(request.take(false, generic)).toContain('partial-result')
  expect(request.take(false, generic)).toBeUndefined()
  request.observe({ operation: 'decompile' }, generic)
  expect(request.take(false, generic)).toContain('static-evidence')
  request.observe({ text: 'TargetFrameworkAttribute' }, generic)
  request.observe({ operation: 'callgraph' }, generic)
  expect(request.take(false, generic)).toContain('managed-runtime')
  expect(request.take(false, generic)).toBeUndefined()
  const another = catalog.forRequest()
  another.observe({ text: '12: [assembly: Sample]' }, generic)
  expect(another.take(true, generic)).toBe(catalog.read('managed-runtime', generic)?.summary)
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
