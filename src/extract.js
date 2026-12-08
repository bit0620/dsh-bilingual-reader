import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { marked } from 'marked'
import sanitizeHtml from 'sanitize-html'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

function escapeHtmlAttribute(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function withBaseHref(html, baseUrl) {
  const base = `<base href="${escapeHtmlAttribute(baseUrl)}">`
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, `<head$1>${base}`)
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html([^>]*)>/i, `<html$1><head>${base}</head>`)
  return `<!doctype html><html><head>${base}</head><body>${html}</body></html>`
}

function metaContent(document, selectors) {
  for (const selector of selectors) {
    const element = document.querySelector(selector)
    if (element === null) continue
    const value = element.getAttribute('content') ?? element.getAttribute('href') ?? element.textContent
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function absoluteUrl(value, baseUrl) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  if (raw.startsWith('#')) return raw
  // DOCX HTML carries absolute URLs and has no page to resolve against; an
  // empty base must not throw every link away.
  if (String(baseUrl ?? '').trim() === '') return raw
  try {
    return new URL(raw, baseUrl).toString()
  } catch {
    return ''
  }
}

function isSafeHref(value) {
  if (value.startsWith('#')) return true
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

function makeTurndown(baseUrl) {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  })
  turndown.use(gfm)
  turndown.remove(['script', 'style', 'noscript', 'iframe', 'form', 'button', 'input', 'select', 'textarea', 'svg', 'canvas'])

  turndown.addRule('absoluteLinks', {
    filter: 'a',
    replacement(content, node) {
      const href = absoluteUrl(node.getAttribute?.('href'), baseUrl)
      const text = content.trim()
      if (href === '' || !isSafeHref(href)) return text
      if (text === '') return ''
      return `[${text}](${href})`
    },
  })

  turndown.addRule('absoluteImages', {
    filter: 'img',
    replacement(_content, node) {
      const src = absoluteUrl(node.getAttribute?.('src'), baseUrl)
      if (src === '' || !/^https?:/i.test(src)) return ''
      const alt = String(node.getAttribute?.('alt') ?? '').replace(/\s+/g, ' ').trim()
      const title = String(node.getAttribute?.('title') ?? '').trim()
      return `![${alt}](${src}${title === '' ? '' : ` "${title.replaceAll('"', '\\"')}"`})`
    },
  })

  return turndown
}

/**
 * The HTML→Markdown converter used for articles, exposed so the document
 * importer (DOCX via mammoth) emits the same GFM the reader expects.
 * @param {string} [baseUrl] - base for resolving relative links; empty keeps them relative.
 */
export function createTurndown(baseUrl = '') {
  return makeTurndown(baseUrl)
}

export function countWords(text) {
  const cjk = (text.match(/[぀-ヿ㐀-䶿一-鿿가-힯]/g) || []).length
  const latin = (text.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length
  return { wordCount: cjk + latin, charCount: text.length, cjk }
}

function detectLanguage(document, text, cjk) {
  const declared = String(document?.documentElement?.getAttribute?.('lang') ?? '').trim().toLowerCase()
  if (declared !== '') return declared.split('-')[0]
  return cjk > 0 && cjk >= text.length * 0.05 ? 'zh' : 'en'
}

function cleanMarkdown(markdown) {
  return markdown
    .replace(/\]\((?:javascript|data|vbscript|file):[^)\s]*\)/gi, '](#)')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function clampText(value, maxLength) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? text.slice(0, maxLength) : text
}

/**
 * Turn raw HTML into a clean article: metadata, a Turndown Markdown body and
 * the final URL. Readability runs on a fresh document so meta extraction and
 * the fallback path cannot see a half-mutated DOM.
 */
