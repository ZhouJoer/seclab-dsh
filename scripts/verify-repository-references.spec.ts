import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, type TestContext } from 'vitest'
import { findRepositoryReferences, scanRepositoryReferences, uniquePrefixMatch } from './verify-repository-references.ts'

const organizationUrl = `https://${['github.com', ['deepseek', 'harness'].join('-')].join('/')}`

it('allows only full revision fields consumed by the security merge checker', () => {
  const commit = 'a'.repeat(40)
  const commits = new Set([commit, commit.slice(0, 10)])
  for (const key of ['upstreamCommit', 'reviewedForkCommit']) {
    const line = `  "${key}": "${commit}",`
    expect(findRepositoryReferences('scripts/security-compatibility.json', line, commits)).toEqual([])
    expect(findRepositoryReferences('other.json', line, commits)).toHaveLength(1)
    expect(findRepositoryReferences('scripts/security-compatibility.json', line.replace(commit, commit.slice(0, 10)), commits)).toHaveLength(1)
  }
  expect(findRepositoryReferences('scripts/security-compatibility.json', `  "description": "${commit}",`, commits)).toHaveLength(1)
})

function repository(test: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-repository-references-'))
  test.onTestFinished(() => {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  })
  function git(args: string[], input?: string): string {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: join(root, 'global.gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Repository reference test',
        GIT_AUTHOR_EMAIL: 'repository-reference@example.invalid',
        GIT_COMMITTER_NAME: 'Repository reference test',
        GIT_COMMITTER_EMAIL: 'repository-reference@example.invalid',
      },
      ...(input === undefined ? {} : { input }),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim()
  }
  function write(file: string, source: string): void {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, source)
  }
  git(['init', '--quiet'])
  write('tracked.md', 'release tags\n')
  git(['add', 'tracked.md'])
  const tree = git(['write-tree'])
  const commit = git(['commit-tree', tree, '-m', 'fixture'])
  git(['update-ref', 'HEAD', commit])
  return { root, git, write, commit, tree }
}

function collidingObjects(fixture: ReturnType<typeof repository>) {
  const tree = fixture.git(['mktree'], '')
  const commit = fixture.git(['hash-object', '-t', 'commit', '-w', '--stdin'], [
    `tree ${tree}`,
    'author test <test@example.invalid> 0 +0000',
    'committer test <test@example.invalid> 0 +0000',
    '',
    'commit 334',
    '',
  ].join('\n'))
  const blob = fixture.git(['hash-object', '-w', '--stdin'], 'blob 7127')
  expect(commit.slice(0, 7)).toBe(blob.slice(0, 7))
  expect(commit).not.toBe(blob)
  return { commit, blob, prefix: commit.slice(0, 7) }
}

