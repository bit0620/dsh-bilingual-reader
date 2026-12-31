/**
 * Document import: PDF, DOCX, PPTX and EPUB into the Markdown the reader
 * already knows.
 *
 * All converters emit page/section anchors so the bilingual view can keep
 * them and the export can say where a block came from:
 *   PDF  each page becomes a `## 第 N 页` heading followed by its paragraphs.
 *   DOCX mammoth's HTML keeps headings, lists, tables and emphasis; we convert
 *        that HTML with the same Turndown rules the web reader uses.
 *   PPTX each slide becomes `## 第 N 页`, its title `### …`, bullets and GFM tables.
 *   EPUB chapters in spine order, converted from XHTML with the same rules.
 *
 * No converter library is imported at module load: a profile that never imports a
 * PDF should not pay for the pdf.js bundle at startup.
 */
import { extname, posix } from 'node:path'
import iconv from 'iconv-lite'
import { parseHTML } from 'linkedom'
import { createTurndown, parseArticle } from './extract.js'

const PDF_EXTENSIONS = new Set(['.pdf'])
const DOCX_EXTENSIONS = new Set(['.docx'])
const PPTX_EXTENSIONS = new Set(['.pptx'])
const EPUB_EXTENSIONS = new Set(['.epub'])
const HTML_EXTENSIONS = new Set(['.html', '.htm'])

/**
 * A rejected upload: unsupported type, binary noise, empty text layer. These
 * are the caller's problem, so routes answer 400; an unexpected throw from
 * pdf.js or mammoth stays a plain Error and surfaces as 500.
 */
export class ImportError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ImportError'
    this.statusCode = 400
  }
}

export function documentKind(filename) {
  const extension = extname(String(filename ?? '')).toLowerCase()
  if (PDF_EXTENSIONS.has(extension)) return 'pdf'
  if (DOCX_EXTENSIONS.has(extension)) return 'docx'
  if (PPTX_EXTENSIONS.has(extension)) return 'pptx'
  if (EPUB_EXTENSIONS.has(extension)) return 'epub'
  if (HTML_EXTENSIONS.has(extension)) return 'html'
  if (extension === '.md' || extension === '.markdown' || extension === '.txt') return 'text'
  return null
}

/**
 * Decode a text upload. Notepad on Chinese Windows still writes UTF-8 with a
 * BOM, UTF-16, or GBK, so honour a BOM and fall back to GB18030 (a superset of
 * GBK) when strict UTF-8 decoding fails.
 */
function decodeText(data) {
  const buffer = Buffer.from(data)
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8')
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return iconv.decode(buffer.subarray(2), 'utf16le')
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return iconv.decode(buffer.subarray(2), 'utf16be')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return iconv.decode(buffer, 'gb18030')
  }
}

function cleanLine(value) {
  return String(value ?? '').replace(/[ \t ]+/g, ' ').trim()
}

/**
 * PDF text extraction returns lines, not paragraphs. Join consecutive lines
 * into a paragraph unless the previous line ends a sentence or the line looks
 * like a heading; that keeps resume-style PDFs readable while not welding
 * unrelated sections together.
 */
function pdfPageToMarkdown(lines, pageNumber) {
  const paragraphs = []
  let buffer = []
  const flush = () => {
    const text = buffer.join(' ').replace(/\s+/g, ' ').trim()
    buffer = []
    if (text !== '') paragraphs.push(text)
  }
  for (const raw of lines) {
    const line = cleanLine(raw)
    if (line === '') { flush(); continue }
    const isHeading = line.length <= 40 && !/[。.!?；;：:]$/.test(line) && /^[\d一二三四五六七八九十]+[、.．]?\s|^[A-Z][A-Z\s]{3,}$/.test(line)
    if (isHeading && buffer.length === 0) {
      paragraphs.push(`### ${line}`)
      continue
    }
    buffer.push(line)
    if (/[。.!?！？]$/.test(line) || line.length <= 20) flush()
  }
  flush()
  if (paragraphs.length === 0) return ''
  return [`## 第 ${pageNumber} 页`, '', ...paragraphs.flatMap(paragraph => [paragraph, ''])].join('\n').trim()
}