export function parseArticle(html, options = {}) {
  const url = options.url ?? 'https://example.invalid/'
  const maxMarkdownChars = options.maxMarkdownChars ?? 400_000
  const withBase = withBaseHref(String(html ?? ''), url)

  const metaDocument = parseHTML(withBase).document
  const metaTitle = metaContent(metaDocument, [
    'meta[property="og:title"]',
    'meta[name="twitter:title"]',
    'meta[name="title"]',
  ]) || String(metaDocument.title ?? '').trim()
  const byline = metaContent(metaDocument, [
    'meta[name="author"]',
    'meta[property="article:author"]',
    'meta[name="byl"]',
  ])
  const siteName = metaContent(metaDocument, [
    'meta[property="og:site_name"]',
    'meta[name="application-name"]',
  ]) || (() => {
    try { return new URL(url).hostname } catch { return '' }
  })()
  const published = metaContent(metaDocument, [
    'meta[property="article:published_time"]',
    'meta[name="date"]',
    'meta[name="pubdate"]',
    'meta[name="publishdate"]',
    'meta[name="dc.date"]',
  ])
  const keywords = metaContent(metaDocument, [
    'meta[name="keywords"]',
    'meta[name="news_keywords"]',
  ])
  const canonicalRaw = absoluteUrl(
    metaContent(metaDocument, ['link[rel="canonical"]']),
    url,
  )
  const canonical = canonicalRaw.length <= 2_048 ? canonicalRaw : ''

  const articleBase = canonical !== '' ? canonical : url
  const articleDocument = parseHTML(withBaseHref(String(html ?? ''), articleBase)).document
  let article = null
  try {
    article = new Readability(articleDocument, {
      charThreshold: 80,
      keepClasses: false,
      disableJSONLD: true,
    }).parse()
  } catch {
    article = null
  }

  const body = articleDocument.body
  const fallbackText = String(body?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const contentHtml = article?.content ?? body?.innerHTML ?? ''
  const textContent = String(article?.textContent ?? fallbackText).replace(/\s+/g, ' ').trim()

  if (contentHtml.trim() === '' || textContent.length < 40) {
    return {
      ok: false,
      reason: '没有提取到正文。页面可能是登录页、SPA 或反爬页；请用浏览器打开后复制正文，或换一个来源。',
    }
  }

  const title = clampText(article?.title ?? metaTitle ?? '', 300) || (() => {
    try { return new URL(url).hostname } catch { return '未命名文章' }
  })()
  const turndown = makeTurndown(articleBase)
  let markdown = cleanMarkdown(
    turndown.turndown(contentHtml)
      .replace(/^#\s+.*\n+/, ''),
  )
  let truncated = false
  if (markdown.length > maxMarkdownChars) {
    markdown = `${markdown.slice(0, maxMarkdownChars)}\n\n> 内容过长，已截断。`
    truncated = true
  }

  const excerptSource = String(article?.excerpt ?? textContent).replace(/\s+/g, ' ').trim()
  const excerpt = excerptSource.length > 240 ? `${excerptSource.slice(0, 240)}…` : excerptSource
  const counts = countWords(textContent)

  return {
    ok: true,
    title,
    byline: clampText(article?.byline ?? byline, 200),
    siteName: clampText(article?.siteName ?? siteName, 200),
    published: clampText(published, 64),
    excerpt,
    markdown,
    textContent,
    canonicalUrl: canonical,
    keywords: clampText(keywords, 1_000)
      .split(',')
      .map(value => clampText(value, 40))
      .filter(Boolean)
      .slice(0, 10),
    wordCount: counts.wordCount,
    charCount: counts.charCount,
    lang: detectLanguage(articleDocument, textContent, counts.cjk),
    truncated,
  }
}

const RENDER_ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup', 'dd', 'del',
  'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'section',
  'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'u', 'ul',
]

export function renderMarkdown(markdown) {
  const raw = marked.parse(String(markdown ?? ''), { gfm: true, breaks: false, async: false })
  return sanitizeHtml(raw, {
    allowedTags: RENDER_ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'loading'],
      code: ['class'],
      th: ['align'],
      td: ['align'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https'] },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      img: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, loading: 'lazy' },
      }),
    },
  })
}
