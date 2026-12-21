import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '../src/config.js'
import { PREFIX, createRoutes } from '../src/routes.js'
import { BilingualStore } from '../src/store.js'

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
    // Providers report usage; the store folds it into the panel tally.
    usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
  }
}

function request(port, path, options = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      method: options.method ?? 'GET',
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.headers ?? {}),
      },
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let body = {}
        try {
          body = JSON.parse(raw)
        } catch {
          body = { raw }
        }
        resolve({ status: response.statusCode, body })
      })
    })
    request.on('error', reject)
    if (options.raw === undefined) request.end(options.body === undefined ? undefined : JSON.stringify(options.body))
    else request.end(options.raw)
  })
}

async function withServer(fn, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-routes-'))
  const store = new BilingualStore(
    loadConfig({ DSH_BILINGUAL_READER_DIR: dir, ...env }),
    { complete },
  )
  await store.ready()
  const [route] = createRoutes({ store, webDir: join(process.cwd(), 'web') })
  const server = createServer((req, res) => {
    Promise.resolve(route.handler(req, res)).catch(error => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      } else {
        res.destroy()
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    return await fn({ store, port })
  } finally {
    await new Promise(resolve => server.close(resolve))
    await Promise.all([...store.jobs.values()].map(job => job.promise.catch(() => {})))
    await rm(dir, { recursive: true, force: true })
  }
}

test('read-text creates, translates and stores a pasted document', async () => {
  await withServer(async ({ store, port }) => {
    const created = await request(port, `${PREFIX}/api/read-text`, {
      method: 'POST',
      body: { text: '# Pasted title\n\nHello world.', targetLang: 'zh-CN' },
    })
    assert.equal(created.status, 200)
    assert.equal(created.body.ok, true)
    assert.equal(created.body.doc.title, 'Pasted title')
    assert.ok(['pending', 'running'].includes(created.body.doc.status))

    const done = await store.waitForJob(created.body.doc.id, { timeoutMs: 10_000 })
    assert.equal(done.status, 'done')
    assert.equal(done.stats.failed, 0)

    const got = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}`)
    assert.equal(got.status, 200)
    assert.equal(got.body.doc.meta.source, 'paste')
    assert.match(got.body.doc.blocks[0].translationHtml, /【译】Pasted title/)
    assert.match(got.body.doc.blocks[1].translationHtml, /【译】Hello world\./)

    const gotAgain = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}`)
    assert.deepEqual(gotAgain.body.doc.blocks, got.body.doc.blocks)

    const retried = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}/blocks/1/retry`, {
      method: 'POST',
    })
    assert.equal(retried.status, 200)
    const retriedDone = await store.waitForJob(created.body.doc.id, { timeoutMs: 10_000 })
    assert.equal(retriedDone.status, 'done')

    const missingBlock = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}/blocks/999/retry`, {
      method: 'POST',
    })
    assert.equal(missingBlock.status, 400)
    assert.match(missingBlock.body.error, /找不到段落/)

    const list = await request(port, `${PREFIX}/api/docs`)
    assert.equal(list.status, 200)
    assert.ok(list.body.docs.some(doc => doc.id === created.body.doc.id))

    const exported = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}/export`)
    assert.equal(exported.status, 200)
    assert.match(exported.body.raw, /# Pasted title/)
    assert.match(exported.body.raw, /【译】Hello world\./)

    const deleted = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    const gone = await request(port, `${PREFIX}/api/docs/${created.body.doc.id}`)
    assert.equal(gone.status, 404)
  })
})

test('exports and imports glossary terms', async () => {
  await withServer(async ({ port }) => {
    await request(port, `${PREFIX}/api/glossary`, {
      method: 'POST',
      body: { action: 'add', source: 'token', target: '令牌' },
    })

    const exported = await request(port, `${PREFIX}/api/glossary/export`)
    assert.equal(exported.status, 200)
    assert.ok(exported.body.terms.some(term => term.source === 'token' && term.target === '令牌'))

    const imported = await request(port, `${PREFIX}/api/glossary/import`, {
      method: 'POST',
      body: {
        terms: [
          { source: 'alpha', target: '因子' },
          { source: 'TOKEN', target: '令牌（更新）' },
        ],
      },
    })
    assert.equal(imported.status, 200)
    assert.equal(imported.body.added, 1)
    assert.equal(imported.body.updated, 1)

    const list = await request(port, `${PREFIX}/api/glossary`)
    assert.equal(list.body.terms.length, 2)
    assert.equal(list.body.terms.find(term => term.source === 'token').target, '令牌（更新）')
  })
})

test('rejects cross-site requests even on loopback', async () => {
  await withServer(async ({ port }) => {
    const blocked = await request(port, `${PREFIX}/api/health`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(blocked.status, 403)
    assert.match(blocked.body.error, /loopback-only/)
  })
})

test('maps a retry on a running document to HTTP 409', async () => {
  const conflict = async () => {
    const error = new Error('文档正在翻译中，请等待当前任务结束')
    error.status = 409
    throw error
  }
  const fakeStore = {
    ready: async () => {},
    retryDoc: conflict,
    retryBlock: conflict,
  }
  const [route] = createRoutes({ store: fakeStore, webDir: join(process.cwd(), 'web') })
  const server = createServer((req, res) => {
    Promise.resolve(route.handler(req, res)).catch(error => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = server.address().port
    const docRetry = await request(port, `${PREFIX}/api/docs/abc/retry`, { method: 'POST' })
    assert.equal(docRetry.status, 409)
    assert.match(docRetry.body.error, /正在翻译/)
    const blockRetry = await request(port, `${PREFIX}/api/docs/abc/blocks/1/retry`, { method: 'POST' })
    assert.equal(blockRetry.status, 409)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('read-text rejects empty and oversized text', async () => {
  await withServer(async ({ port }) => {
    const empty = await request(port, `${PREFIX}/api/read-text`, {
      method: 'POST',
      body: { text: '   ' },
    })
    assert.equal(empty.status, 400)
    assert.match(empty.body.error, /缺少 text/)

    const oversized = await request(port, `${PREFIX}/api/read-text`, {
      method: 'POST',
      body: { text: 'x'.repeat(20_001) },
    })
    assert.equal(oversized.status, 400)
    assert.match(oversized.body.error, /字符上限/)
  })
})

test('translate-plain returns one string, then serves it from cache', async () => {
  await withServer(async ({ store, port }) => {
    const first = await request(port, `${PREFIX}/api/translate-plain`, {
      method: 'POST',
      body: { text: 'Hello world.' },
    })
    assert.equal(first.status, 200)
    assert.equal(first.body.ok, true)
    assert.equal(first.body.cached, false)
    assert.equal(first.body.text, '【译】Hello world.')
    assert.deepEqual(first.body.glossaryTerms, 0)

    const second = await request(port, `${PREFIX}/api/translate-plain`, {
      method: 'POST',
      body: { text: 'Hello world.' },
    })
    assert.equal(second.status, 200)
    assert.equal(second.body.cached, true)
    assert.equal(second.body.text, first.body.text)

    const missing = await request(port, `${PREFIX}/api/translate-plain`, { method: 'POST', body: { text: ' ' } })
    assert.equal(missing.status, 400)
    assert.match(missing.body.error, /缺少 text/)

    assert.ok(store.stats().cache.hits >= 1)
  })
})

test('cancels a translate-plain call when the client disconnects', async () => {
  // The request stream's 'close' fires as soon as its body is read, so a
  // listener on req would abort every translation. Only a client that hangs
  // up before the answer arrives may abort the outbound model call.
  let aborted = false
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })
  const fakeStore = {
    ready: async () => {},
    translatePlain: (_text, { signal }) => new Promise((_resolve, reject) => {
      markStarted()
      signal.addEventListener('abort', () => {
        aborted = true
        reject(new Error('aborted'))
      })
    }),
  }
  const [route] = createRoutes({ store: fakeStore, webDir: join(process.cwd(), 'web') })
  const server = createServer((req, res) => {
    Promise.resolve(route.handler(req, res)).catch(() => {})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = server.address().port
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: `${PREFIX}/api/translate-plain`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    })
    request.on('error', () => {})
    request.end(JSON.stringify({ text: 'Hello world.' }))
    await started
    // A completed request must not have aborted: the store is still waiting.
    assert.equal(aborted, false)
    request.destroy()
    for (let tick = 0; tick < 200 && !aborted; tick += 1) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(aborted, true)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('import accepts a raw PDF body and keeps page anchors', async () => {
  await withServer(async ({ store, port }) => {
    const bytes = await readFile(new URL('./fixtures/sample.pdf', import.meta.url))
    const imported = await request(port, `${PREFIX}/api/import?filename=sample.pdf&targetLang=zh-CN`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf' },
      raw: bytes,
    })
    assert.equal(imported.status, 200)
    assert.equal(imported.body.ok, true)
    assert.equal(imported.body.doc.source, 'pdf')
    const done = await store.waitForJob(imported.body.doc.id, { timeoutMs: 10_000 })
    assert.ok(['done', 'partial'].includes(done.status))
    const got = await request(port, `${PREFIX}/api/docs/${imported.body.doc.id}`)
    assert.equal(got.status, 200)
    assert.equal(got.body.doc.meta.source, 'pdf')
    assert.equal(got.body.doc.meta.pages, 1)
    assert.match(got.body.doc.blocks[0].originalHtml, /第 1 页/)
  })
})

test('import accepts a raw PPTX body and keeps slide anchors', async () => {
  await withServer(async ({ store, port }) => {
    const bytes = await readFile(new URL('./fixtures/slides.pptx', import.meta.url))
    const imported = await request(port, `${PREFIX}/api/import?filename=slides.pptx&targetLang=zh-CN`, {
      method: 'POST',
      headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
      raw: bytes,
    })
    assert.equal(imported.status, 200)
    assert.equal(imported.body.doc.source, 'pptx')
    const done = await store.waitForJob(imported.body.doc.id, { timeoutMs: 10_000 })
    assert.ok(['done', 'partial'].includes(done.status))
    const got = await request(port, `${PREFIX}/api/docs/${imported.body.doc.id}`)
    assert.equal(got.body.doc.meta.source, 'pptx')
    assert.equal(got.body.doc.meta.slides, 2)
    assert.match(got.body.doc.blocks[0].originalHtml, /第 1 页/)
  })
})

test('import rejects a missing filename and an unsupported extension', async () => {
  await withServer(async ({ port }) => {
    const noName = await request(port, `${PREFIX}/api/import`, { method: 'POST', raw: Buffer.from('x') })
    assert.equal(noName.status, 400)
    assert.match(noName.body.error, /缺少 filename/)

    const badKind = await request(port, `${PREFIX}/api/import?filename=sheet.xlsx`, {
      method: 'POST',
      raw: Buffer.from('x'),
    })
    assert.equal(badKind.status, 400)
    assert.match(badKind.body.error, /只支持/)
  })
})

test('import distinguishes client errors, oversize bodies and converter failures', async () => {
  await withServer(async ({ port }) => {
    // A multipart or JSON envelope is not the file's bytes; importing it would
    // translate the envelope as if it were text.
    const multipart = await request(port, `${PREFIX}/api/import?filename=notes.md`, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      raw: Buffer.from('--x\r\nContent-Disposition: form-data; name="file"\r\n\r\nhi\r\n--x--\r\n'),
    })
    assert.equal(multipart.status, 415)
    assert.match(multipart.body.error, /原始字节/)

    const json = await request(port, `${PREFIX}/api/import?filename=notes.md`, {
      method: 'POST',
      body: { filename: 'notes.md' },
    })
    assert.equal(json.status, 415)

    // pdf.js throwing on corrupt bytes is a server-side failure, not a bad
    // request: it must not masquerade as a 400.
    const broken = await request(port, `${PREFIX}/api/import?filename=broken.pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf' },
      raw: Buffer.from('not a pdf at all'),
    })
    assert.equal(broken.status, 500)
  }, { DSH_BILINGUAL_MAX_UPLOAD_BYTES: '1024' })

  // The upload cap answers 413 so a client can tell "send a smaller file" from
  // "this request is malformed".
  await withServer(async ({ port }) => {
    const big = await request(port, `${PREFIX}/api/import?filename=notes.md`, {
      method: 'POST',
      headers: { 'content-type': 'text/markdown' },
      raw: Buffer.alloc(2048, 0x61),
    })
    assert.equal(big.status, 413)
    assert.match(big.body.error, /MB 上限|文件超过/)
  }, { DSH_BILINGUAL_MAX_UPLOAD_BYTES: '1024' })
})

test('a malformed JSON body is a 400, not a 500', async () => {
  await withServer(async ({ port }) => {
    const broken = await request(port, `${PREFIX}/api/translate-plain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      raw: Buffer.from('{"text":'),
    })
    assert.equal(broken.status, 400)
    assert.match(broken.body.error, /合法 JSON/)

    const readText = await request(port, `${PREFIX}/api/read-text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      raw: Buffer.from('nope'),
    })
    assert.equal(readText.status, 400)
  })
})

test('health and stats report the engine and token tally', async () => {
  await withServer(async ({ port }) => {
    const health = await request(port, `${PREFIX}/api/health`)
    assert.equal(health.status, 200)
    assert.equal(health.body.version, '0.4.0')
    // This fixture store is built without an engine, so describe() is absent.
    assert.equal(health.body.engine, null)
    assert.equal(typeof health.body.tokens.totalTokens, 'number')

    await request(port, `${PREFIX}/api/translate-plain`, { method: 'POST', body: { text: 'Hello.' } })
    const stats = await request(port, `${PREFIX}/api/stats`)
    assert.equal(stats.status, 200)
    assert.ok(stats.body.tokens.calls >= 1)
    assert.ok(stats.body.cache.size >= 1)
  })
})
