import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '../src/config.js'
import { BilingualStore } from '../src/store.js'

const SAMPLE = [
  '# Title',
  '',
  'First paragraph.',
  '',
  '```js',
  'const answer = 42',
  '```',
  '',
  'Use `npm test` and [docs](https://example.com).',
].join('\n')

function translateBlocks(text) {
  return text
    .split('\n\n')
    .map(block => {
      if (block.startsWith('```')) return block
      if (/^#{1,6}\s+/.test(block)) return block.replace(/^(#{1,6})\s+/, '$1 【译】')
      return `【译】${block}`
    })
    .join('\n\n')
}

const complete = async user => {
  const payload = JSON.parse(user)
  return {
    text: JSON.stringify({
      translations: payload.blocks.map(text => translateBlocks(text)),
    }),
  }
}

/**
 * A completion that blocks until release() is called, and rejects on abort.
 * Used to hold a document in the running state while testing job lifecycle.
 */
function deferredComplete() {
  let release
  let markStarted
  const gate = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { markStarted = resolve })
  let calls = 0
  const complete = async (user, options = {}) => {
    calls += 1
    markStarted()
    if (options.signal?.aborted) throw new Error('翻译已取消')
    await new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error('翻译已取消'))
      options.signal?.addEventListener('abort', onAbort, { once: true })
      gate.then(() => {
        options.signal?.removeEventListener('abort', onAbort)
        resolve()
      })
    })
    const payload = JSON.parse(user)
    return {
      text: JSON.stringify({
        translations: payload.blocks.map(text => translateBlocks(text)),
      }),
    }
  }
  return { complete, started, release, get calls() { return calls } }
}

async function withStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-store-'))
  try {
    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    const store = new BilingualStore(config, { complete })
    await store.ready()
    return await fn(store, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('creates, translates and exports a document', async () => {
  await withStore(async store => {
    const doc = await store.createDoc({
      markdown: SAMPLE,
      title: 'Title',
      url: 'https://example.com/article',
    }, { targetLang: 'zh-CN' })
    assert.equal(doc.status, 'pending')
    assert.equal(doc.blocks[0].type, 'heading')
    assert.equal(doc.blocks[2].translatable, false)
    assert.equal(doc.stats.translatable > 0, true)

    await store.startJob(doc)
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.equal(done.stats.failed, 0)
    assert.equal(done.stats.requests > 0, true)
    assert.match(done.blocks[0].translation, /【译】Title/)
    assert.equal(done.blocks[2].status, 'skipped')
    assert.match(done.blocks[3].translation, /\[docs\]\(https:\/\/example\.com\)/)

    const markdown = await store.exportMarkdown(doc.id)
    assert.match(markdown, /First paragraph\./)
    assert.match(markdown, /【译】First paragraph\./)
    assert.match(markdown, /const answer = 42/)
  })
})

test('reuses cache for identical content', async () => {
  await withStore(async store => {
    const first = await store.createDoc({ markdown: SAMPLE, title: 'Title' })
    await store.startJob(first)
    await store.waitForJob(first.id, { timeoutMs: 10_000 })

    const second = await store.createDoc({ markdown: SAMPLE, title: 'Title again' })
    await store.startJob(second)
    const done = await store.waitForJob(second.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.equal(done.stats.requests, 0)
    assert.equal(done.stats.cached, done.stats.translatable)
  })
})

test('translateText returns bilingual blocks', async () => {
  await withStore(async store => {
    const doc = await store.translateText('Hello world.')
    assert.equal(doc.status, 'done')
    assert.match(doc.blocks[0].translation, /【译】Hello world\./)
  })
})

test('marks docs interrupted after a restart', async () => {
  await withStore(async (store, dir) => {
    const doc = await store.createDoc({ markdown: SAMPLE, title: 'Interrupted' })
    doc.status = 'running'
    await store.saveDoc(doc)

    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    const reloaded = new BilingualStore(config, { complete })
    await reloaded.ready()
    const recovered = await reloaded.getDoc(doc.id)
    assert.equal(recovered.status, 'interrupted')
    assert.match(recovered.error, /进程重启/)
  })
})

test('marks never-started pending docs interrupted after a restart', async () => {
  await withStore(async (store, dir) => {
    const doc = await store.createDoc({ markdown: SAMPLE, title: 'Never started' })
    assert.equal(doc.status, 'pending')

    const config = loadConfig({ DSH_BILINGUAL_READER_DIR: dir })
    const reloaded = new BilingualStore(config, { complete })
    await reloaded.ready()
    const recovered = await reloaded.getDoc(doc.id)
    assert.equal(recovered.status, 'interrupted')
    assert.match(recovered.error, /进程重启/)
  })
})

test('rejects retry while the document is still translating', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-retry-running-'))
  try {
    const gate = deferredComplete()
    const store = new BilingualStore(loadConfig({ DSH_BILINGUAL_READER_DIR: dir }), {
      complete: gate.complete,
    })
    await store.ready()
    const doc = await store.createDoc({ markdown: 'Hello world.', title: 'Running retry' })
    await store.startJob(doc)
    await gate.started

    await assert.rejects(store.retryDoc(doc.id), error => error.status === 409 && /正在翻译/.test(error.message))
    await assert.rejects(store.retryBlock(doc.id, 0), error => error.status === 409 && /正在翻译/.test(error.message))

    gate.release()
    const done = await store.waitForJob(doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.equal(gate.calls, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('deleting a running document aborts the job and does not resurrect it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-delete-running-'))
  try {
    const gate = deferredComplete()
    const store = new BilingualStore(loadConfig({ DSH_BILINGUAL_READER_DIR: dir }), {
      complete: gate.complete,
    })
    await store.ready()
    const doc = await store.createDoc({ markdown: 'Hello world.', title: 'Delete running' })
    await store.startJob(doc)
    await gate.started

    await store.deleteDoc(doc.id)
    assert.equal(await store.getDoc(doc.id), null)
    await assert.rejects(stat(store.docDir(doc.id)))
    await new Promise(resolve => setTimeout(resolve, 50))
    await assert.rejects(stat(store.docDir(doc.id)))
    assert.equal(store.jobs.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
