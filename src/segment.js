const TRANSLATABLE_TYPES = new Set(['heading', 'paragraph', 'list', 'table', 'blockquote'])

function detectType(raw) {
  const lines = raw.split('\n')
  const first = lines[0].trim()
  if (/^(```|~~~)/.test(first)) return 'code'
  if (lines.length > 1 && lines.filter(line => /^\s*\|.*\|\s*$/.test(line)).length >= 2) return 'table'
  if (/^#{1,6}\s+/.test(first)) return 'heading'
  if (/^\s*>/.test(first)) return 'blockquote'
  if (/^\s*([-*+]|\d+\.)\s+/.test(first)) return 'list'
  if (/^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/.test(first)) return 'hr'
  if (/^!\[[^\]]*\]\([^)]*\)\s*$/.test(first)) return 'image'
  return 'paragraph'
}

/**
 * True when a block has enough prose to be worth a model request. Code,
 * horizontal rules, image-only blocks and pure markdown scaffolding are
 * skipped. Inline code, URLs and HTML tags are stripped before counting.
 */
export function isTranslatable(raw, type = detectType(raw)) {
  if (!TRANSLATABLE_TYPES.has(type)) return false
  const stripped = String(raw ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#>*_~|=-]/g, ' ')
  const cjk = (stripped.match(/[぀-ヿ㐀-䶿一-鿿가-힯]/g) || []).length
  const latin = (stripped.match(/[A-Za-z]/g) || []).length
  return cjk + latin >= 2
}

export function makeBlock(raw) {
  const original = String(raw ?? '').trim()
  if (original === '') return null
  const type = detectType(original)
  return {
    type,
    original,
    translatable: isTranslatable(original, type),
  }
}

/**
 * Split Markdown into block-level units. Fenced code stays atomic and is never
 * translated; headings, paragraphs, list blocks, blockquotes and tables are
 * kept together so the model sees the same structure the reader does.
 */
export function segmentMarkdown(markdown, options = {}) {
  const maxBlocks = options.maxBlocks ?? 400
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let buffer = []
  let fence = null

  function flush() {
    if (buffer.length === 0) return
    const block = makeBlock(buffer.join('\n'))
    buffer = []
    if (block !== null) blocks.push(block)
  }

  for (const line of lines) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(line)
    if (fence !== null) {
      buffer.push(line)
      if (line.trim().startsWith(fence)) {
        flush()
        fence = null
      }
      continue
    }
    if (fenceMatch !== null) {
      flush()
      fence = fenceMatch[1]
      buffer.push(line)
      continue
    }
    if (line.trim() === '') {
      flush()
      continue
    }
    buffer.push(line)
  }
  flush()

  if (blocks.length > maxBlocks) {
    return { blocks: blocks.slice(0, maxBlocks), truncated: true }
  }
  return { blocks, truncated: false }
}

export function bilingualMarkdown(blocks) {
  const parts = []
  for (const block of blocks) {
    if (block.translatable && typeof block.translation === 'string' && block.translation.trim() !== '') {
      parts.push(block.original, block.translation)
    } else {
      parts.push(block.original)
    }
  }
  return parts.join('\n\n').trim()
}

export function translationMarkdown(blocks) {
  const parts = blocks.map(block => {
    if (block.translatable && typeof block.translation === 'string' && block.translation.trim() !== '') {
      return block.translation
    }
    return block.original
  })
  return parts.join('\n\n').trim()
}
