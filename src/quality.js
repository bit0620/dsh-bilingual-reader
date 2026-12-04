function normalize(text) {
  return String(text ?? '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Non-blocking checks for a finished translation. These do not change the
 * pass/fail state; they add a visible warning so a bad block is easy to review.
 */
export function translationWarnings({ original, translation, glossary = [] } = {}) {
  const warnings = []
  const source = normalize(original)
  const target = normalize(translation)
  if (source.length >= 20 && source.toLocaleLowerCase() === target.toLocaleLowerCase()) {
    warnings.push('译文与原文相同')
  }
  const haystack = target.toLocaleLowerCase()
  for (const term of glossary) {
    const sourceTerm = normalize(term?.source)
    const targetTerm = normalize(term?.target)
    if (sourceTerm === '' || targetTerm === '') continue
    if (!source.toLocaleLowerCase().includes(sourceTerm.toLocaleLowerCase())) continue
    if (!haystack.includes(targetTerm.toLocaleLowerCase())) {
      warnings.push(`术语未使用：${sourceTerm}`)
    }
  }
  return warnings
}
