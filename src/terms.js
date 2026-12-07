const ASCII_ONLY = /^[\x00-\x7F]+$/

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whether a source text mentions a glossary term. Latin terms need word
 * boundaries so "AI" does not match "Spain" and "in" does not match
 * "raining"; CJK and other non-ASCII terms keep substring matching because
 * those scripts do not use spaces between words.
 */
export function mentionsTerm(text, term) {
  const haystack = String(text ?? '')
  const needle = String(term ?? '').trim()
  if (needle === '') return false
  if (!ASCII_ONLY.test(needle)) {
    return haystack.toLowerCase().includes(needle.toLowerCase())
  }
  const pattern = new RegExp(
    `(?<![A-Za-z0-9])${escapeRegExp(needle)}(?:s|es)?(?![A-Za-z0-9])`,
    'i',
  )
  return pattern.test(haystack)
}
