/**
 * Reply chunking for in-conversation translation.
 *
 * Kept free of React so it can be unit-tested: a request must never start or
 * end inside a fenced code block, because the server protects a complete fence
 * as one placeholder but cannot do that for half of one.
 */

/** Reply translation is capped so one click cannot queue dozens of requests. */
export const MAX_REPLY_CHARS = 20_000
export const CHUNK_CHARS = 3_500

const FENCE_OPEN = /^\s*(`{3,}|~{3,})/
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/

/** CommonMark: the closing fence uses the same character and is not shorter. */
function closesFence(line, marker) {
  const close = FENCE_CLOSE.exec(line)
  return close !== null && close[1][0] === marker[0] && close[1].length >= marker.length
}

/**
 * Split a reply into request-sized chunks. Prose is packed line by line; a
 * fenced block is one atomic unit, sent whole even when it exceeds the chunk
 * size (it becomes a single protected token server-side). A single prose line
 * longer than the chunk size is still cut so a minified block cannot produce
 * a request the server rejects for length.
 */
export function splitReply(text) {
  const value = String(text ?? '').trim()
  if (value === '') return []

  // Group lines into units: fenced blocks are atomic, prose lines stand alone.
  const units = []
  let fence = null
  let block = []
  const flushBlock = () => {
    if (block.length > 0) units.push({ text: block.join('\n'), fence: true })
    block = []
  }
  for (const line of value.split('\n')) {
    if (fence === null) {
      const open = FENCE_OPEN.exec(line)
      if (open !== null) {
        fence = open[1]
        block.push(line)
        continue
      }
      units.push({ text: line, fence: false })
      continue
    }
    block.push(line)
    if (closesFence(line, fence)) {
      flushBlock()
      fence = null
    }
  }
  flushBlock()

  const chunks = []
  let current = ''
  const push = () => {
    if (current !== '') chunks.push(current)
    current = ''
  }
  for (const unit of units) {
    if (unit.fence && unit.text.length > CHUNK_CHARS) {
      push()
      chunks.push(unit.text)
      continue
    }
    let line = unit.text
    while (line.length > CHUNK_CHARS) {
      push()
      chunks.push(line.slice(0, CHUNK_CHARS))
      line = line.slice(CHUNK_CHARS)
    }
    if (current === '') current = line
    else if (current.length + 1 + line.length > CHUNK_CHARS) { push(); current = line }
    else current = `${current}\n${line}`
  }
  push()
  return chunks
}
