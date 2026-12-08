import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TARGET_LANGUAGES } from './config.js'
import { renderMarkdown } from './extract.js'
import { sha256 } from './util.js'

export const PREFIX = '/dsh-bilingual-reader'
const API_PREFIX = `${PREFIX}/api`
const VERSION = '0.3.0'

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
])

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

function isLoopbackRequest(req) {
  const address = req.socket?.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = req.headers?.host
  if (typeof host !== 'string') return false
  let parsedHost
  try {
    parsedHost = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsedHost.hostname)) return false
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === parsedHost.host
  } catch {
    return false
  }
}

function commonHeaders(contentType) {
  return {
    'content-type': contentType,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'content-security-policy': CSP,
  }
}

function writeJson(res, status, body) {
  res.writeHead(status, commonHeaders('application/json; charset=utf-8'))
  res.end(JSON.stringify(body))
}

function writeError(res, status, message) {
  writeJson(res, status, { ok: false, error: message })
}

/** A body-read failure that knows its own HTTP status (400 vs 413). */
class HttpError extends Error {
  constructor(statusCode, message) {
    super(message)
    this.statusCode = statusCode
  }
}

/**
 * Read a raw upload body. The filename travels in the query string because a
 * multipart parser is a dependency the plugin does not otherwise need; the
 * browser sends the bytes as-is with the file's MIME type.
 */
async function readBinaryBody(req, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, `文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`)
    chunks.push(chunk)
  }
  if (chunks.length === 0) throw new HttpError(400, '请求体为空')
  return Buffer.concat(chunks)
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, '请求体过大')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new HttpError(400, '请求体不是合法 JSON')
  }
}