/**
 * @param {Uint8Array|Buffer} data - raw PDF bytes.
 * @returns {Promise<{ markdown: string, title: string, pages: number, meta: object }>}
 */
export async function pdfToMarkdown(data) {
  const { extractText, getDocumentProxy, getMeta } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(data))
  // getDocumentProxy returns a caller-owned proxy: unpdf only destroys proxies
  // it opens itself, so release the pdf.js document explicitly or every import
  // keeps a worker alive.
  try {
    const { text, totalPages } = await extractText(pdf, { mergePages: false })
    const pages = Array.isArray(text) ? text : [String(text ?? '')]
    const sections = pages
      .map((pageText, index) => pdfPageToMarkdown(String(pageText ?? '').split(/\r?\n/), index + 1))
      .filter(section => section !== '')
    if (sections.length === 0) throw new ImportError('这个 PDF 没有可提取的文字（可能是扫描件）')
    let title = ''
    try {
      const meta = await getMeta(pdf)
      title = cleanLine(meta?.info?.Title ?? '')
    } catch {
      title = ''
    }
    return {
      markdown: sections.join('\n\n'),
      title,
      pages: totalPages,
      meta: { source: 'pdf', pages: totalPages, scanned: false },
    }
  } finally {
    try {
      await pdf.loadingTask?.destroy?.()
    } catch {
      // Already torn down; nothing left to release.
    }
  }
}

/**
 * @param {Uint8Array|Buffer} data - raw DOCX bytes.
 * @returns {Promise<{ markdown: string, title: string, meta: object }>}
 */
export async function docxToMarkdown(data) {
  const mammoth = (await import('mammoth')).default ?? (await import('mammoth'))
  const { value: html, messages } = await mammoth.convertToHtml({ buffer: Buffer.from(data) })
  const markdown = await htmlToMarkdown(html)
  if (markdown.trim() === '') throw new ImportError('这个 DOCX 没有可提取的文字')
  return {
    markdown,
    title: '',
    meta: {
      source: 'docx',
      warnings: (messages ?? []).filter(message => message.type === 'warning').length,
    },
  }
}

/**
 * turndown-plugin-gfm only recognizes a table whose first row is a header
 * (<th>/<thead>), and Word marks a row as a header only when the author ticked
 * "Repeat as header row". Without this, an ordinary table stays raw HTML and
 * is translated as one paragraph of placeholders. Normalize cells to inline
 * content and promote the first row so every table becomes GFM.
 */
function normalizeDocxTables(html) {
  const { document } = parseHTML(`<html><body>${String(html ?? '')}</body></html>`)
  for (const table of document.querySelectorAll('table')) {
    for (const cell of table.querySelectorAll('td, th')) {
      const paragraphs = [...cell.children].filter(element => element.tagName === 'P')
      if (paragraphs.length > 0) cell.innerHTML = paragraphs.map(p => p.innerHTML).join('<br>')
    }
    if (table.querySelector('th') !== null) continue
    const firstRow = table.querySelector('tr')
    if (firstRow === null) continue
    const head = document.createElement('thead')
    const row = document.createElement('tr')
    for (const cell of [...firstRow.children]) {
      const th = document.createElement('th')
      th.innerHTML = cell.innerHTML
      row.appendChild(th)
    }
    head.appendChild(row)
    table.insertBefore(head, table.firstChild)
    firstRow.remove()
  }
  return document.body.innerHTML
}

/**
 * Convert mammoth's HTML through the same Turndown configuration the web
 * reader uses, so DOCX tables and lists come out as GFM.
 */
function htmlToMarkdown(html) {
  const turndown = createTurndown('')
  return turndown.turndown(normalizeDocxTables(html)).trim()
}

const SLIDE_LIMIT = 2000
const CHAPTER_LIMIT = 2000

async function loadZip(data, label) {
  const JSZip = (await import('jszip')).default ?? (await import('jszip'))
  try {
    return await JSZip.loadAsync(Buffer.from(data))
  } catch {
    throw new ImportError(`无法读取这个 ${label} 文件（可能已损坏）`)
  }
}

