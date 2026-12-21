import fs from 'node:fs/promises'
import { join } from 'node:path'
import { TranslationCache } from './cache.js'
import { normalizeTargetLang, targetLanguageName } from './config.js'
import { parseArticle } from './extract.js'
import { fetchHtml } from './fetch.js'
import { Glossary } from './glossary.js'
import { importDocument } from './import.js'
import { bilingualMarkdown, segmentMarkdown } from './segment.js'
import { Translator } from './translator.js'
import { nowIso, readJson, sha256, writeJsonAtomic, writeTextAtomic } from './util.js'

const TERMINAL = new Set(['done', 'partial', 'failed', 'interrupted'])
const ID_PATTERN = /^[a-z0-9-]+$/i

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export class BilingualStore {
  constructor(config, { complete = null, engine = null } = {}) {
    this.config = config
    this.dir = config.dir
    this.engine = engine
    this.docsDir = join(config.dir, 'docs')
    this.cache = new TranslationCache({ file: join(config.dir, 'cache.json'), limit: config.cacheLimit })
    this.glossary = new Glossary({ file: join(config.dir, 'glossary.json'), limit: config.glossaryLimit })
    this.tokens = { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 }
    this.translator = new Translator({
      config,
      cache: this.cache,
      glossary: this.glossary,
      complete,
      onUsage: usage => {
        this.tokens.inputTokens += usage.inputTokens
        this.tokens.outputTokens += usage.outputTokens
        this.tokens.totalTokens += usage.totalTokens
        this.tokens.calls += 1
      },
    })
    this.jobs = new Map()
    this.saveQueue = Promise.resolve()
    this.loaded = false
    this.readyPromise = null
  }

  get aiEnabled() {
    return this.translator.enabled
  }

  docDir(id) {
    if (!ID_PATTERN.test(String(id ?? ''))) throw new Error('无效的文档 id')
    return join(this.docsDir, String(id))
  }

  docFile(id) {
    return join(this.docDir(id), 'doc.json')
  }

  async ready() {
    if (this.loaded) return
    if (this.readyPromise !== null) return this.readyPromise
    this.readyPromise = (async () => {
      await fs.mkdir(this.docsDir, { recursive: true })
      await this.cache.ready()
      await this.glossary.ready()
      await this.recover()
      this.loaded = true
    })().catch(error => {
      this.readyPromise = null
      throw error
    })
    return this.readyPromise
  }

  async recover() {
    let entries = []
    try {
      entries = await fs.readdir(this.docsDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const doc = await this.getDoc(entry.name)
      if (doc !== null && (doc.status === 'running' || doc.status === 'pending')) {
        const wasRunning = doc.status === 'running'
        doc.status = 'interrupted'
        doc.error = wasRunning
          ? '进程重启，翻译已中断；可以在界面里重试'
          : '任务未开始，进程重启后已中断；可以在界面里重试'
        await this.saveDoc(doc)
      }
    }
  }

  async createDocFromUrl(url, options = {}) {
    await this.ready()
    const targetLang = normalizeTargetLang(options.targetLang, this.config.targetLang)
    const fetched = await fetchHtml(url, this.config, { signal: options.signal })
    const article = parseArticle(fetched.html, {
      url: fetched.finalUrl,
      maxMarkdownChars: this.config.maxMarkdownChars,
    })
    if (article.ok !== true) throw new Error(article.reason)
    return this.createDoc({
      markdown: article.markdown,
      title: article.title,
      url: fetched.finalUrl,
      meta: {
        siteName: article.siteName,
        byline: article.byline,
        published: article.published,
        lang: article.lang,
        excerpt: article.excerpt,
        wordCount: article.wordCount,
        charCount: article.charCount,
        canonicalUrl: article.canonicalUrl,
        requestedUrl: url,
        fetchedAt: nowIso(),
        httpStatus: fetched.status,
        charset: fetched.charset,
        bytes: fetched.bytes,
        contentType: fetched.contentType,
      },
    }, { targetLang })
  }

  /**
   * Import an uploaded PDF/DOCX/PPTX/EPUB/Markdown file into a bilingual document.
   * @param {{ filename: string, data: Uint8Array }} upload
   * @param {{ targetLang?: string }} options
   */
  async createDocFromFile({ filename, data }, options = {}) {
    await this.ready()
    const imported = await importDocument({ filename, data })
    const markdown = imported.markdown.length > this.config.maxMarkdownChars
      ? `${imported.markdown.slice(0, this.config.maxMarkdownChars)}\n\n> 内容过长，已截断。`
      : imported.markdown
    const truncated = imported.markdown.length > this.config.maxMarkdownChars
    return this.createDoc({
      markdown,
      title: imported.title || filename,
      url: '',
      meta: {
        ...(imported.meta ?? {}),
        filename,
        bytes: data.length ?? data.byteLength ?? 0,
        charCount: markdown.length,
        truncated,
      },
    }, { targetLang: options.targetLang })
  }

  async createDoc({ markdown, title, url = '', meta = {} }, options = {}) {
    await this.ready()
    const targetLang = normalizeTargetLang(options.targetLang, this.config.targetLang)
    const { blocks, truncated } = segmentMarkdown(markdown, { maxBlocks: this.config.maxBlocks })
    if (blocks.length === 0) throw new Error('正文为空，无法创建双语文档')
    const id = sha256(`${url}\u0000${title}\u0000${Date.now()}\u0000${Math.random()}`).slice(0, 12)
    const translatable = blocks.filter(block => block.translatable).length
    const doc = {
      schemaVersion: 1,
      id,
      title: title || '未命名文章',
      url,
      targetLang,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      status: 'pending',
      error: '',
      progress: 0,
      truncated: Boolean(truncated || meta.truncated),
      meta: { ...meta },
      stats: {
        requests: 0,
        cacheHits: 0,
        blocks: blocks.length,
        translatable,
        done: 0,
        cached: 0,
        failed: 0,
        pending: translatable,
        chars: markdown.length,
        translatedChars: 0,
      },
      blocks: blocks.map((block, index) => ({
        id: index,
        type: block.type,
        original: block.original,
        translatable: block.translatable,
        translation: '',
        status: block.translatable ? 'pending' : 'skipped',
        warning: '',
        error: '',
      })),
    }
    await writeTextAtomic(join(this.docDir(id), 'article.md'), markdown)
    await this.saveDoc(doc)
    return doc
  }

  /**
   * Serialize writes for the same store. Parallel translation batches finish at
   * different times; without a queue an older snapshot could rename over a
   * newer one and briefly hide finished blocks from the UI.
   */
  saveDoc(doc) {
    doc.updatedAt = nowIso()
    const file = this.docFile(doc.id)
    const write = this.saveQueue.then(() => writeJsonAtomic(file, doc))
    this.saveQueue = write.catch(() => {})
    return write
  }

  async getDoc(id) {
    try {
      const doc = await readJson(this.docFile(id), null)
      if (doc === null || typeof doc !== 'object' || !Array.isArray(doc.blocks)) return null
      return doc
    } catch {
      return null
    }
  }

  async listDocs(options = {}) {
    await this.ready()
    const limit = options.limit ?? 30
    let entries = []
    try {
      entries = await fs.readdir(this.docsDir, { withFileTypes: true })
    } catch {
      return []
    }
    const docs = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const doc = await this.getDoc(entry.name)
      if (doc === null) continue
      docs.push({
        id: doc.id,
        title: doc.title,
        url: doc.url,
        siteName: doc.meta?.siteName ?? '',
        targetLang: doc.targetLang,
        status: doc.status,
        progress: doc.progress ?? 0,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        stats: doc.stats,
      })
    }
    docs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return docs.slice(0, limit)
  }

  async deleteDoc(id) {
    const dir = this.docDir(id)
    const job = this.jobs.get(id)
    if (job !== undefined) {
      // Stop the job before removing its directory. Otherwise an in-flight
      // saveDoc can recreate the directory after deletion.
      job.cancelled = true
      job.controller.abort()
      await job.promise.catch(() => {})
    }
    this.jobs.delete(id)
    await fs.rm(dir, { recursive: true, force: true })
  }

  /**
   * Start a translation in the background. Returns the doc immediately; callers
   * can poll with waitForJob or re-read getDoc. The job is kept in memory only;
   * a restart marks the doc interrupted during recover().
   */
  async startJob(idOrDoc) {
    const doc = typeof idOrDoc === 'string' ? await this.getDoc(idOrDoc) : idOrDoc
    if (doc === null || doc === undefined) throw new Error('找不到文档')
    if (doc.status === 'done') return doc
    if (this.jobs.has(doc.id)) return doc

    const job = {
      startedAt: nowIso(),
      cancelled: false,
      controller: new AbortController(),
      promise: null,
    }
    job.promise = (async () => {
      try {
        try {
          await this.translator.translateDoc(doc, {
            signal: job.controller.signal,
            onProgress: async current => {
              if (!job.cancelled) await this.saveDoc(current)
            },
          })
        } catch (error) {
          if (!job.cancelled) {
            doc.status = 'failed'
            doc.error = error instanceof Error ? error.message : String(error)
          }
        }
        if (!job.cancelled) {
          this.translator.refreshStats(doc)
          await this.saveDoc(doc)
        }
      } finally {
        if (this.jobs.get(doc.id) === job) this.jobs.delete(doc.id)
      }
    })().catch(() => {})
    this.jobs.set(doc.id, job)
    return doc
  }

  async waitForJob(id, options = {}) {
    const timeoutMs = options.timeoutMs ?? 120_000
    const intervalMs = options.intervalMs ?? 300
    const deadline = Date.now() + timeoutMs
    let doc = await this.getDoc(id)
    if (doc === null) throw new Error('找不到文档')
    while (!TERMINAL.has(doc.status) && Date.now() < deadline) {
      await sleep(intervalMs)
      doc = await this.getDoc(id)
      if (doc === null) throw new Error('文档已被删除')
    }
    return doc
  }

  assertNoActiveJob(id) {
    if (!this.jobs.has(id)) return
    const error = new Error('文档正在翻译中，请等待当前任务结束')
    error.status = 409
    throw error
  }

  async retryDoc(id) {
    const doc = await this.getDoc(id)
    if (doc === null) throw new Error('找不到文档')
    this.assertNoActiveJob(id)
    for (const block of doc.blocks) {
      if (block.translatable && block.status !== 'done' && block.status !== 'cached') {
        block.status = 'pending'
        block.error = ''
        block.warning = ''
      }
    }
    doc.status = 'pending'
    doc.error = ''
    this.translator.refreshStats(doc)
    await this.saveDoc(doc)
    await this.startJob(doc)
    return doc
  }

  async retryBlock(id, blockId) {
    const doc = await this.getDoc(id)
    if (doc === null) throw new Error('找不到文档')
    this.assertNoActiveJob(id)
    const block = doc.blocks.find(item => String(item.id) === String(blockId))
    if (block === undefined) throw new Error('找不到段落')
    if (!block.translatable) throw new Error('该段落不需要翻译')
    block.status = 'pending'
    block.translation = ''
    block.error = ''
    block.warning = ''
    block.force = true
    doc.status = 'pending'
    doc.error = ''
    this.translator.refreshStats(doc)
    await this.saveDoc(doc)
    await this.startJob(doc)
    return doc
  }

  async exportMarkdown(id) {
    const doc = await this.getDoc(id)
    if (doc === null) throw new Error('找不到文档')
    const lines = [
      `# ${doc.title}`,
      '',
      `> 原文：${doc.url || '（本地文本）'}`,
      `> 目标语言：${targetLanguageName(doc.targetLang)}`,
      `> 生成时间：${nowIso()}`,
      '',
      '---',
      '',
      bilingualMarkdown(doc.blocks),
      '',
    ]
    return lines.join('\n')
  }

  async translateText(text, options = {}) {
    await this.ready()
    const value = String(text ?? '')
    if (value.length > this.config.maxTranslateChars) {
      throw new Error(`文本超过 ${this.config.maxTranslateChars} 字符上限`)
    }
    return this.translator.translateText(value, {
      targetLang: normalizeTargetLang(options.targetLang, this.config.targetLang),
      title: options.title,
      signal: options.signal,
    })
  }

  stats() {
    return {
      jobs: this.jobs.size,
      cache: this.cache.stats(),
      glossary: this.glossary.list().length,
      tokens: { ...this.tokens },
      engine: this.engine?.describe?.() ?? null,
    }
  }

  /**
   * Translate one selection for the in-conversation surfaces. Plain text, no
   * markdown segmentation, no document created; the cache still applies.
   */
  async translatePlain(text, options = {}) {
    await this.ready()
    const value = String(text ?? '')
    if (value.length > this.config.maxTranslateChars) {
      throw new Error(`选中文本超过 ${this.config.maxTranslateChars} 字符上限`)
    }
    const result = await this.translator.translatePlain(value, {
      targetLang: normalizeTargetLang(options.targetLang, this.config.targetLang),
      signal: options.signal,
    })
    await this.cache.flush()
    return result
  }
}
