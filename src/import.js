/**
 * Document import: PDF and DOCX into the Markdown the reader already knows.
 *
 * Both converters emit page/section anchors so the bilingual view can keep
 * them and the export can say where a block came from:
 *   PDF  each page becomes a `## 第 N 页` heading followed by its paragraphs.
 *   DOCX mammoth's HTML keeps headings, lists, tables and emphasis; we convert
 *        that HTML with the same Turndown rules the web reader uses.
 *
 * Neither library is imported at module load: a profile that never imports a
 * PDF should not pay for the pdf.js bundle at startup.
 */
import { extname } from 'node:path'
import iconv from 'iconv-lite'
import { parseHTML } from 'linkedom'
import { createTurndown } from './extract.js'

const PDF_EXTENSIONS = new Set(['.pdf'])
const DOCX_EXTENSIONS = new Set(['.docx'])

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

/**
 * Turn an uploaded file into a reader document payload.
 * @param {{ filename: string, data: Uint8Array }} upload
 */
export async function importDocument({ filename, data }) {
  const kind = documentKind(filename)
  if (kind === null) {
    throw new ImportError('只支持 PDF、DOCX、Markdown 和纯文本文件')
  }
  if (kind === 'pdf') {
    const result = await pdfToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.pdf$/i, '') }
  }
  if (kind === 'docx') {
    const result = await docxToMarkdown(data)
    return { ...result, title: result.title || filename.replace(/\.docx$/i, '') }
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