function zipEntry(zip, path) {
  const exact = zip.file(path)
  if (exact !== null) return exact
  const lower = path.toLowerCase()
  const key = Object.keys(zip.files).find(name => name.toLowerCase() === lower)
  return key === undefined ? null : zip.file(key)
}

async function readZipText(zip, path) {
  const entry = zipEntry(zip, path)
  if (entry === null) return null
  return entry.async('string')
}

function decodeXml(value) {
  return String(value ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    try {
      return String.fromCodePoint(code)
    } catch {
      return match
    }
  })
}

function stripTags(xml) {
  return decodeXml(String(xml ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Read the attributes of one XML start tag, decoding entity values. */
function xmlAttrs(tag) {
  const source = String(tag ?? '')
  const open = /^<[^\s/>]+/.exec(source)
  const body = source.slice(open === null ? 0 : open[0].length)
  const attrs = {}
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(body)) !== null) attrs[match[1]] = decodeXml(match[2] ?? match[3] ?? '')
  return attrs
}

function resolvePartPath(baseDir, target) {
  const value = String(target ?? '').replaceAll('\\', '/')
  if (value.startsWith('/')) return posix.normalize(value.slice(1))
  return posix.normalize(posix.join(baseDir === '' ? '.' : baseDir, value))
}

/** Text of one DrawingML paragraph: `<a:t>` runs, `<a:br/>` and `<a:tab/>`. */
function pptxText(xml) {
  let text = ''
  const re = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br(?:\s[^>]*)?\/?>|<a:tab(?:\s[^>]*)?\/?>/g
  let match
  while ((match = re.exec(xml)) !== null) {
    if (match[1] !== undefined) text += decodeXml(match[1])
    else if (match[0].startsWith('<a:br')) text += '\n'
    else text += '\t'
  }
  return text.split('\n').map(line => cleanLine(line)).join(' ').trim()
}

function pptxParagraphs(xml) {
  const paragraphs = []
  const re = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g
  let match
  while ((match = re.exec(xml)) !== null) {
    const inner = match[1]
    const text = pptxText(inner)
    if (text === '') continue
    const props = /<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>|<a:pPr\b[^>]*\/>/.exec(inner)?.[0] ?? ''
    const bullet = /<a:bu(?:Char|AutoNum|Blip)\b/.test(props) && !/<a:buNone\b/.test(props)
    const lvl = /\blvl="(\d+)"/.exec(props)
    const level = bullet ? Math.max(0, Math.min(8, Number(lvl?.[1] ?? 0))) : 0
    paragraphs.push({ text, bullet, level })
  }
  return paragraphs
}

function pptxTableToMarkdown(xml) {
  const rows = []
  const rowRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g
  let rowMatch
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const cells = []
    const cellRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const text = pptxParagraphs(cellMatch[1]).map(paragraph => paragraph.text).join('<br>')
      cells.push(text === '' ? ' ' : text.replaceAll('|', '\\|'))
    }
    if (cells.length > 0) rows.push(cells)
  }
  if (rows.length === 0) return ''
  const columns = Math.max(...rows.map(row => row.length))
  const pad = row => [...row, ...Array(columns - row.length).fill(' ')]
  const lines = [
    `| ${pad(rows[0]).join(' | ')} |`,
    `| ${Array(columns).fill('---').join(' | ')} |`,
  ]
  for (const row of rows.slice(1)) lines.push(`| ${pad(row).join(' | ')} |`)
  return lines.join('\n')
}

