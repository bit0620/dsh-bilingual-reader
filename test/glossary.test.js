import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Glossary } from '../src/glossary.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-glossary-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('add, update and remove terms', async () => {
  await withTempDir(async dir => {
    const glossary = new Glossary({ file: join(dir, 'glossary.json'), limit: 10 })
    await glossary.ready()
    glossary.add('token', '令牌')
    glossary.add('alpha', '因子')
    assert.equal(glossary.list().length, 2)
    glossary.add('TOKEN', '令牌（更新）')
    assert.equal(glossary.list().length, 2)
    assert.equal(glossary.list().find(term => term.source === 'token').target, '令牌（更新）')
    glossary.remove('alpha')
    assert.equal(glossary.list().length, 1)
    await glossary.flush()

    const reloaded = new Glossary({ file: join(dir, 'glossary.json'), limit: 10 })
    await reloaded.ready()
    assert.equal(reloaded.list().length, 1)
  })
})

test('hash changes with terms', async () => {
  await withTempDir(async dir => {
    const glossary = new Glossary({ file: join(dir, 'glossary.json'), limit: 10 })
    await glossary.ready()
    const empty = glossary.hash()
    glossary.add('token', '令牌')
    assert.notEqual(empty, glossary.hash())
    const first = glossary.hash()
    glossary.add('token', '令牌2')
    assert.notEqual(first, glossary.hash())
  })
})

test('imports terms with add, update and skip counts', async () => {
  await withTempDir(async dir => {
    const glossary = new Glossary({ file: join(dir, 'glossary.json'), limit: 2 })
    await glossary.ready()
    glossary.add('token', '令牌')
    const result = glossary.importTerms([
      { source: 'alpha', target: '因子' },
      { source: 'TOKEN', target: '令牌（更新）' },
      { source: '', target: '空' },
      { source: 'gamma', target: '伽马' },
      { source: 'delta', target: '德尔塔' },
    ])
    assert.equal(result.added, 1)
    assert.equal(result.updated, 1)
    assert.equal(result.skipped, 3)
    assert.equal(result.terms.length, 2)
    assert.equal(result.terms.find(term => term.source === 'token').target, '令牌（更新）')
  })
})

test('rejects invalid terms and the limit', async () => {
  await withTempDir(async dir => {
    const glossary = new Glossary({ file: join(dir, 'glossary.json'), limit: 2 })
    await glossary.ready()
    assert.throws(() => glossary.add('', '令牌'), /source/)
    assert.throws(() => glossary.add('token', ''), /target/)
    glossary.add('a', '甲')
    glossary.add('b', '乙')
    assert.throws(() => glossary.add('c', '丙'), /最多/)
    // A full glossary can still update an existing term.
    glossary.add('A', '甲（新）')
    assert.equal(glossary.list().find(term => term.source === 'a').target, '甲（新）')
    assert.throws(() => glossary.remove('missing'), /没有/)
  })
})
