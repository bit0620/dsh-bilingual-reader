import { buildBatchPrompt, chunkBlocks, parseBatchResponse, selectGlossary } from './prompt.js'
import { protectInline } from './protect.js'
import { translationWarnings } from './quality.js'
import { segmentMarkdown } from './segment.js'

function failureText(failure) {
  if (failure === undefined || failure === null) return 'unknown'
  if (typeof failure === 'string') return failure
  if (typeof failure.code === 'string') return failure.code
  if (typeof failure.kind === 'string') return failure.kind
  if (typeof failure.message === 'string') return failure.message
  return 'unknown'
}

function optionalService(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name)
    return ctx[name]
  } catch {
    return undefined
  }
}

/**
 * Build a one-shot completion function from the DSH services. Returns null when
 * the profile has no LLM or default-model service, so the plugin still mounts
 * without AI and the UI can explain what is missing.
 */
export function createCompletion(ctx) {
  const llm = optionalService(ctx, 'llm')
  const defaultModel = optionalService(ctx, 'agentDefaultModel')
  if (llm === undefined || llm === null || typeof llm.stream !== 'function') return null
  if (defaultModel === undefined || defaultModel === null || typeof defaultModel.currentSelection !== 'function') {
    return null
  }
  try {
    const selection = defaultModel.currentSelection()
    if (selection === null || selection === undefined || !selection.provider || !selection.model) return null
  } catch {
    return null
  }

  return async (prompt, options = {}) => {
    let selection
    try {
      selection = defaultModel.currentSelection()
    } catch (error) {
      throw new Error(`没有可用的默认模型：${error instanceof Error ? error.message : String(error)}`)
    }
    if (selection === null || selection === undefined || !selection.provider || !selection.model) {
      throw new Error('没有可用的默认模型')
    }

    let text = ''
    let failure = null
    let truncated = false
    let usage
    let stream
    try {
      stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(options.system === undefined ? {} : { system: options.system }),
        messages: [{
          role: 'user',
          content: [{ type: 'text', text: String(prompt) }],
        }],
        maxTokens: options.maxTokens ?? 2_000,
        temperature: options.temperature ?? 0.1,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') text += chunk.text
        // Providers report usage on its own chunk; keep the last one because a
        // retried step can report twice and the final count is authoritative.
        if (chunk.type === 'usage') usage = chunk.usage
        if (chunk.type === 'finish') {
          if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') {
            failure = chunk.reason.failure ?? chunk.reason
          }
          // A cut-off answer parses as malformed JSON or as a partial string;
          // neither may be shown or cached as a translation.
          if (chunk.reason?.kind === 'max-tokens') truncated = true
          break
        }
      }
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('模型调用已取消')
      throw new Error(`模型调用失败：${failureText(error)}`)
    }
    if (failure !== null) throw new Error(`模型调用失败：${failureText(failure)}`)
    if (text.trim() === '') throw new Error('模型没有返回内容')
    if (truncated) throw new Error('模型输出被截断（达到 max_tokens 上限）')
    return {
      text: text.trim(),
      provider: selection.provider,
      model: selection.model,
      ...(usage === undefined ? {} : { usage }),
    }
  }
}

function headingPrefix(text) {
  const match = /^(#{1,6})\s+/.exec(String(text ?? ''))
  return match === null ? '' : `${match[1]} `
}

function ensureHeadingPrefix(original, translation) {
  const prefix = headingPrefix(original)
  if (prefix === '') return translation
  const trimmed = String(translation ?? '').trim()
  if (trimmed.startsWith(prefix)) return trimmed
  return `${prefix}${trimmed.replace(/^#{1,6}\s+/, '')}`
}

function estimateMaxTokens(chars) {
  return Math.min(8_000, Math.max(1_024, Math.ceil(chars * 1.6)))
}

function snippet(text, max = 180) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? value.slice(0, max) : value
}

export class Translator {
  constructor({ config, cache, glossary, complete = null, onUsage = null }) {
    this.config = config
    this.cache = cache
    this.glossary = glossary
    this.complete = complete
    this.onUsage = onUsage
  }