function decodeSegment(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function summarizeDoc(doc) {
  return {
    id: doc.id,
    title: doc.title,
    url: doc.url,
    siteName: doc.meta?.siteName ?? '',
    targetLang: doc.targetLang,
    status: doc.status,
    error: doc.error,
    progress: doc.progress ?? 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    truncated: doc.truncated === true,
    source: doc.meta?.source ?? (doc.url ? 'web' : 'paste'),
    stats: doc.stats,
  }
}

const HTML_CACHE_LIMIT = 2000
const htmlCache = new Map()

/**
 * Polling asks for the whole document every tick while translation runs. The
 * same source and translation blocks are rendered again and again; cache the
 * sanitized HTML by content hash so only changed blocks pay for marked +
 * sanitize-html.
 */
function renderCached(markdown, kind) {
  const key = `${kind}:${sha256(markdown)}`
  const cached = htmlCache.get(key)
  if (cached !== undefined) return cached
  const html = renderMarkdown(markdown)
  if (htmlCache.size >= HTML_CACHE_LIMIT) htmlCache.clear()
  htmlCache.set(key, html)
  return html
}

function decorateBlocks(blocks) {
  return blocks.map(block => ({
    ...block,
    originalHtml: renderCached(block.original, 'original'),
    translationHtml: block.translation ? renderCached(block.translation, 'translation') : '',
  }))
}

function decorateDoc(doc) {
  return { ...summarizeDoc(doc), meta: doc.meta, blocks: decorateBlocks(doc.blocks) }
}

async function serveStatic(res, webDir, rest) {
  const file = STATIC_FILES.get(rest)
  if (file === undefined) {
    writeError(res, 404, 'not found')
    return
  }
  const [name, contentType] = file
  try {
    const body = await readFile(join(webDir, name))
    res.writeHead(200, commonHeaders(contentType))
    res.end(body)
  } catch (error) {
    writeError(res, 500, `读取界面文件失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function handleApi(req, res, url, store) {
  await store.ready()
  const rest = url.pathname.slice(API_PREFIX.length)
  const segments = rest.split('/').filter(Boolean)
  const method = req.method ?? 'GET'

  if (segments.length === 0) {
    writeError(res, 404, 'not found')
    return
  }

  if (segments[0] === 'health' && segments.length === 1) {
    if (method !== 'GET') return writeError(res, 405, 'method not allowed')
    const stats = store.stats()
    return writeJson(res, 200, {
      ok: true,
      name: 'dsh-bilingual-reader',
      version: VERSION,
      dir: store.dir,
      ai: store.aiEnabled,
      engine: stats.engine,
      targetLang: store.config.targetLang,
      languages: TARGET_LANGUAGES,
      cache: stats.cache,
      glossary: stats.glossary,
      tokens: stats.tokens,
    })
  }

  if (segments[0] === 'stats' && segments.length === 1) {
    if (method !== 'GET') return writeError(res, 405, 'method not allowed')
    return writeJson(res, 200, { ok: true, ...store.stats() })
  }

  if (segments[0] === 'read' && segments.length === 1) {
    if (method !== 'POST') return writeError(res, 405, 'method not allowed')
    const body = await readJsonBody(req)
    if (typeof body.url !== 'string' || body.url.trim() === '') {
      return writeError(res, 400, '缺少 url')
    }
    try {
      const doc = await store.createDocFromUrl(body.url.trim(), { targetLang: body.targetLang })
      await store.startJob(doc)
      return writeJson(res, 200, { ok: true, doc: summarizeDoc(doc) })
    } catch (error) {
      return writeError(res, 400, error instanceof Error ? error.message : String(error))
    }
  }

  if (segments[0] === 'read-text' && segments.length === 1) {
    if (method !== 'POST') return writeError(res, 405, 'method not allowed')
    const body = await readJsonBody(req)
    if (typeof body.text !== 'string' || body.text.trim() === '') {
      return writeError(res, 400, '缺少 text')
    }
    const text = body.text.trim()
    if (text.length > store.config.maxTranslateChars) {
      return writeError(res, 400, `文本超过 ${store.config.maxTranslateChars} 字符上限`)
    }
    const firstLine = text.split(/\r?\n/).map(line => line.replace(/^#{1,6}\s+/, '').trim()).find(Boolean) ?? ''
    try {
      const doc = await store.createDoc({
        markdown: text,
        title: firstLine.slice(0, 120) || '粘贴的文本',
        url: '',
        meta: { siteName: '粘贴文本', charCount: text.length, source: 'paste' },
      }, { targetLang: body.targetLang })
      await store.startJob(doc)
      return writeJson(res, 200, { ok: true, doc: summarizeDoc(doc) })
    } catch (error) {
      return writeError(res, 400, error instanceof Error ? error.message : String(error))
    }
  }

  if (segments[0] === 'import' && segments.length === 1) {
    if (method !== 'POST') return writeError(res, 405, 'method not allowed')
    const filename = (url.searchParams.get('filename') ?? '').trim()
    if (filename === '') return writeError(res, 400, '缺少 filename')
    // The body must be the file's raw bytes. A multipart or JSON envelope
    // would otherwise be imported literally and then translated as garbage.
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
    if (contentType.startsWith('multipart/form-data') || contentType.startsWith('application/json')) {
      return writeError(res, 415, '请以原始字节上传文件（不要使用 multipart/form-data 或 JSON 包装）')
    }
    try {
      const data = await readBinaryBody(req, store.config.maxUploadBytes)
      const doc = await store.createDocFromFile({ filename, data }, {
        targetLang: url.searchParams.get('targetLang') ?? undefined,
      })
      await store.startJob(doc)
      return writeJson(res, 200, { ok: true, doc: summarizeDoc(doc) })
    } catch (error) {
      // Rejections from the importer carry 400; anything else (pdf.js or
      // mammoth throwing) is an internal failure and must not look like a
      // client mistake.
      const status = Number(error?.statusCode) >= 400 ? Number(error.statusCode) : 500
      return writeError(res, status, error instanceof Error ? error.message : String(error))
    }
  }

  // Plain-text translation for the in-conversation surfaces (selection, reply).
  // Unlike /translate it returns one string instead of a block document.
  if (segments[0] === 'translate-plain' && segments.length === 1) {
    if (method !== 'POST') return writeError(res, 405, 'method not allowed')
    const body = await readJsonBody(req)
    if (typeof body.text !== 'string' || body.text.trim() === '') {
      return writeError(res, 400, '缺少 text')
    }
    // The client aborts this request when the reply is cleared. Propagate the
    // disconnect so the outbound model call is cancelled instead of running
    // to completion and billing tokens nobody will see. Listen on the
    // response: the request stream's 'close' fires as soon as its body is
    // read, which would abort every request.
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.on('close', onClose)
    try {
      const result = await store.translatePlain(body.text, { targetLang: body.targetLang, signal: controller.signal })
      return writeJson(res, 200, {
        ok: true,
        text: result.text,
        cached: result.cached,
        warnings: result.warnings,
        glossaryTerms: result.glossary,
        tokens: result.usage ?? null,
      })
    } catch (error) {
      // A disconnected client has nothing to receive; do not try to answer.
      if (controller.signal.aborted) return
      return writeError(res, 400, error instanceof Error ? error.message : String(error))
    } finally {
      res.off('close', onClose)
    }
  }

  if (segments[0] === 'translate' && segments.length === 1) {
    if (method !== 'POST') return writeError(res, 405, 'method not allowed')
    const body = await readJsonBody(req)
    if (typeof body.text !== 'string' || body.text.trim() === '') {
      return writeError(res, 400, '缺少 text')
    }
    try {
      const doc = await store.translateText(body.text, { targetLang: body.targetLang })
      return writeJson(res, 200, {
        ok: true,
        doc: {
          title: '即时翻译',
          targetLang: doc.targetLang,
          status: doc.status,
          error: doc.error,
          progress: doc.progress,
          stats: doc.stats,
          blocks: decorateBlocks(doc.blocks),
        },
      })
    } catch (error) {
      return writeError(res, 400, error instanceof Error ? error.message : String(error))
    }
  }

  if (segments[0] === 'docs') {
    if (segments.length === 1 && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 30)
      return writeJson(res, 200, {
        ok: true,
        docs: await store.listDocs({ limit: Number.isFinite(limit) ? limit : 30 }),
      })
    }
    if (segments.length === 2) {
      const id = decodeSegment(segments[1])
      if (method === 'GET') {
        const doc = await store.getDoc(id)
        if (doc === null) return writeError(res, 404, '找不到文档')
        return writeJson(res, 200, { ok: true, doc: decorateDoc(doc) })
      }
      if (method === 'DELETE') {
        try {
          await store.deleteDoc(id)
          return writeJson(res, 200, { ok: true })
        } catch (error) {
          return writeError(res, 400, error instanceof Error ? error.message : String(error))
        }
      }
      return writeError(res, 405, 'method not allowed')
    }
    if (segments.length === 3 && method === 'POST' && segments[2] === 'retry') {
      const id = decodeSegment(segments[1])
      try {
        const doc = await store.retryDoc(id)
        return writeJson(res, 200, { ok: true, doc: summarizeDoc(doc) })
      } catch (error) {
        return writeError(res, error?.status ?? 400, error instanceof Error ? error.message : String(error))
      }
    }
    if (segments.length === 5 && method === 'POST' && segments[2] === 'blocks' && segments[4] === 'retry') {
      const id = decodeSegment(segments[1])
      const blockId = decodeSegment(segments[3])
      try {
        const doc = await store.retryBlock(id, blockId)
        return writeJson(res, 200, { ok: true, doc: summarizeDoc(doc) })
      } catch (error) {
        return writeError(res, error?.status ?? 400, error instanceof Error ? error.message : String(error))
      }
    }
    if (segments.length === 3 && method === 'GET' && segments[2] === 'export') {
      const id = decodeSegment(segments[1])
      try {
        const markdown = await store.exportMarkdown(id)
        res.writeHead(200, {
          ...commonHeaders('text/markdown; charset=utf-8'),
          'content-disposition': `attachment; filename="${id}.bilingual.md"`,
        })
        res.end(markdown)
      } catch (error) {
        writeError(res, 404, error instanceof Error ? error.message : String(error))
      }
      return
    }
  }

  if (segments[0] === 'glossary') {
    if (segments.length === 1) {
      if (method === 'GET') {
        return writeJson(res, 200, { ok: true, terms: store.glossary.list() })
      }
      if (method === 'POST') {
        const body = await readJsonBody(req)
        try {
          if (body.action === 'add') {
            store.glossary.add(body.source, body.target, body.note)
          } else if (body.action === 'remove') {
            store.glossary.remove(body.source)
          } else {
            return writeError(res, 400, 'action 只支持 add / remove')
          }
          await store.glossary.flush()
          return writeJson(res, 200, { ok: true, terms: store.glossary.list() })
        } catch (error) {
          return writeError(res, 400, error instanceof Error ? error.message : String(error))
        }
      }
      return writeError(res, 405, 'method not allowed')
    }
    if (segments.length === 2 && segments[1] === 'export' && method === 'GET') {
      res.writeHead(200, {
        ...commonHeaders('application/json; charset=utf-8'),
        'content-disposition': 'attachment; filename="dsh-bilingual-glossary.json"',
      })
      res.end(`${JSON.stringify({
        version: 1,
        exportedAt: new Date().toISOString(),
        terms: store.glossary.list(),
      }, null, 2)}\n`)
      return
    }
    if (segments.length === 2 && segments[1] === 'import' && method === 'POST') {
      const body = await readJsonBody(req)
      const terms = Array.isArray(body) ? body : body.terms
      if (!Array.isArray(terms)) return writeError(res, 400, '缺少 terms 数组')
      try {
        const result = store.glossary.importTerms(terms)
        await store.glossary.flush()
        return writeJson(res, 200, { ok: true, ...result })
      } catch (error) {
        return writeError(res, 400, error instanceof Error ? error.message : String(error))
      }
    }
    return writeError(res, 405, 'method not allowed')
  }

  writeError(res, 404, 'not found')
}

export function createRoutes({ store, webDir }) {
  return [{
    kind: 'prefix',
    path: PREFIX,
    handler: async (req, res) => {
      if (!isLoopbackRequest(req)) {
        writeError(res, 403, 'forbidden: loopback-only')
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')

      if (url.pathname === API_PREFIX || url.pathname.startsWith(`${API_PREFIX}/`)) {
        try {
          await handleApi(req, res, url, store)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const status = Number(error?.statusCode) >= 400 ? Number(error.statusCode) : 500
          writeError(res, status, message)
        }
        return
      }

      if (url.pathname === PREFIX) {
        res.writeHead(302, { location: `${PREFIX}/${url.search}` })
        res.end()
        return
      }

      const rest = url.pathname.slice(PREFIX.length) || '/'
      await serveStatic(res, webDir, rest)
    },
  }]
}