function pptxSlideToMarkdown(xml) {
  const blocks = []
  const tokenRe = /<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>|<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g
  let token
  while ((token = tokenRe.exec(xml)) !== null) {
    const block = token[0]
    if (block.startsWith('<a:tbl')) {
      const table = pptxTableToMarkdown(block)
      if (table !== '') blocks.push(table)
      continue
    }
    const txBody = /<p:txBody>([\s\S]*?)<\/p:txBody>/.exec(block)?.[1]
    if (txBody === undefined) continue
    const ph = /<p:ph\b[^>]*\/?>/.exec(block)
    const phType = ph === null ? '' : (xmlAttrs(ph[0]).type ?? '')
    // Slide numbers, dates, footers and headers are deck furniture, not content.
    if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr' || phType === 'hdr') continue
    const paragraphs = pptxParagraphs(txBody)
    if (paragraphs.length === 0) continue
    if (phType === 'title' || phType === 'ctrTitle') {
      const [first, ...rest] = paragraphs
      blocks.push(`### ${first.text}`)
      for (const paragraph of rest) blocks.push(paragraph.text)
      continue
    }
    for (const paragraph of paragraphs) {
      blocks.push(paragraph.bullet ? `${'  '.repeat(paragraph.level)}- ${paragraph.text}` : paragraph.text)
    }
  }
  return blocks.join('\n\n')
}

async function pptxSlidePaths(zip) {
  const presentation = await readZipText(zip, 'ppt/presentation.xml')
  const rels = await readZipText(zip, 'ppt/_rels/presentation.xml.rels')
  const paths = []
  if (presentation !== null && rels !== null) {
    const targets = new Map()
    const relRe = /<Relationship\b[^>]*\/?>/g
    let relMatch
    while ((relMatch = relRe.exec(rels)) !== null) {
      const attrs = xmlAttrs(relMatch[0])
      if (attrs.Id !== undefined && attrs.Target !== undefined) targets.set(attrs.Id, attrs.Target)
    }
    const idRe = /<p:sldId\b[^>]*\/?>/g
    let idMatch
    while ((idMatch = idRe.exec(presentation)) !== null) {
      const relId = xmlAttrs(idMatch[0])['r:id']
      const target = relId === undefined ? undefined : targets.get(relId)
      if (target !== undefined) paths.push(resolvePartPath('ppt', target))
    }
  }
  if (paths.length > 0) return [...new Set(paths)].slice(0, SLIDE_LIMIT)
  return Object.keys(zip.files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)[1]) - Number(/(\d+)\.xml$/i.exec(b)[1]))
    .slice(0, SLIDE_LIMIT)
}

/**
 * @param {Uint8Array|Buffer} data - raw PPTX bytes.
 * @returns {Promise<{ markdown: string, title: string, meta: object }>}
 */
export async function pptxToMarkdown(data) {
  const zip = await loadZip(data, 'PPTX')
  const slidePaths = await pptxSlidePaths(zip)
  const sections = []
  let slides = 0
  for (let index = 0; index < slidePaths.length; index += 1) {
    const xml = await readZipText(zip, slidePaths[index])
    if (xml === null) continue
    slides += 1
    const body = pptxSlideToMarkdown(xml)
    if (body === '') continue
    sections.push([`## 第 ${index + 1} 页`, '', body].join('\n').trim())
  }
  if (sections.length === 0) throw new ImportError('这个 PPTX 没有可提取的文字')
  const core = await readZipText(zip, 'docProps/core.xml')
  const title = core === null ? '' : cleanLine(stripTags(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(core)?.[1] ?? ''))
  return {
    markdown: sections.join('\n\n'),
    title,
    meta: { source: 'pptx', slides },
  }
}

