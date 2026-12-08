const TOKEN_START = '⟦'
const TOKEN_END = '⟧'
const TOKEN_PATTERN = /⟦(\d+)⟧/g
const MAX_RESTORE_ROUNDS = 5
const INLINE_MATH_MAX = 200

function tokenFor(index) {
  return `${TOKEN_START}${index}${TOKEN_END}`
}

/**
 * Distinguish a real inline formula from prose that happens to contain dollar
 * signs. Currency pairs such as "$5 ... $9" must never become one protected
 * span: doing so freezes a whole sentence and the model never translates it.
 */
function looksLikeInlineMath(content) {
  const value = String(content ?? '')
  if (value === '' || value.length > INLINE_MATH_MAX) return false
  if (/^\s|\s$/.test(value)) return false
  if (value.includes('\\')) return true
  if (/[.!?;:]\s/.test(value)) return false
  // Money and ranges must not become formulas: "$5", "$1,000.00", "$5-$9".
  // A numeric expression with an explicit math operator (for example
  // "$1 + 2 = 3$") still falls through and is protected.
  if (/^[$€£¥]?[\d.,]+\s*(?:[-–—~]\s*[$€£¥]?[\d.,]+)?\s*[-–—~]?$/.test(value)) return false
  if (/^[\d.,\s]+$/.test(value)) return false
  if (/[\\^_{}=/+*<>]/.test(value)) return true
  return !/\s/.test(value)
}

/**
 * Replace each fenced block with one token. A closing fence may be longer than
 * the opening one (CommonMark allows it), which a backreference cannot express,
 * so this is a line scan. An unclosed fence runs to the end of the text: a
 * streaming reply may be cut before its closing fence arrives.
 */
function protectFences(text, pushValue) {
  const lines = text.split('\n')
  const result = []
  let index = 0
  while (index < lines.length) {
    const open = /^[ \t]*(`{3,}|~{3,})/.exec(lines[index])
    if (open === null) {
      result.push(lines[index])
      index += 1
      continue
    }
    const marker = open[1]
    let end = lines.length - 1
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[cursor])
      if (close !== null && close[1][0] === marker[0] && close[1].length >= marker.length) {
        end = cursor
        break
      }
    }
    result.push(pushValue(lines.slice(index, end + 1).join('\n')))
    index = end + 1
  }
  return result.join('\n')
}

/**
 * Protect inline code, LaTeX, link targets, raw URLs and HTML tags before a
 * block is sent to the model. The model is told to keep the tokens verbatim;
 * restoreInline puts the original fragments back. If the model drops a token,
 * the caller can retry that block instead of silently deleting a link or a
 * code fragment.
 */
export function protectInline(text) {
  const values = []
  let output = String(text ?? '')

  function protect(regex, replacement = match => match) {
    output = output.replace(regex, (...args) => {
      const match = args[0]
      // A captured fragment must never contain a token: a nested value would
      // leave a literal ⟦n⟧ in the reader after a single-pass restore.
      if (match.includes(TOKEN_START) || match.includes(TOKEN_END)) return match
      const index = values.length
      values.push(replacement(...args))
      return tokenFor(index)
    })
  }

  // Whole fenced blocks first: selection/reply translation does not run block
  // segmentation, so a fence reaches this function intact. Protect it as one
  // token, otherwise only the backtick runs are tokenized and the model
  // rewrites the code body.
  output = protectFences(output, value => {
    const index = values.length
    values.push(value)
    return tokenFor(index)
  })
  // Inline code and fenced fragments that survived block segmentation.
  protect(/`[^`\n]*`/g)
  // Display LaTeX is unambiguous.
  protect(/\$\$[\s\S]*?\$\$/g)
  // Inline LaTeX only when it looks like a formula, not a currency pair.
  output = output.replace(/\$[^$\n]+\$/g, match => {
    if (!looksLikeInlineMath(match.slice(1, -1))) return match
    if (match.includes(TOKEN_START) || match.includes(TOKEN_END)) return match
    const index = values.length
    values.push(match)
    return tokenFor(index)
  })
  // Keep link targets verbatim while allowing the link text to be translated.
  protect(/\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)(\s+"[^"]*")?\)/g, (match, url, title = '') => `](${url}${title})`)
  // HTML tags before bare URLs: otherwise a URL inside <a href="..."> is
  // tokenized first and the tag captures a nested token.
  protect(/<\/?[A-Za-z][^>\n]*>/g)
  // Bare URLs.
  protect(/https?:\/\/[^\s<>")\]]+/g)

  return {
    text: output,
    values,
    restore(translated) {
      const seen = new Set()
      const invalid = new Set()
      let text = String(translated ?? '')
      // Values can themselves contain tokens when a source fragment was
      // already tokenized (or when the source contains a literal ⟦n⟧).
      // Expand until stable, then report anything still unresolved.
      for (let round = 0; round < MAX_RESTORE_ROUNDS; round += 1) {
        let changed = false
        text = text.replace(TOKEN_PATTERN, (_match, rawIndex) => {
          const index = Number(rawIndex)
          if (!Number.isInteger(index) || values[index] === undefined) {
            invalid.add(String(rawIndex))
            return ''
          }
          seen.add(index)
          changed = true
          return values[index]
        })
        if (!changed) break
      }
      const leftover = new Set()
      text = text.replace(TOKEN_PATTERN, (match, rawIndex) => {
        leftover.add(String(rawIndex))
        return match
      })
      const dropped = values
        .map((_value, index) => index)
        .filter(index => !seen.has(index))
        .map(String)
      return { text, missing: [...new Set([...dropped, ...invalid, ...leftover])] }
    },
  }
}

export function missingTokens(translated) {
  const missing = []
  String(translated ?? '').replace(TOKEN_PATTERN, (_match, rawIndex) => {
    missing.push(rawIndex)
    return ''
  })
  return missing
}
