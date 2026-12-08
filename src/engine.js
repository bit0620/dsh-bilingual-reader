/**
 * Translation engine selection.
 *
 * The whole plugin talks to the model through one function shape:
 *   complete(prompt, { system, maxTokens, temperature, signal }) -> { text, usage? }
 *
 * Two engines implement it:
 *  - `dsh`    the profile's default model through `ctx.llm` (zero configuration)
 *  - `openai` any OpenAI-compatible `/chat/completions` endpoint, which covers
 *             Ollama (`http://127.0.0.1:11434/v1`), LM Studio, vLLM and hosted
 *             providers. Local-first users pick this and never touch DSH config.
 */
import { createCompletion } from './translator.js'

const SYSTEM_FALLBACK = 'You are a precise translator.'

/**
 * A batch request is up to 6 blocks / 3500 characters, and a local model can
 * take far longer than the page-fetch timeout to answer one. Use a separate,
 * generous ceiling instead of `config.timeoutMs`.
 */
const MODEL_TIMEOUT_MS = 120_000

function normalizeUsage(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const input = Number(usage.prompt_tokens ?? usage.inputTokens)
  const output = Number(usage.completion_tokens ?? usage.outputTokens)
  if (!Number.isFinite(input) && !Number.isFinite(output)) return undefined
  const total = Number(usage.total_tokens ?? usage.totalTokens)
  return {
    inputTokens: Number.isFinite(input) ? input : 0,
    outputTokens: Number.isFinite(output) ? output : 0,
    ...(Number.isFinite(total) ? { totalTokens: total } : {}),
    ...(Number.isFinite(Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cacheReadTokens))
      ? { cacheReadTokens: Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cacheReadTokens) }
      : {}),
  }
}

function joinUrl(baseUrl, path) {
  return `${String(baseUrl).replace(/\/+$/, '')}${path}`
}

/**
 * Build the OpenAI-compatible completion function. Non-streaming: the plugin
 * translates block batches and needs the whole JSON answer before parsing, so
 * a stream would only add reassembly work.
 */
function createOpenAICompletion(config) {
  const engine = config.engine
  return async (prompt, options = {}) => {
    // A job cancelled before it reached this call must not spend a request.
    if (options.signal?.aborted === true) throw new Error('模型调用已取消')
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, config.modelTimeoutMs ?? MODEL_TIMEOUT_MS)
    const onAbort = () => { controller.abort() }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(joinUrl(engine.baseUrl, '/chat/completions'), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(engine.apiKey === '' ? {} : { authorization: `Bearer ${engine.apiKey}` }),
        },
        body: JSON.stringify({
          model: engine.model,
          messages: [
            { role: 'system', content: String(options.system ?? SYSTEM_FALLBACK) },
            { role: 'user', content: String(prompt) },
          ],
          temperature: options.temperature ?? 0.1,
          max_tokens: options.maxTokens ?? 2_000,
          stream: false,
        }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`HTTP ${response.status}${detail === '' ? '' : `：${detail.slice(0, 200)}`}`)
      }
      const data = await response.json()
      const text = data?.choices?.[0]?.message?.content
      if (typeof text !== 'string' || text.trim() === '') throw new Error('模型没有返回内容')
      // Same rule as the DSH stream: a length-limited answer is incomplete and
      // must not be parsed or cached as a translation.
      if (data?.choices?.[0]?.finish_reason === 'length') throw new Error('模型输出被截断（达到 max_tokens 上限）')
      return {
        text: text.trim(),
        provider: 'openai-compatible',
        model: engine.model,
        usage: normalizeUsage(data?.usage),
      }
    } catch (error) {
      if (controller.signal.aborted && options.signal?.aborted !== true) throw new Error('模型调用超时')
      if (controller.signal.aborted) throw new Error('模型调用已取消')
      throw new Error(`模型调用失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener?.('abort', onAbort)
    }
  }
}

/**
 * Resolve the configured engine. Returns `{ complete, describe }`; `complete`
 * is null when no engine is usable, so the panel still mounts and can explain
 * what is missing.
 */
export function createEngine(ctx, config) {
  if (config.engine.kind === 'openai') {
    const describe = () => ({
      kind: 'openai',
      available: true,
      model: config.engine.model,
      baseUrl: config.engine.baseUrl,
    })
    if (config.engine.baseUrl === '' || config.engine.model === '') {
      return { complete: null, describe: () => ({ ...describe(), available: false, error: '缺少 baseURL 或 model' }) }
    }
    return { complete: createOpenAICompletion(config), describe }
  }

  const complete = createCompletion(ctx)
  return {
    complete,
    describe: () => (complete === null
      ? { kind: 'dsh', available: false, error: '没有可用的默认模型' }
      : { kind: 'dsh', available: true }),
  }
}
