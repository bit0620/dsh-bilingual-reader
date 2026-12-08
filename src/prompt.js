import { targetLanguageName } from './config.js'
import { mentionsTerm } from './terms.js'
import { sha256 } from './util.js'

const MAX_GLOSSARY_TERMS = 40

export function glossaryHash(terms = []) {
  return sha256(terms
    .map(term => `${term.source}\u0000${term.target}`)
    .sort()
    .join('\n'))
}

export function selectGlossary(terms, text) {
  return terms
    .filter(term => mentionsTerm(text, term.source))
    .slice(0, MAX_GLOSSARY_TERMS)
}

export function chunkBlocks(blocks, options = {}) {
  const maxBlocks = options.maxBlocks ?? 6
  const maxChars = options.maxChars ?? 3_500
  const batches = []
  let current = []
  let chars = 0

  for (const block of blocks) {
    const length = String(block.text ?? block.original ?? '').length
    if (current.length > 0 && (current.length >= maxBlocks || chars + length > maxChars)) {
      batches.push(current)
      current = []
      chars = 0
    }
    current.push(block)
    chars += length
  }
  if (current.length > 0) batches.push(current)
  return batches
}

export function buildBatchPrompt({ blocks, targetLang, glossary = [], context = {} }) {
  const language = targetLanguageName(targetLang)
  const glossaryText = glossary.length === 0
    ? ''
    : glossary.map(term => `${term.source} => ${term.target}`).join('\n')
  let system = [
    `You are a precise translator. Translate every block into ${language}.`,
    'Preserve Markdown structure exactly: headings, list markers, blockquotes, table pipes, fenced code blocks, inline code, links, URLs, LaTeX and placeholder tokens such as ⟦0⟧.',
    'Never translate code, URLs, LaTeX or placeholder tokens. Never merge or split blocks.',
    'Translate only the prose. Do not add explanations, notes or commentary.',
    'Return only JSON: {"translations":["...", "..."]} with exactly one string per input block, in the same order.',
  ].join(' ')
  if (glossaryText !== '') {
    system += ` Terminology (source => target), use the target consistently:\n${glossaryText}`
  }

  const payload = {
    targetLanguage: language,
    title: context.title ?? '',
    contextBefore: context.before ?? '',
    contextAfter: context.after ?? '',
    glossary,
    blocks: blocks.map(block => String(block.text ?? block.original ?? '')),
  }
  return { system, user: JSON.stringify(payload) }
}

function extractJson(raw) {
  const cleaned = String(raw ?? '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const arrayStart = cleaned.indexOf('[')
    const arrayEnd = cleaned.lastIndexOf(']')
    if (arrayStart !== -1 && arrayEnd > arrayStart) {
      try { return JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1)) } catch { /* fall through */ }
    }
    const objectStart = cleaned.indexOf('{')
    const objectEnd = cleaned.lastIndexOf('}')
    if (objectStart !== -1 && objectEnd > objectStart) {
      try { return JSON.parse(cleaned.slice(objectStart, objectEnd + 1)) } catch { /* fall through */ }
    }
    return null
  }
}

function toStringArray(value) {
  if (!Array.isArray(value)) return null
  return value.map(item => {
    if (typeof item === 'string') return item
    if (item !== null && typeof item === 'object') {
      if (typeof item.translation === 'string') return item.translation
      if (typeof item.text === 'string') return item.text
    }
    return null
  })
}

/**
 * Accept a JSON array, {"translations":[...]}, or {"blocks":[...]}; tolerate
 * fenced output and surrounding prose. Missing entries are returned as null so
 * the caller can retry only those blocks.
 */
export function parseBatchResponse(raw, expectedCount) {
  const parsed = extractJson(raw)
  let values = null
  if (Array.isArray(parsed)) values = toStringArray(parsed)
  else if (parsed !== null && typeof parsed === 'object') {
    values = toStringArray(parsed.translations) ?? toStringArray(parsed.blocks)
  }
  if (values === null) {
    if (expectedCount === 1) {
      // A single translation may legitimately come back under another key;
      // unwrap its value rather than caching the JSON envelope.
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.translation === 'string' && parsed.translation.trim() !== '') {
        return [parsed.translation]
      }
      // Only bare prose may be used verbatim. JSON-shaped output that failed
      // to parse is truncated or garbled; returning it would display and
      // cache the raw envelope.
      const plain = String(raw ?? '').trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '').trim()
      if (plain !== '' && !/^[[{]/.test(plain)) return [plain]
    }
    throw new Error('模型返回不是可解析的译文 JSON')
  }
  // A batch must map one-to-one. Slicing extra entries or padding missing ones
  // can silently pair a translation with the wrong block; fall back to
  // per-block requests instead so the error is visible and recoverable.
  if (expectedCount > 1 && values.length !== expectedCount) {
    throw new Error(`模型返回了 ${values.length} 条译文，期望 ${expectedCount} 条`)
  }
  const result = values.slice(0, expectedCount)
  while (result.length < expectedCount) result.push(null)
  if (result.every(value => value === null)) throw new Error('模型没有返回任何译文')
  return result
}
