import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../src/config.js'
import { PREFIX, createRoutes } from '../src/routes.js'
import { BilingualStore } from '../src/store.js'

// A deterministic stand-in for the DSH default model so the UI can be developed
// without spending tokens. It keeps protected tokens intact and marks every
// translated block with 【示范译文】.
const demoComplete = async user => {
  const payload = JSON.parse(user)
  const input = Math.ceil(String(user).length / 4)
  return {
    text: JSON.stringify({
      translations: payload.blocks.map(text => {
        if (/^#{1,6}\s+/.test(text)) return text.replace(/^(#{1,6})\s+/, '$1 【示范译文】')
        return `【示范译文】${text}`
      }),
    }),
    // Pretend to be a provider that reports usage so the panel has numbers.
    usage: { inputTokens: input, outputTokens: Math.ceil(input * 1.2), totalTokens: input + Math.ceil(input * 1.2) },
  }
}

const config = loadConfig({
  ...process.env,
  DSH_BILINGUAL_READER_DIR:
    process.env.DSH_BILINGUAL_READER_DIR || fileURLToPath(new URL('../.dev-data/', import.meta.url)),
  DSH_BILINGUAL_ALLOW_PRIVATE: process.env.DSH_BILINGUAL_ALLOW_PRIVATE || '1',
})
// describe() is what the reader's 用量 panel shows for the engine row; keep the
// shape identical to createEngine()'s DSH branch.
const demoEngine = { describe: () => ({ kind: 'dsh', available: true }) }
const store = new BilingualStore(config, { complete: demoComplete, engine: demoEngine })
await store.ready()

const [route] = createRoutes({
  store,
  webDir: fileURLToPath(new URL('../web/', import.meta.url)),
})

const fixture = await readFile(new URL('../test/fixtures/article.html', import.meta.url), 'utf8')
const port = Number(process.env.PORT) || Number(process.argv[2]) || 4183

const server = createServer((req, res) => {
  if (req.url === '/demo-article.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(fixture)
    return
  }
  Promise.resolve(route.handler(req, res)).catch(error => {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
    } else {
      res.destroy()
    }
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`dsh-bilingual-reader dev UI: http://127.0.0.1:${port}${PREFIX}/`)
  console.log(`demo article: http://127.0.0.1:${port}/demo-article.html`)
  console.log(`data dir: ${store.dir}`)
})
