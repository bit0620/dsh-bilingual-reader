import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '../src/config.js'
import { BilingualStore } from '../src/store.js'

const PARAGRAPHS = Array.from({ length: 6 }, (_, index) => `Paragraph ${index + 1}.`).join('\n\n')

function trackingComplete(tracker) {
  return async user => {
    tracker.active += 1
    tracker.max = Math.max(tracker.max, tracker.active)
    try {
      await new Promise(resolve => setTimeout(resolve, 15))
      const payload = JSON.parse(user)
      return {
        text: JSON.stringify({
          translations: payload.blocks.map(text => `【译】${text}`),
        }),
      }
    } finally {
      tracker.active -= 1
    }
  }
}

test('translates batches with bounded concurrency', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-translator-'))
  try {
    const config = loadConfig({
      DSH_BILINGUAL_READER_DIR: dir,
      DSH_BILINGUAL_BATCH_BLOCKS: '1',
      DSH_BILINGUAL_CONCURRENCY: '2',
    })
    const tracker = { active: 0, max: 0 }
    const store = new BilingualStore(config, { complete: trackingComplete(tracker) })
    await store.ready()

    const doc = await store.createDoc({ markdown: PARAGRAPHS, title: 'Concurrency' })
    assert.equal(doc.stats.translatable, 6)
    await store.startJob(doc)
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })

    assert.equal(done.status, 'done')
    assert.equal(done.stats.failed, 0)
    assert.equal(done.stats.done, 6)
    assert.equal(done.stats.requests, 6)
    assert.equal(tracker.max, 2)
    assert.match(done.blocks[0].translation, /【译】Paragraph 1\./)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('warns when a translation ignores a selected glossary term', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-quality-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    const store = new BilingualStore(config, {
      complete: async user => {
        const payload = JSON.parse(user)
        return {
          text: JSON.stringify({ translations: payload.blocks.map(text => `【译】${text}`) }),
        }
      },
    })
    await store.ready()
    await store.glossary.add('token', '令牌')
    await store.glossary.flush()

    const doc = await store.createDoc({ markdown: 'The token budget is limited.', title: 'Glossary quality' })
    await store.startJob(doc)
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.match(done.blocks[0].warning, /术语未使用：token/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('retrying one block bypasses the cache and calls the model again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-retry-block-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    let calls = 0
    const store = new BilingualStore(config, {
      complete: async user => {
        calls += 1
        const payload = JSON.parse(user)
        return {
          text: JSON.stringify({ translations: payload.blocks.map(text => `【译】${text}`) }),
        }
      },
    })
    await store.ready()
    const doc = await store.createDoc({ markdown: 'Hello retry block.', title: 'Retry' })
    await store.startJob(doc)
    await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    const firstRunCalls = calls
    assert.equal(firstRunCalls, 1)

    await store.retryBlock(doc.id, 0)
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.equal(calls, firstRunCalls + 1)
    assert.match(done.blocks[0].translation, /【译】Hello retry block\./)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('falls back to single blocks when a batch returns the wrong entry count', async () => {
  for (const extra of ['one', 'three']) {
    const dir = await mkdtemp(join(tmpdir(), `dsh-bilingual-count-${extra}-`))
    try {
      const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
      let calls = 0
      const store = new BilingualStore(config, {
        complete: async user => {
          calls += 1
          const payload = JSON.parse(user)
          if (payload.blocks.length > 1) {
            const translations = extra === 'three'
              ? ['多一', '多二', '多三']
              : ['只有一条']
            return { text: JSON.stringify({ translations }) }
          }
          return {
            text: JSON.stringify({ translations: payload.blocks.map(text => `【译】${text}`) }),
          }
        },
      })
      await store.ready()

      const doc = await store.createDoc({
        markdown: 'First paragraph.\n\nSecond paragraph.',
        title: `Count ${extra}`,
      })
      await store.startJob(doc)
      const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })

      assert.equal(done.status, 'done')
      assert.equal(done.stats.failed, 0)
      assert.equal(calls, 3)
      assert.match(done.blocks[0].translation, /【译】First paragraph\./)
      assert.match(done.blocks[1].translation, /【译】Second paragraph\./)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

test('does not cache translations that lost a protected fragment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-degraded-cache-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    let calls = 0
    const store = new BilingualStore(config, {
      complete: async user => {
        calls += 1
        const payload = JSON.parse(user)
        return {
          text: JSON.stringify({ translations: payload.blocks.map(() => '译文没有链接') }),
        }
      },
    })
    await store.ready()

    const markdown = 'Read https://example.com/docs now.'
    const first = await store.createDoc({ markdown, title: 'Degraded' })
    await store.startJob(first)
    const firstDone = await store.waitForJob(first.id, { timeoutMs: 10_000 })
    assert.equal(firstDone.status, 'done')
    assert.match(firstDone.blocks[0].warning, /模型丢失了保护片段/)

    const key = store.cache.key(markdown, 'zh-CN', store.glossary.hash())
    assert.equal(store.cache.get(key), null)
    const callsAfterFirst = calls

    const second = await store.createDoc({ markdown, title: 'Degraded again' })
    await store.startJob(second)
    const secondDone = await store.waitForJob(second.id, { timeoutMs: 10_000 })
    assert.equal(secondDone.status, 'done')
    assert.equal(secondDone.stats.cacheHits, 0)
    assert.match(secondDone.blocks[0].warning, /模型丢失了保护片段/)
    assert.equal(calls > callsAfterFirst, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('rejects a cached translation that lost a protected fragment and heals the cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-poison-cache-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    let calls = 0
    const store = new BilingualStore(config, {
      complete: async user => {
        calls += 1
        const payload = JSON.parse(user)
        return {
          text: JSON.stringify({ translations: payload.blocks.map(text => text) }),
        }
      },
    })
    await store.ready()

    const markdown = 'Read https://example.com/docs now.'
    const first = await store.createDoc({ markdown, title: 'Good' })
    await store.startJob(first)
    await store.waitForJob(first.id, { timeoutMs: 10_000 })
    const key = store.cache.key(markdown, 'zh-CN', store.glossary.hash())
    assert.notEqual(store.cache.get(key), null)

    store.cache.set(key, '坏译文没有链接')
    const callsBeforePoison = calls

    const second = await store.createDoc({ markdown, title: 'Poisoned' })
    await store.startJob(second)
    const secondDone = await store.waitForJob(second.id, { timeoutMs: 10_000 })
    assert.equal(secondDone.status, 'done')
    assert.equal(secondDone.stats.cacheHits, 0)
    assert.equal(calls > callsBeforePoison, true)
    assert.match(secondDone.blocks[0].translation, /https:\/\/example\.com\/docs/)

    const healedCalls = calls
    const third = await store.createDoc({ markdown, title: 'Healed' })
    await store.startJob(third)
    const thirdDone = await store.waitForJob(third.id, { timeoutMs: 10_000 })
    assert.equal(thirdDone.status, 'done')
    assert.equal(thirdDone.stats.requests, 0)
    assert.equal(thirdDone.stats.cached, thirdDone.stats.translatable)
    assert.equal(calls, healedCalls)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('keeps the glossary hash stable while a run is in flight', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-glossary-run-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    let store
    store = new BilingualStore(config, {
      complete: async user => {
        const payload = JSON.parse(user)
        // Simulate the user editing the glossary while translation is running.
        await store.glossary.add('Another', '另一个')
        await store.glossary.flush()
        return {
          text: JSON.stringify({ translations: payload.blocks.map(text => `【译】${text}`) }),
        }
      },
    })
    await store.ready()
    await store.glossary.add('Paragraph', '段落')
    await store.glossary.flush()

    const doc = await store.createDoc({ markdown: 'Paragraph one.', title: 'Glossary' })
    const glossaryHash = store.glossary.hash()
    await store.startJob(doc)
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')

    // The translation was produced with the run's glossary, so it must be
    // cached under that hash even though the glossary changed mid-run.
    const key = store.cache.key('Paragraph one.', 'zh-CN', glossaryHash)
    assert.equal(store.cache.get(key), '【译】Paragraph one.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a plain selection keeps fenced code intact and is cached repaired', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-plain-fence-'))
  try {
    let calls = 0
    const complete = async user => {
      calls += 1
      const payload = JSON.parse(user)
      // A real model translates the prose but must leave the ⟦n⟧ token alone.
      return {
        text: JSON.stringify({
          translations: payload.blocks.map(text => `【译】${text}`),
        }),
      }
    }
    const store = new BilingualStore(loadConfig({ DSH_BILINGUAL_READER_DIR: dir }), { complete })
    await store.ready()

    const source = 'Run this:\n\n```js\nconst value = translate(input) // returns\n```\n\nDone.'
    const first = await store.translatePlain(source)
    assert.equal(calls, 1)
    assert.match(first.text, /```js\nconst value = translate\(input\) \/\/ returns\n```/)

    const second = await store.translatePlain(source)
    assert.equal(second.cached, true)
    assert.equal(second.text, first.text)
    assert.equal(calls, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a malformed single-block answer fails the block instead of caching it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-plain-malformed-'))
  try {
    const store = new BilingualStore(loadConfig({ DSH_BILINGUAL_READER_DIR: dir }), {
      complete: async () => ({ text: '{"translations":["这是被截断的译' }),
    })
    await store.ready()
    await assert.rejects(store.translatePlain('Hello world.'), /JSON/)
    assert.equal(store.stats().cache.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
