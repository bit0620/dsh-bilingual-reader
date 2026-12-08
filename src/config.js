import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const DEFAULT_DIR = join(homedir(), '.dsh-bilingual-reader')

export const TARGET_LANGUAGES = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
]

const LANGUAGE_NAMES = {
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
}

function positiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

export function normalizeTargetLang(value, fallback = 'zh-CN') {
  const code = typeof value === 'string' ? value.trim() : ''
  if (code === '') return fallback
  const match = TARGET_LANGUAGES.find(item => item.code.toLowerCase() === code.toLowerCase())
  return match === undefined ? fallback : match.code
}

export function targetLanguageName(code) {
  return LANGUAGE_NAMES[code] ?? LANGUAGE_NAMES['zh-CN']
}

function engineFromEnv(env) {
  const baseUrl = String(env.DSH_BILINGUAL_OPENAI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const model = String(env.DSH_BILINGUAL_OPENAI_MODEL ?? '').trim()
  // Setting a base URL is enough to opt into the OpenAI-compatible engine; the
  // explicit engine variable exists for profiles that also set other engine
  // variables and want to force the DSH default back on.
  const requested = String(env.DSH_BILINGUAL_ENGINE ?? '').trim().toLowerCase()
  const kind = requested === 'dsh' ? 'dsh' : (requested === 'openai' || baseUrl !== '' ? 'openai' : 'dsh')
  return {
    kind,
    baseUrl,
    model,
    apiKey: String(env.DSH_BILINGUAL_OPENAI_API_KEY ?? '').trim(),
  }
}

export function loadConfig(env = process.env) {
  const dir = resolve(expandHome(env.DSH_BILINGUAL_READER_DIR || DEFAULT_DIR))
  return {
    dir,
    engine: engineFromEnv(env),
    maxUploadBytes: positiveInt(env.DSH_BILINGUAL_MAX_UPLOAD_BYTES, 15 * 1024 * 1024),
    targetLang: normalizeTargetLang(env.DSH_BILINGUAL_TARGET_LANG, 'zh-CN'),
    timeoutMs: positiveInt(env.DSH_BILINGUAL_TIMEOUT_MS, 20_000),
    // Model answers are much slower than a page fetch; a local model behind an
    // OpenAI-compatible endpoint can take a minute for one 3500-character batch.
    modelTimeoutMs: positiveInt(env.DSH_BILINGUAL_MODEL_TIMEOUT_MS, 120_000),
    maxBytes: positiveInt(env.DSH_BILINGUAL_MAX_BYTES, 5 * 1024 * 1024),
    maxMarkdownChars: positiveInt(env.DSH_BILINGUAL_MAX_MARKDOWN_CHARS, 400_000),
    maxRedirects: positiveInt(env.DSH_BILINGUAL_MAX_REDIRECTS, 5),
    maxBlocks: positiveInt(env.DSH_BILINGUAL_MAX_BLOCKS, 400),
    batchBlocks: positiveInt(env.DSH_BILINGUAL_BATCH_BLOCKS, 6),
    batchChars: positiveInt(env.DSH_BILINGUAL_BATCH_CHARS, 3_500),
    concurrency: positiveInt(env.DSH_BILINGUAL_CONCURRENCY, 2),
    maxTranslateChars: positiveInt(env.DSH_BILINGUAL_MAX_TRANSLATE_CHARS, 20_000),
    cacheLimit: positiveInt(env.DSH_BILINGUAL_CACHE_LIMIT, 20_000),
    glossaryLimit: positiveInt(env.DSH_BILINGUAL_GLOSSARY_LIMIT, 500),
    allowPrivate: env.DSH_BILINGUAL_ALLOW_PRIVATE === '1' || env.DSH_BILINGUAL_ALLOW_PRIVATE === 'true',
    blockFakeIp: env.DSH_BILINGUAL_BLOCK_FAKE_IP === '1' || env.DSH_BILINGUAL_BLOCK_FAKE_IP === 'true',
    userAgent:
      env.DSH_BILINGUAL_USER_AGENT ||
      'dsh-bilingual-reader/0.3 (+https://github.com/Bit0620/dsh-bilingual-reader)',
    proxy:
      env.DSH_BILINGUAL_PROXY ||
      env.HTTPS_PROXY ||
      env.https_proxy ||
      env.HTTP_PROXY ||
      env.http_proxy ||
      '',
  }
}
