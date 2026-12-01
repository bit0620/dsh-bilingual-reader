import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TranslationCache } from '../src/cache.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-cache-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('cache stores and reloads translations', async () => {
  await withTempDir(async dir => {
    const file = join(dir, 'cache.json')
    const cache = new TranslationCache({ file, limit: 10 })
    await cache.ready()
    const key = cache.key('hello', 'zh-CN', 'glossary-1')
    assert.equal(cache.get(key), null)
    cache.set(key, '你好')
    assert.equal(cache.get(key), '你好')
    const stats = cache.stats()
    assert.equal(stats.hits, 1)
    assert.equal(stats.misses, 1)
    await cache.flush()

    const reloaded = new TranslationCache({ file, limit: 10 })
    await reloaded.ready()
    assert.equal(reloaded.get(key), '你好')
  })
})

test('cache key depends on text, language and glossary', async () => {
  await withTempDir(async dir => {
    const cache = new TranslationCache({ file: join(dir, 'cache.json'), limit: 10 })
    await cache.ready()
    const base = cache.key('hello', 'zh-CN', 'g1')
    assert.notEqual(base, cache.key('hello!', 'zh-CN', 'g1'))
    assert.notEqual(base, cache.key('hello', 'en', 'g1'))
    assert.notEqual(base, cache.key('hello', 'zh-CN', 'g2'))
  })
})

test('cache prunes when over the limit', async () => {
  await withTempDir(async dir => {
    const cache = new TranslationCache({ file: join(dir, 'cache.json'), limit: 3 })
    await cache.ready()
    for (let index = 0; index < 8; index += 1) {
      cache.set(`key-${index}`, `value-${index}`)
    }
    assert.equal(cache.entries.size <= 3, true)
  })
})

test('cache ignores malformed entries', async () => {
  await withTempDir(async dir => {
    const file = join(dir, 'cache.json')
    await rm(file, { force: true })
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify({
      entries: {
        good: { translation: 'ok', createdAt: new Date().toISOString() },
        bad: { translation: 42 },
      },
    }))
    const cache = new TranslationCache({ file, limit: 10 })
    await cache.ready()
    assert.equal(cache.entries.size, 1)
  })
})
