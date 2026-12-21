import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../src/config.js'
import { importDocument } from '../src/import.js'
import { BilingualStore } from '../src/store.js'

const fixture = await readFile(new URL('../test/fixtures/article.html', import.meta.url), 'utf8')
const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-verify-'))
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(fixture)
})

const port = await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => resolve(server.address().port))
})

const complete = async user => {
  const payload = JSON.parse(user)
  // Report usage like a real provider so the verify run also covers the token
  // accounting the panel and /api/stats expose.
  return {
    text: JSON.stringify({
      translations: payload.blocks.map(text => {
        if (/^#{1,6}\s+/.test(text)) return text.replace(/^(#{1,6})\s+/, '$1 【译】')
        return `【译】${text}`
      }),
    }),
    usage: { inputTokens: 120, outputTokens: 40, totalTokens: 160 },
  }
}

let failed = false
try {
  const config = loadConfig({
    DSH_BILINGUAL_READER_DIR: dir,
    DSH_BILINGUAL_ALLOW_PRIVATE: '1',
    DSH_BILINGUAL_TIMEOUT_MS: '5000',
  })
  const store = new BilingualStore(config, { complete })
  await store.ready()

  const doc = await store.createDocFromUrl(`http://127.0.0.1:${port}/article`)
  await store.startJob(doc)
  const done = await store.waitForJob(doc.id, { timeoutMs: 20_000 })
  const exported = await store.exportMarkdown(doc.id)
  const codeBlocks = done.blocks.filter(block => block.type === 'code')

  // Plain translation (the selection/reply path) and a document import both
  // run through the same store, so the token tally must see both.
  const plain = await store.translatePlain('Hello world.')
  const pdf = await importDocument({
    filename: 'sample.pdf',
    data: await readFile(new URL('../test/fixtures/sample.pdf', import.meta.url)),
  })
  const docx = await importDocument({
    filename: 'sample.docx',
    data: await readFile(new URL('../test/fixtures/sample.docx', import.meta.url)),
  })
  const pptx = await importDocument({
    filename: 'slides.pptx',
    data: await readFile(new URL('../test/fixtures/slides.pptx', import.meta.url)),
  })
  const epub = await importDocument({
    filename: 'book.epub',
    data: await readFile(new URL('../test/fixtures/book.epub', import.meta.url)),
  })
  const imported = await store.createDocFromFile({ filename: 'sample.md', data: Buffer.from('# Imported\n\nBody text.') })
  await store.startJob(imported)
  const importedDone = await store.waitForJob(imported.id, { timeoutMs: 20_000 })
  const stats = store.stats()

  const checks = {
    status: done.status === 'done',
    translated: done.blocks.some(block => /【译】/.test(block.translation ?? '')),
    codePreserved: codeBlocks.length > 0 && codeBlocks.every(block => block.translation === ''),
    export: exported.includes('【译】') && exported.includes('const answer = 42'),
    cache: stats.cache.size > 0,
    requests: done.stats.requests > 0,
    plain: plain.text.includes('【译】') && plain.cached === false,
    plainCached: (await store.translatePlain('Hello world.')).cached === true,
    pdf: pdf.meta.source === 'pdf' && /第 1 页/.test(pdf.markdown),
    docx: docx.meta.source === 'docx' && /Document title/.test(docx.markdown),
    pptx: pptx.meta.source === 'pptx' && /第 2 页/.test(pptx.markdown) && /Quarterly Review/.test(pptx.markdown),
    epub: epub.meta.source === 'epub' && /Chapter Two/.test(epub.markdown) && !epub.markdown.includes('Nav'),
    import: importedDone.status === 'done' && importedDone.meta.source === 'text',
    tokens: stats.tokens.calls > 0 && stats.tokens.totalTokens > 0,
  }
  const result = {
    ok: Object.values(checks).every(Boolean),
    checks,
    doc: {
      id: doc.id,
      title: done.title,
      status: done.status,
      stats: done.stats,
    },
    engine: stats.engine,
    tokens: stats.tokens,
    cache: stats.cache,
    dir,
  }
  console.log(JSON.stringify(result, null, 2))
  failed = result.ok !== true
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  failed = true
} finally {
  await new Promise(resolve => server.close(resolve))
  await rm(dir, { recursive: true, force: true })
}

process.exit(failed ? 1 : 0)