function partialClone(test: TestContext) {
  const remote = repository(test)
  remote.git(['config', 'uploadpack.allowFilter', 'true'])
  const clone = join(remote.root, 'partial-clone')
  remote.git(['clone', '--filter=blob:none', '--no-local', remote.root, clone])
  const localObjects = () => remote.git(['-C', clone, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)', '--unordered']).split('\n').sort()
  return { ...remote, clone, localObjects }
}
/** Two commit object bodies whose object names share at least `length` leading hexadecimal digits. */
function collidingCommitBodies(tree: string, length: number): [string, string] {
  const algorithm = tree.length === 64 ? 'sha256' : 'sha1'
  const seen = new Map<string, string>()
  for (let index = 0; ; index += 1) {
    const body = `tree ${tree}\nauthor T <t@example.invalid> 0 +0000\ncommitter T <t@example.invalid> 0 +0000\n\ncollision ${String(index)}\n`
    const prefix = createHash(algorithm).update(`commit ${String(Buffer.byteLength(body))}\0${body}`).digest('hex').slice(0, length)
    if (!/[a-f]/.test(prefix)) continue
    const previous = seen.get(prefix)
    if (previous !== undefined) return [previous, body]
    seen.set(prefix, body)
  }
}

describe('unique object-name prefix search', () => {
  it.each([
    [['aaa1', 'bbb2', 'ccc3'], 'bbb', 'bbb2'],
    [['abc1', 'abc2'], 'abc', undefined],
    [['a1', 'b2'], 'b', 'b2'],
    [['abc', 'abd'], 'abc', 'abc'],
    [['abc'], 'abd', undefined],
    [['abc'], 'abcd', undefined],
    [[], 'abc', undefined],
  ] as const)('finds in %j the one name starting with %s', (objects, prefix, expected) => {
    expect(uniquePrefixMatch(objects, prefix)).toBe(expected)
  })
})

describe('maintained repository reference policy', () => {
  it('accepts an artifact byte count in a lockfile while checking its revision references', () => {
    const byteCount = '7'.repeat(7)
    const identifier = `${'7'.repeat(6)}a`
    const commits = new Set([byteCount, identifier])
    expect(findRepositoryReferences('uv.lock', `{ size = ${byteCount} }`, commits)).toEqual([])
    expect(findRepositoryReferences('uv.lock', `{ size = ${byteCount}, rev = "${identifier}" }`, commits))
      .toEqual([{ file: 'uv.lock', line: 1, kind: 'commit-hash' }])
    expect(findRepositoryReferences('guide.md', `size = ${identifier}`, commits))
      .toEqual([{ file: 'guide.md', line: 1, kind: 'commit-hash' }])
  })
  it('permits only the independent kit repository and its source URLs', () => {
    for (const suffix of ['', '.git', '/tree/main/packages/entry']) {
      expect(findRepositoryReferences('package.json', `${organizationUrl}/libreoffice-kit${suffix}`, new Set())).toEqual([])
    }
    for (const suffix of ['-other', '.example', 's']) {
      expect(findRepositoryReferences('package.json', `${organizationUrl}/libreoffice-kit${suffix}`, new Set())).toHaveLength(1)
    }
  })

  it('rejects complete and abbreviated commit identifiers in tracked, staged, and new files', (test) => {
    const fixture = repository(test)
    fixture.write('tracked.md', `release\n${fixture.commit}\n${fixture.commit.toUpperCase()}\n`)
    const firstLetterEnd = fixture.commit.search(/[a-f]/) + 1
    fixture.write('staged.md', fixture.commit.slice(0, Math.max(7, firstLetterEnd)))
    fixture.git(['add', 'staged.md'])
    fixture.write('new.md', `\0${fixture.commit.slice(0, Math.max(12, firstLetterEnd))}`)

    expect(scanRepositoryReferences(fixture.root)).toEqual(expect.arrayContaining([
      { file: 'tracked.md', line: 2, kind: 'commit-hash' },
      { file: 'tracked.md', line: 3, kind: 'commit-hash' },
      { file: 'staged.md', line: 1, kind: 'commit-hash' },
      { file: 'new.md', line: 1, kind: 'commit-hash' },
    ]))
    expect(scanRepositoryReferences(fixture.root)).toHaveLength(4)
  })

  it('checks available unreachable commits without requiring a branch or network', (test) => {
    const fixture = repository(test)
    const unreachable = fixture.git(['commit-tree', fixture.tree, '-m', 'unreachable fixture'])
    fixture.write('unreachable.md', unreachable)
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'unreachable.md', line: 1, kind: 'commit-hash' },
    ])
  })

  it('checks commits in alternate object stores', (test) => {
    const fixture = repository(test)
    const alternate = repository(test)
    const commit = alternate.git(['commit-tree', alternate.tree, '-m', 'alternate-only fixture'])
    fixture.write('.git/objects/info/alternates', `${join(alternate.root, '.git', 'objects').replaceAll('\\', '/')}\n`)
    fixture.write('alternate.md', `${commit}\n${commit.slice(0, 7)}`)

    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'alternate.md', line: 1, kind: 'commit-hash' },
      { file: 'alternate.md', line: 2, kind: 'commit-hash' },
    ])
  })

  it('checks only available history in shallow clones', (test) => {
    const remote = repository(test)
    const tip = remote.git(['commit-tree', remote.tree, '-p', remote.commit, '-m', 'shallow tip'])
    remote.git(['update-ref', 'HEAD', tip])
    const clone = join(remote.root, 'shallow-clone')
    remote.git(['clone', '--depth=1', '--no-local', remote.root, clone])
    remote.write('shallow-clone/history.md', `${remote.commit}\n${tip}`)

    expect(scanRepositoryReferences(clone)).toEqual([
      { file: 'history.md', line: 2, kind: 'commit-hash' },
    ])
  })

  it('does not fetch missing commits from a partial clone\'s promisor remote', (test) => {
    const remote = partialClone(test)
    const missing = remote.git(['commit-tree', remote.tree, '-p', remote.commit, '-m', 'remote-only fixture'])
    remote.git(['update-ref', 'HEAD', missing])
    remote.write('partial-clone/new.md', missing)
    const before = remote.localObjects()
    expect(before).not.toContain(missing)

    expect(scanRepositoryReferences(remote.clone)).toEqual([])
    expect(remote.localObjects()).toEqual(before)
  })

  it('blocks missing replacement-object transfers despite an explicitly allowed transport', (test) => {
    const remote = partialClone(test)
    remote.git(['-C', remote.clone, 'config', 'protocol.file.allow', 'always'])
    const missing = remote.git(['commit-tree', remote.tree, '-p', remote.commit, '-m', 'remote-only replacement'])
    remote.git(['update-ref', 'HEAD', missing])
    const original = remote.git(['-C', remote.clone, 'hash-object', '-w', '--stdin'], 'local replacement source')
    remote.write(`partial-clone/.git/refs/replace/${original}`, `${missing}\n`)
    remote.write('partial-clone/replacement.md', original)
    const before = remote.localObjects()
    expect(before).not.toContain(missing)

    expect(scanRepositoryReferences(remote.clone)).toEqual([])
    expect(remote.localObjects()).toEqual(before)
  })

  it('accepts blobs, trees, unknown hex, long digests, and identifiers embedded in alphanumeric words', (test) => {
    const fixture = repository(test)
    const blob = fixture.git(['hash-object', '-w', '--stdin'], 'blob fixture')
    fixture.write('accepted.md', [
      blob,
      fixture.tree,
      '0'.repeat(40),
      `${fixture.commit}${'0'.repeat(24)}`,
      fixture.commit.slice(0, 6),
      `prefix${fixture.commit}`,
      `${fixture.commit}suffix`,
      'dsh-v0.0.1-rc.1',
    ].join('\n'))
    expect(scanRepositoryReferences(fixture.root)).toEqual([])
  })

  it('accepts a prefix that two available commits share and rejects a longer unique prefix', (test) => {
    const fixture = repository(test)
    const [first, second] = collidingCommitBodies(fixture.tree, 7).map(body =>
      fixture.git(['hash-object', '-t', 'commit', '-w', '--stdin'], body))
    if (first === undefined || second === undefined) throw new Error('fixture must write two commits')
    let shared = 0
    while (first[shared] === second[shared]) shared += 1
    expect(shared).toBeGreaterThanOrEqual(7)
    fixture.write('ambiguous.md', first.slice(0, 7))
    fixture.write('unique.md', first.slice(0, shared + 1))
    expect(scanRepositoryReferences(fixture.root)).toEqual([{ file: 'unique.md', line: 1, kind: 'commit-hash' }])
  })

  it('accepts hexadecimal branch names that do not match the referenced commit identifier', (test) => {
    const fixture = repository(test)
    const branch = 'b'.repeat(12)
    fixture.git(['update-ref', `refs/heads/${branch}`, fixture.commit])
    fixture.write('branch.md', branch)
    expect(scanRepositoryReferences(fixture.root)).toEqual([])
  })

  it('preserves hexadecimal branch precedence over abbreviated objects and full-object precedence over branches', (test) => {
    const fixture = repository(test)
    const other = fixture.git(['commit-tree', fixture.tree, '-m', 'hexadecimal branch target'])
    fixture.git(['update-ref', `refs/heads/${fixture.commit.slice(0, 7)}`, other])
    fixture.git(['update-ref', `refs/heads/${fixture.commit}`, other])
    fixture.write('branch.md', `${fixture.commit.slice(0, 7)}\n${fixture.commit}`)

    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'branch.md', line: 2, kind: 'commit-hash' },
    ])
  })

  it('lets Git disambiguate prefixes across all object types and configured object preferences', (test) => {
    const fixture = repository(test)
    const { prefix } = collidingObjects(fixture)
    fixture.write('ambiguous.md', prefix)
    expect(scanRepositoryReferences(fixture.root)).toEqual([])

    fixture.git(['config', 'core.disambiguate', 'commit'])
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'ambiguous.md', line: 1, kind: 'commit-hash' },
    ])
  })

  it('resolves an ambiguous object prefix through a hexadecimal branch', (test) => {
    const fixture = repository(test)
    const { commit, prefix } = collidingObjects(fixture)
    fixture.git(['update-ref', `refs/heads/${prefix}`, commit])
    fixture.write('branch.md', prefix)

    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'branch.md', line: 1, kind: 'commit-hash' },
    ])
  })

  it('uses replacement-object types when deciding whether an identifier denotes a commit', (test) => {
    const fixture = repository(test)
    const blob = fixture.git(['hash-object', '-w', '--stdin'], 'replacement blob')
    fixture.write('replacement.md', `${fixture.commit}\n${blob}`)
    fixture.git(['replace', '-f', fixture.commit, blob])
    expect(scanRepositoryReferences(fixture.root)).toEqual([])

    fixture.git(['replace', '-d', fixture.commit])
    fixture.git(['replace', '-f', blob, fixture.commit])
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'replacement.md', line: 1, kind: 'commit-hash' },
      { file: 'replacement.md', line: 2, kind: 'commit-hash' },
    ])
  })

  it('resolves absent original objects through replacement refs and hexadecimal branches', (test) => {
    const fixture = repository(test)
    const missing = '123456a890abcdef1234567890abcdef12345678'
    fixture.git(['replace', '-f', missing, fixture.commit])
    fixture.write('replacement.md', `${missing}\n${missing.slice(0, 7)}`)
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'replacement.md', line: 1, kind: 'commit-hash' },
    ])

    fixture.git(['update-ref', `refs/heads/${missing.slice(0, 7)}`, missing])
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'replacement.md', line: 1, kind: 'commit-hash' },
      { file: 'replacement.md', line: 2, kind: 'commit-hash' },
    ])
  })

  it('excludes only ignored new files, vendored sources, frozen notes, and deleted files', (test) => {
    const fixture = repository(test)
    fixture.write('.gitignore', 'ignored.md\ntracked-ignore.md\n')
    fixture.write('ignored.md', fixture.commit)
    fixture.write('vendor/project/file.md', `${fixture.commit}\n${organizationUrl}`)
    fixture.write('.agents/notes/archived/process/frozen.md', `${fixture.commit}\n${organizationUrl}`)
    fixture.write('tracked-ignore.md', fixture.commit)
    fixture.git(['add', '--force', 'tracked-ignore.md'])
    unlinkSync(join(fixture.root, 'tracked.md'))

    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'tracked-ignore.md', line: 1, kind: 'commit-hash' },
    ])
  })

  it.skipIf(process.platform === 'win32')('inspects dangling symlink targets without following files outside the tree', (test) => {
    const fixture = repository(test)
    symlinkSync(`../${fixture.commit}`, join(fixture.root, 'reference-link'))
    symlinkSync('../outside', join(fixture.root, 'ordinary-link'))
    expect(scanRepositoryReferences(fixture.root)).toEqual([
      { file: 'reference-link', line: 1, kind: 'commit-hash' },
    ])
  })

  it('rejects literal, encoded, escaped, case-varied, and compatibility forms of the organization URL', () => {
    const fullwidth = organizationUrl.split('').map(character =>
      String.fromCodePoint(character.charCodeAt(0) + 0xfee0)).join('')
    const source = [
      organizationUrl,
      `${organizationUrl.toUpperCase()}/project`,
      organizationUrl.replaceAll('/', '\\/'),
      organizationUrl.replaceAll('/', String.raw`\u002f`),
      organizationUrl.replaceAll('/', String.raw`\x2f`),
      organizationUrl.replaceAll('/', '%2F').replace('github', '%67ithub'),
      organizationUrl.replaceAll('/', '&#47;'),
      organizationUrl.replaceAll('/', '&#x2f;'),
      organizationUrl.replaceAll('/', '&sol;').replaceAll('-', '&hyphen;'),
      fullwidth,
      `${organizationUrl}?tab=repositories`,
    ].join('\n')
    expect(findRepositoryReferences('source.md', source, new Set())).toEqual(
      source.split('\n').map((_line, index) => ({ file: 'source.md', line: index + 1, kind: 'organization-url' })),
    )
  })

  it('accepts distinct organization names and excludes the frozen and vendored paths', () => {
    expect(findRepositoryReferences('source.md', `${organizationUrl}-tools/project`, new Set())).toEqual([])
    expect(findRepositoryReferences('vendor/project/source.md', organizationUrl, new Set())).toEqual([])
    expect(findRepositoryReferences('.agents/notes/archived/process/frozen.md', organizationUrl, new Set())).toEqual([])
    expect(findRepositoryReferences('.agents/notes/implemented/process/current.md', organizationUrl, new Set()))
      .toEqual([{ file: '.agents/notes/implemented/process/current.md', line: 1, kind: 'organization-url' }])
  })
})
