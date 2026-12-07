import { clampText, readJson, sha256, writeJsonAtomic } from './util.js'

const SCHEMA_VERSION = 1

function cleanTerm(value, maxLength = 80) {
  return clampText(value, maxLength)
}

export class Glossary {
  constructor({ file, limit = 500 }) {
    this.file = file
    this.limit = limit
    this.terms = []
    this.loaded = false
  }

  async ready() {
    if (this.loaded) return
    const data = await readJson(this.file, { schemaVersion: SCHEMA_VERSION, terms: [] })
    this.terms = Array.isArray(data?.terms)
      ? data.terms
        .filter(term => term !== null && typeof term === 'object')
        .map(term => ({
          source: cleanTerm(term.source),
          target: cleanTerm(term.target),
          note: cleanTerm(term.note, 160),
        }))
        .filter(term => term.source !== '' && term.target !== '')
        .slice(0, this.limit)
      : []
    this.loaded = true
  }

  list() {
    return this.terms.map(term => ({ ...term }))
  }

  add(source, target, note = '') {
    const cleanSource = cleanTerm(source)
    const cleanTarget = cleanTerm(target)
    if (cleanSource === '') throw new Error('术语 source 不能为空')
    if (cleanTarget === '') throw new Error('术语 target 不能为空')
    const existing = this.terms.find(term => term.source.toLowerCase() === cleanSource.toLowerCase())
    if (existing !== undefined) {
      // Updating an existing term must keep working even when the glossary is
      // already at its limit; only a new entry needs room.
      existing.target = cleanTarget
      existing.note = cleanTerm(note, 160)
    } else {
      if (this.terms.length >= this.limit) throw new Error(`术语表最多 ${this.limit} 条`)
      this.terms.push({ source: cleanSource, target: cleanTarget, note: cleanTerm(note, 160) })
    }
    this.terms.sort((a, b) => a.source.localeCompare(b.source))
    return this.list()
  }

  importTerms(terms) {
    const incoming = Array.isArray(terms) ? terms : []
    let added = 0
    let updated = 0
    let skipped = 0
    for (const term of incoming) {
      if (term === null || typeof term !== 'object') {
        skipped += 1
        continue
      }
      const source = cleanTerm(term.source)
      const target = cleanTerm(term.target)
      if (source === '' || target === '') {
        skipped += 1
        continue
      }
      const note = cleanTerm(term.note, 160)
      const existing = this.terms.find(item => item.source.toLowerCase() === source.toLowerCase())
      if (existing !== undefined) {
        existing.target = target
        existing.note = note
        updated += 1
      } else if (this.terms.length < this.limit) {
        this.terms.push({ source, target, note })
        added += 1
      } else {
        skipped += 1
      }
    }
    this.terms.sort((a, b) => a.source.localeCompare(b.source))
    return { terms: this.list(), added, updated, skipped }
  }

  remove(source) {
    const cleanSource = cleanTerm(source)
    if (cleanSource === '') throw new Error('术语 source 不能为空')
    const before = this.terms.length
    this.terms = this.terms.filter(term => term.source.toLowerCase() !== cleanSource.toLowerCase())
    if (this.terms.length === before) throw new Error(`术语表里没有：${cleanSource}`)
    return this.list()
  }

  hash() {
    return sha256(this.terms
      .map(term => `${term.source}\u0000${term.target}`)
      .sort()
      .join('\n'))
  }

  async flush() {
    await writeJsonAtomic(this.file, { schemaVersion: SCHEMA_VERSION, terms: this.terms })
  }
}
