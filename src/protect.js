const TOKEN_START = '⟦'
const TOKEN_END = '⟧'
const TOKEN_PATTERN = /⟦(\d+)⟧/g

function tokenFor(index) {
  return `${TOKEN_START}${index}${TOKEN_END}`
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

  function protect(regex, replacement) {
    output = output.replace(regex, (...args) => {
      const index = values.length
      values.push(replacement(...args))
      return tokenFor(index)
    })
  }

  // Inline code and fenced fragments that survived block segmentation.
  protect(/`[^`\n]*`/g, match => match)
  // Display and inline LaTeX.
  protect(/\$\$[\s\S]*?\$\$/g, match => match)
  protect(/\$[^$\n]+\$/g, match => match)
  // Keep link targets verbatim while allowing the link text to be translated.
  protect(/\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)(\s+"[^"]*")?\)/g, (match, url, title = '') => `](${url}${title})`)
  // Bare URLs.
  protect(/https?:\/\/[^\s<>")\]]+/g, match => match)
  // Inline HTML.
  protect(/<[^>\n]+>/g, match => match)

  return {
    text: output,
    values,
    restore(translated) {
      const seen = new Set()
      const invalid = []
      const restored = String(translated ?? '').replace(TOKEN_PATTERN, (_match, rawIndex) => {
        const index = Number(rawIndex)
        seen.add(index)
        if (!Number.isInteger(index) || values[index] === undefined) {
          invalid.push(rawIndex)
          return ''
        }
        return values[index]
      })
      const dropped = values
        .map((_value, index) => index)
        .filter(index => !seen.has(index))
        .map(String)
      return { text: restored, missing: [...dropped, ...invalid] }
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
