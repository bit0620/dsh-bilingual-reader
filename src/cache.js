import { readJson, sha256, writeJsonAtomic } from './util.js'

const SCHEMA_VERSION = 1

export class TranslationCache {
  constructor({ file, limit = 20_000 }) {
    this.file = file
    this.limit = limit
    this.entries = new Map()
    this.hits = 0
    this.misses = 0
    this.loaded = false
  }

  async ready() {
    if (this.loaded) return
    const data = await readJson(this.file, { schemaVersion: SCHEMA_VERSION, entries: {} })
    const entries = data !== null && typeof data === 'object' && data.entries !== null && typeof data.entries === 'object'
      ? data.entries
      : {}
    for (const [key, entry] of Object.entries(entries)) {
      if (entry === null || typeof entry !== 'object' || typeof entry.translation !== 'string') continue
      this.entries.set(key, {
        translation: entry.translation,
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date(0).toISOString(),
      })
    }
    this.loaded = true
  }

  key(text, targetLang, glossaryHash) {
    return sha256(`${targetLang}\u0000${glossaryHash}\u0000${text}`)
  }

  get(key, validate = null) {
    const entry = this.entries.get(key)
    if (entry === undefined) {
      this.misses += 1
      return null
    }
    // A translation that lost a protected fragment (URL, inline code, LaTeX)
    // must not be reused. Validate lazily and evict so the block is retried and
    // the bad entry cannot poison later documents.
    if (typeof validate === 'function' && !validate(entry.translation)) {
      this.entries.delete(key)
      this.misses += 1
      return null
    }
    this.hits += 1
    return entry.translation
  }

  delete(key) {
    return this.entries.delete(key)
  }

  set(key, translation) {
    this.entries.set(key, { translation: String(translation), createdAt: new Date().toISOString() })
    this.prune()
  }

  prune() {
    if (this.entries.size <= this.limit) return
    const sorted = [...this.entries.entries()].sort((a, b) => {
      const left = Date.parse(a[1].createdAt) || 0
      const right = Date.parse(b[1].createdAt) || 0
      return left - right
    })
    const removeCount = Math.max(1, Math.ceil(this.entries.size * 0.1))
    for (const [key] of sorted.slice(0, removeCount)) this.entries.delete(key)
  }

  stats() {
    const total = this.hits + this.misses
    return {
      size: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: total === 0 ? 0 : this.hits / total,
    }
  }

  async flush() {
    const entries = {}
    for (const [key, entry] of this.entries) entries[key] = entry
    await writeJsonAtomic(this.file, { schemaVersion: SCHEMA_VERSION, entries })
  }
}
