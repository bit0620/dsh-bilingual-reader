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