  /**
   * Fold one completion's provider usage into the store-wide tally. A provider
   * that reports nothing (some local servers) leaves the counters untouched
   * instead of inventing numbers.
   */
  reportUsage(usage) {
    if (usage === null || typeof usage !== 'object') return
    const input = Number(usage.inputTokens) || 0
    const output = Number(usage.outputTokens) || 0
    if (input === 0 && output === 0) return
    this.onUsage?.({ inputTokens: input, outputTokens: output, totalTokens: Number(usage.totalTokens) || input + output })
  }

  /** Same tally, but also stamped onto the document's own stats. */
  recordUsage(doc, usage) {
    if (usage === null || typeof usage !== 'object') return
    const input = Number(usage.inputTokens) || 0
    const output = Number(usage.outputTokens) || 0
    if (input === 0 && output === 0) return
    const tokens = doc.stats.tokens ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 }
    tokens.inputTokens += input
    tokens.outputTokens += output
    tokens.totalTokens += Number(usage.totalTokens) || input + output
    tokens.calls += 1
    doc.stats.tokens = tokens
    this.reportUsage(usage)
  }

  get enabled() {
    return typeof this.complete === 'function'
  }

  contextFor(doc, blocks) {
    const first = blocks[0]
    const last = blocks[blocks.length - 1]
    const firstIndex = first === undefined ? -1 : doc.blocks.findIndex(block => block.id === first.id)
    const lastIndex = last === undefined ? -1 : doc.blocks.findIndex(block => block.id === last.id)
    const before = firstIndex > 0 ? doc.blocks[firstIndex - 1]?.original : ''
    const after = lastIndex >= 0 && lastIndex < doc.blocks.length - 1 ? doc.blocks[lastIndex + 1]?.original : ''
    return {
      title: doc.title ?? '',
      before: snippet(before),
      after: snippet(after),
    }
  }

  refreshStats(doc) {
    const translatable = doc.blocks.filter(block => block.translatable)
    const done = translatable.filter(block => block.status === 'done' || block.status === 'cached').length
    const cached = translatable.filter(block => block.status === 'cached').length
    const failed = translatable.filter(block => block.status === 'failed').length
    const pending = translatable.filter(block => block.status === 'pending').length
    doc.stats = {
      ...(doc.stats ?? {}),
      blocks: doc.blocks.length,
      translatable: translatable.length,
      done,
      cached,
      failed,
      pending,
      chars: translatable.reduce((sum, block) => sum + block.original.length, 0),
      translatedChars: translatable.reduce((sum, block) => sum + (block.translation?.length ?? 0), 0),
      // Cache hit rate counts only the blocks this run had to decide on, so a
      // retry of two failed blocks does not dilute an otherwise warm document.
      cacheHitRate: (() => {
        const decided = done
        return decided === 0 ? 0 : cached / decided
      })(),
    }
    doc.progress = translatable.length === 0 ? 1 : done / translatable.length
    return doc
  }

  async translateDoc(doc, options = {}) {
    if (!this.enabled) {
      doc.status = 'failed'
      doc.error = '没有可用的默认模型；请先在 DSH 里配置模型或登录'
      return doc
    }
    doc.status = 'running'
    doc.error = ''
    doc.stats = {
      requests: 0,
      cacheHits: 0,
      tokens: { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 },
      ...(doc.stats ?? {}),
    }

    const translatable = doc.blocks.filter(block => block.translatable)
    const misses = []
    const glossaryTerms = this.glossary.list()
    const glossaryHash = this.glossary.hash()

    for (const block of translatable) {
      if (block.status === 'done' || block.status === 'cached') continue
      const key = this.cache.key(block.original, doc.targetLang, glossaryHash)
      if (block.force !== true) {
        const protection = protectInline(block.original)
        const hit = this.cache.get(key, translation => protection.values.every(value => translation.includes(value)))
        if (hit !== null) {
          // Repair on the way out as well as on the way in: a selection
          // translation of the same text shares this cache key.
          const text = ensureHeadingPrefix(block.original, hit).trim()
          block.translation = text
          block.status = 'cached'
          block.error = ''
          block.warning = translationWarnings({
            original: block.original,
            translation: text,
            glossary: selectGlossary(glossaryTerms, block.original),
          }).join('；')
          doc.stats.cacheHits += 1
          continue
        }
      }
      block.force = false
      block.status = 'pending'
      block.error = ''
      misses.push(block)
    }

    this.refreshStats(doc)
    await options.onProgress?.(doc)

    const batches = chunkBlocks(misses, {
      maxBlocks: this.config.batchBlocks,
      maxChars: this.config.batchChars,
    })
    const concurrency = Math.min(4, Math.max(1, Number(this.config.concurrency) || 1))
    let nextBatch = 0
    const worker = async () => {
      while (true) {
        if (options.signal?.aborted) throw new Error('翻译已取消')
        const index = nextBatch
        nextBatch += 1
        if (index >= batches.length) return
        await this.translateBatch(doc, batches[index], { glossaryTerms, glossaryHash, signal: options.signal })
        this.refreshStats(doc)
        await options.onProgress?.(doc)
      }
    }
    const settled = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, batches.length) }, () => worker()),
    )
    const failure = settled.find(result => result.status === 'rejected')
    if (failure !== undefined) throw failure.reason

    this.refreshStats(doc)
    if (doc.stats.translatable === 0) doc.status = 'done'
    else if (doc.stats.failed > 0) doc.status = doc.stats.done > 0 ? 'partial' : 'failed'
    else doc.status = 'done'
    if (doc.stats.failed > 0) {
      doc.error = `${doc.stats.failed} 个段落翻译失败，可在界面里重试`
    }
    await this.cache.flush()
    return doc
  }

  async translateBatch(doc, blocks, context = {}) {
    const protectedBlocks = blocks.map(block => ({ block, protection: protectInline(block.original) }))
    const batchText = protectedBlocks.map(item => item.protection.text).join('\n')
    const terms = selectGlossary(context.glossaryTerms ?? [], batchText)
    const prompt = buildBatchPrompt({
      blocks: protectedBlocks.map(item => ({ text: item.protection.text })),
      targetLang: doc.targetLang,
      glossary: terms,
      context: this.contextFor(doc, blocks),
    })

    let translations = null
    try {
      doc.stats.requests += 1
      const result = await this.complete(prompt.user, {
        system: prompt.system,
        maxTokens: estimateMaxTokens(batchText.length),
        signal: context.signal,
      })
      this.recordUsage(doc, result.usage)
      translations = parseBatchResponse(result.text, protectedBlocks.length)
    } catch (error) {
      if (context.signal?.aborted) throw error
      translations = null
    }

    if (translations === null) {
      for (const item of protectedBlocks) {
        await this.translateSingle(doc, item, context)
      }
      return
    }

    for (let index = 0; index < protectedBlocks.length; index += 1) {
      const item = protectedBlocks[index]
      const value = translations[index]
      if (typeof value !== 'string' || value.trim() === '') {
        await this.translateSingle(doc, item, context)
        continue
      }
      let restored = item.protection.restore(value)
      if (restored.missing.length > 0) {
        const retried = await this.translateSingle(doc, item, context, { retryOnly: true })
        if (retried) continue
        restored = item.protection.restore(value)
        this.finishBlock(
          doc,
          item.block,
          restored.text,
          context.glossaryHash,
          `模型丢失了保护片段：${restored.missing.length}`,
          terms,
          true,
        )
        continue
      }
      this.finishBlock(doc, item.block, restored.text, context.glossaryHash, '', terms)
    }
  }

  async translateSingle(doc, item, context = {}, options = {}) {
    const terms = selectGlossary(context.glossaryTerms ?? [], item.protection.text)
    const prompt = buildBatchPrompt({
      blocks: [{ text: item.protection.text }],
      targetLang: doc.targetLang,
      glossary: terms,
      context: this.contextFor(doc, [item.block]),
    })
    try {
      doc.stats.requests += 1
      const result = await this.complete(prompt.user, {
        system: prompt.system,
        maxTokens: estimateMaxTokens(item.protection.text.length),
        signal: context.signal,
      })
      this.recordUsage(doc, result.usage)
      const values = parseBatchResponse(result.text, 1)
      const restored = item.protection.restore(values[0] ?? '')
      if (restored.text.trim() === '') throw new Error('译文为空')
      this.finishBlock(
        doc,
        item.block,
        restored.text,
        context.glossaryHash,
        restored.missing.length > 0 ? `模型丢失了保护片段：${restored.missing.length}` : '',
        terms,
        restored.missing.length > 0,
      )
      return true
    } catch (error) {
      if (context.signal?.aborted) throw error
      if (options.retryOnly) return false
      item.block.status = 'failed'
      item.block.error = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  finishBlock(doc, block, translation, glossaryHash = this.glossary.hash(), warning = '', glossary = [], degraded = false) {
    const text = ensureHeadingPrefix(block.original, translation).trim()
    if (text === '') {
      block.status = 'failed'
      block.error = '译文为空'
      return
    }
    block.translation = text
    block.status = 'done'
    block.error = ''
    const quality = translationWarnings({ original: block.original, translation: text, glossary })
    block.warning = [...new Set([warning, ...quality].filter(Boolean))].join('；')
    // A degraded translation (model dropped a protected fragment) is shown
    // with a warning but never cached: otherwise one bad model response would
    // be silently reused by every later document.
    if (!degraded) {
      const key = this.cache.key(block.original, doc.targetLang, glossaryHash)
      this.cache.set(key, text)
    }
  }

  /**
   * Translate one plain selection without markdown segmentation. Selection
   * translation returns a single string, so splitting it into blocks would
   * only cost extra requests and reorder the answer.
   */
  async translatePlain(text, options = {}) {
    const value = String(text ?? '').trim()
    if (value === '') throw new Error('没有选中文本')
    if (!this.enabled) throw new Error('没有可用的翻译模型；请先在 DSH 里配置模型或登录')
    const targetLang = options.targetLang ?? this.config.targetLang
    const protection = protectInline(value)
    const glossaryTerms = this.glossary.list()
    const terms = selectGlossary(glossaryTerms, value)
    const key = this.cache.key(value, targetLang, this.glossary.hash())
    const hit = this.cache.get(key, translation => protection.values.every(fragment => translation.includes(fragment)))
    if (hit !== null) {
      return {
        text: ensureHeadingPrefix(value, hit).trim(),
        cached: true,
        usage: undefined,
        warnings: [],
        glossary: terms.length,
      }
    }
    const prompt = buildBatchPrompt({
      blocks: [{ text: protection.text }],
      targetLang,
      glossary: terms,
    })
    const result = await this.complete(prompt.user, {
      system: prompt.system,
      maxTokens: estimateMaxTokens(protection.text.length),
      signal: options.signal,
    })
    // Selections have no document, but their tokens still belong in the panel.
    this.reportUsage(result.usage)
    const values = parseBatchResponse(result.text, 1)
    const restored = protection.restore(values[0] ?? '')
    if (restored.text.trim() === '') throw new Error('模型返回了空译文')
    // A dropped placeholder means a link, code span or formula vanished; do
    // not cache it, because the same selection would silently stay broken.
    // The cache key is shared with document blocks, which need the heading
    // prefix kept; repair before storing so one path cannot poison the other.
    const repaired = ensureHeadingPrefix(value, restored.text).trim()
    const warnings = translationWarnings({ original: value, translation: repaired, glossary: terms })
    if (restored.missing.length > 0) warnings.push(`模型丢失了保护片段：${restored.missing.length}`)
    else this.cache.set(key, repaired)
    return {
      text: repaired,
      cached: false,
      usage: result.usage,
      warnings,
      glossary: terms.length,
    }
  }

  async translateText(text, options = {}) {
    const targetLang = options.targetLang ?? this.config.targetLang
    const { blocks } = segmentMarkdown(String(text ?? ''), { maxBlocks: this.config.maxBlocks })
    const doc = {
      id: 'adhoc',
      title: options.title ?? '',
      url: '',
      targetLang,
      createdAt: new Date().toISOString(),
      status: 'pending',
      error: '',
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
      stats: { requests: 0, cacheHits: 0, tokens: { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 } },
      progress: 0,
    }
    await this.translateDoc(doc, { signal: options.signal })
    return doc
  }
}
