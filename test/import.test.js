import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import JSZip from 'jszip'
import { documentKind, importDocument, pdfToMarkdown } from '../src/import.js'

const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url))

async function zipBuffer(files) {
  const zip = new JSZip()
  for (const [name, content] of Object.entries(files)) zip.file(name, content)
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('documentKind recognizes the supported uploads', () => {
  assert.equal(documentKind('a.PDF'), 'pdf')
  assert.equal(documentKind('b.docx'), 'docx')
  assert.equal(documentKind('f.pptx'), 'pptx')
  assert.equal(documentKind('f.EPUB'), 'epub')
  assert.equal(documentKind('saved.html'), 'html')
  assert.equal(documentKind('saved.HTM'), 'html')
  assert.equal(documentKind('c.md'), 'text')
  assert.equal(documentKind('d.markdown'), 'text')
  assert.equal(documentKind('e.txt'), 'text')
  assert.equal(documentKind('g.xlsx'), null)
  assert.equal(documentKind('h'), null)
})

test('imports a PDF into page-anchored Markdown', async () => {
  const result = await importDocument({ filename: 'sample.pdf', data: await fixture('sample.pdf') })
  assert.equal(result.meta.source, 'pdf')
  assert.equal(result.meta.pages, 1)
  assert.match(result.markdown, /^## 第 1 页/m)
  assert.match(result.markdown, /Bilingual reader test document/)
  assert.equal(result.title, 'sample')
})

test('imports a DOCX with headings and inline emphasis', async () => {
  const result = await importDocument({ filename: 'sample.docx', data: await fixture('sample.docx') })
  assert.equal(result.meta.source, 'docx')
  assert.match(result.markdown, /^# Document title/m)
  assert.match(result.markdown, /First paragraph of the document\./)
  assert.match(result.markdown, /Second paragraph with \*\*bold text\*\*\./)
})

test('imports plain text and derives a title from the first line', async () => {
  const result = await importDocument({
    filename: 'notes.md',
    data: Buffer.from('# Notes\n\nSome body text.\n', 'utf8'),
  })
  assert.equal(result.meta.source, 'text')
  assert.equal(result.title, 'Notes')
  assert.equal(result.markdown, '# Notes\n\nSome body text.\n')
})

test('imports a local HTML page through the article extractor', async () => {
  const html = `<!doctype html><html><head><title>Saved article</title></head><body>
    <article><h1>Saved article</h1><p>This is a saved page with enough text for Readability to extract the article body.</p></article>
  </body></html>`
  const result = await importDocument({ filename: 'saved.html', data: Buffer.from(html) })
  assert.equal(result.meta.source, 'html')
  assert.equal(result.title, 'Saved article')
  assert.match(result.markdown, /This is a saved page/)
})

test('rejects unsupported and unreadable uploads', async () => {
  await assert.rejects(
    importDocument({ filename: 'sheet.xlsx', data: Buffer.from('x') }),
    /只支持 PDF、DOCX、PPTX、EPUB、HTML、Markdown 和纯文本文件/,
  )
  await assert.rejects(
    importDocument({ filename: 'fake.txt', data: Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x00]) }),
    /不是文本/,
  )
  await assert.rejects(
    pdfToMarkdown(Buffer.from('%PDF-1.4 broken', 'latin1')),
  )
})

test('imports a PPTX with slide anchors, title, bullets and a table', async () => {
  const result = await importDocument({ filename: 'slides.pptx', data: await fixture('slides.pptx') })
  assert.equal(result.meta.source, 'pptx')
  assert.equal(result.meta.slides, 2)
  assert.equal(result.title, 'Sample Deck')
  assert.match(result.markdown, /^## 第 1 页$/m)
  assert.match(result.markdown, /^### Quarterly Review$/m)
  assert.match(result.markdown, /^Revenue grew 42%\.$/m)
  assert.match(result.markdown, /^- North region$/m)
  assert.match(result.markdown, /^  - South region$/m)
  assert.match(result.markdown, /^\| Region \| Revenue \|$/m)
  assert.match(result.markdown, /^\| --- \| --- \|$/m)
  assert.match(result.markdown, /^\| North \| 42 \|$/m)
  assert.match(result.markdown, /^## 第 2 页$/m)
  assert.match(result.markdown, /^### Next Steps$/m)
  assert.ok(result.markdown.indexOf('Quarterly Review') < result.markdown.indexOf('Next Steps'))
})

test('imports an EPUB in spine order and skips the non-linear nav', async () => {
  const result = await importDocument({ filename: 'book.epub', data: await fixture('book.epub') })
  assert.equal(result.meta.source, 'epub')
  assert.equal(result.meta.chapters, 2)
  assert.equal(result.title, 'Sample Book')
  assert.match(result.markdown, /^# Chapter One$/m)
  assert.match(result.markdown, /First chapter text with \*\*bold\*\*\./)
  assert.match(result.markdown, /^\| Term \| Meaning \|$/m)
  assert.match(result.markdown, /^## Chapter Two$/m)
  assert.match(result.markdown, /^Second chapter text\.$/m)
  assert.ok(!result.markdown.includes('Nav'))
  assert.ok(result.markdown.indexOf('Chapter One') < result.markdown.indexOf('Chapter Two'))
})

test('falls back to the file stem when a PPTX has no document title', async () => {
  const bare = await zipBuffer({
    'ppt/slides/slide1.xml': '<p:sld xmlns:p="p" xmlns:a="a"><p:sp><p:txBody><a:p><a:r><a:t>Hello slide</a:t></a:r></a:p></p:txBody></p:sp></p:sld>',
  })
  const result = await importDocument({ filename: 'bare.pptx', data: bare })
  assert.equal(result.title, 'bare')
  assert.match(result.markdown, /^## 第 1 页$/m)
  assert.match(result.markdown, /Hello slide/)
})

test('rejects damaged, empty and manifest-less PPTX/EPUB archives', async () => {
  await assert.rejects(importDocument({ filename: 'broken.pptx', data: Buffer.from('x') }), /无法读取这个 PPTX 文件/)
  await assert.rejects(importDocument({ filename: 'broken.epub', data: Buffer.from('x') }), /无法读取这个 EPUB 文件/)
  const emptyPptx = await zipBuffer({ 'ppt/presentation.xml': '<p:presentation xmlns:p="x"></p:presentation>' })
  await assert.rejects(importDocument({ filename: 'empty.pptx', data: emptyPptx }), /PPTX 没有可提取的文字/)
  const emptyEpub = await zipBuffer({
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
    'content.opf': '<package><metadata><dc:title xmlns:dc="x">Empty</dc:title></metadata><manifest/><spine/></package>',
  })
  await assert.rejects(importDocument({ filename: 'empty.epub', data: emptyEpub }), /EPUB 没有可提取的文字/)
  const missingOpf = await zipBuffer({ mimetype: 'application/epub+zip' })
  await assert.rejects(importDocument({ filename: 'nomanifest.epub', data: missingOpf }), /缺少内容清单/)
})

test('imports a DOCX table as GFM even without a header-row flag', async () => {
  const result = await importDocument({ filename: 'table.docx', data: await fixture('table.docx') })
  assert.equal(result.meta.source, 'docx')
  assert.match(result.markdown, /^\| Region \| Revenue \|$/m)
  assert.match(result.markdown, /^\| --- \| --- \|$/m)
  assert.match(result.markdown, /^\| North \| 42 \|$/m)
})