async function epubToMarkdown(data) {
  const zip = await loadZip(data, 'EPUB')
  const container = await readZipText(zip, 'META-INF/container.xml')
  let opfPath = ''
  if (container !== null) {
    const root = /<(?:[\w.-]+:)?rootfile\b[^>]*\/?>/.exec(container)
    if (root !== null) opfPath = xmlAttrs(root[0])['full-path'] ?? ''
  }
  if (opfPath === '') {
    opfPath = Object.keys(zip.files).find(name => /\.opf$/i.test(name) && !name.startsWith('__MACOSX/')) ?? ''
  }
  const opf = opfPath === '' ? null : await readZipText(zip, opfPath)
  if (opf === null) throw new ImportError('这个 EPUB 缺少内容清单（content.opf）')
  const baseDir = posix.dirname(opfPath.replaceAll('\\', '/'))
  const manifest = new Map()
  const itemRe = /<(?:[\w.-]+:)?item\b[^>]*\/?>/g
  let itemMatch
  while ((itemMatch = itemRe.exec(opf)) !== null) {
    const attrs = xmlAttrs(itemMatch[0])
    if (attrs.id !== undefined && attrs.href !== undefined) {
      manifest.set(attrs.id, { href: attrs.href, mediaType: attrs['media-type'] ?? '' })
    }
  }
  const hrefs = []
  const refRe = /<(?:[\w.-]+:)?itemref\b[^>]*\/?>/g
  let refMatch
  while ((refMatch = refRe.exec(opf)) !== null) {
    const attrs = xmlAttrs(refMatch[0])
    if (attrs.linear === 'no') continue
    const item = manifest.get(attrs.idref)
    if (item !== undefined && /html|xhtml/i.test(item.mediaType || item.href)) hrefs.push(item.href)
  }
  if (hrefs.length === 0) {
    for (const item of manifest.values()) {
      if (/html|xhtml/i.test(item.mediaType || item.href)) hrefs.push(item.href)
    }
  }
  const chapters = []
  for (const href of hrefs.slice(0, CHAPTER_LIMIT)) {
    const cleanHref = href.split(/[?#]/)[0]
    let decoded = cleanHref
    try {
      decoded = decodeURIComponent(cleanHref)
    } catch {
      decoded = cleanHref
    }
    const xhtml = await readZipText(zip, resolvePartPath(baseDir, decoded))
    if (xhtml === null) continue
    // The chapter's <title> lives in <head>; Turndown would otherwise emit it
    // as a stray first line above the real heading.
    const markdown = htmlToMarkdown(xhtml.replace(/<head\b[\s\S]*?<\/head>/gi, ''))
    if (markdown !== '') chapters.push(markdown)
  }
  if (chapters.length === 0) throw new ImportError('这个 EPUB 没有可提取的文字')
  const title = cleanLine(stripTags(/<(?:[\w.-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?title>/i.exec(opf)?.[1] ?? ''))
  return {
    markdown: chapters.join('\n\n'),
    title,
    meta: { source: 'epub', chapters: chapters.length },
  }
}

/**
 * Turn an uploaded file into a reader document payload.
 * @param {{ filename: string, data: Uint8Array }} upload
 */
export async function importDocument({ filename, data }) {
  const kind = documentKind(filename)
  if (kind === null) {
    throw new ImportError('只支持 PDF、DOCX、PPTX、EPUB、HTML、Markdown 和纯文本文件')
  }
  if (kind === 'pdf') {
    const result = await pdfToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.pdf$/i, '') }
  }
  if (kind === 'docx') {
    const result = await docxToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.docx$/i, '') }
  }
  if (kind === 'pptx') {
    const result = await pptxToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.pptx$/i, '') }
  }
  if (kind === 'epub') {
    const result = await epubToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.epub$/i, '') }
  }
  if (kind === 'html') {
    const html = decodeText(data)
    if (html.includes('\u0000')) throw new ImportError('这个文件看起来不是文本（包含二进制内容）')
    const result = parseArticle(html)
    if (!result.ok) throw new ImportError(result.reason || '这个 HTML 没有可提取的正文')
    return {
      markdown: result.markdown,
      title: result.title || filename.replace(/\.html?$/i, ''),
      meta: { source: 'html' },
    }
  }
  const text = decodeText(data)
  // A binary file renamed to .txt decodes to replacement characters and NULs;
  // translating that would burn tokens on noise, so reject it up front.
  if (text.includes('\u0000')) throw new ImportError('这个文件看起来不是文本（包含二进制内容）')
  const firstLine = text.split(/\r?\n/).map(line => line.replace(/^#{1,6}\s+/, '').trim()).find(Boolean) ?? ''
  return {
    markdown: text,
    title: firstLine.slice(0, 120) || filename.replace(/\.[^.]+$/, ''),
    meta: { source: 'text' },
  }
}
