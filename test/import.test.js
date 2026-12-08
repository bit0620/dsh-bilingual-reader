import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { documentKind, importDocument, pdfToMarkdown } from '../src/import.js'

const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url))

test('documentKind recognizes the supported uploads', () => {
  assert.equal(documentKind('a.PDF'), 'pdf')
  assert.equal(documentKind('b.docx'), 'docx')
  assert.equal(documentKind('c.md'), 'text')
  assert.equal(documentKind('d.markdown'), 'text')
  assert.equal(documentKind('e.txt'), 'text')
  assert.equal(documentKind('f.pptx'), null)
  assert.equal(documentKind('g'), null)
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

test('rejects unsupported and unreadable uploads', async () => {
  await assert.rejects(
    importDocument({ filename: 'slides.pptx', data: Buffer.from('x') }),
    /只支持 PDF、DOCX、Markdown 和纯文本文件/,
  )
  await assert.rejects(
    importDocument({ filename: 'fake.txt', data: Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x00]) }),
    /不是文本/,
  )
  await assert.rejects(
    pdfToMarkdown(Buffer.from('%PDF-1.4 broken', 'latin1')),
  )
})

test('imports a DOCX table as GFM even without a header-row flag', async () => {
  const result = await importDocument({ filename: 'table.docx', data: await fixture('table.docx') })
  assert.equal(result.meta.source, 'docx')
  assert.match(result.markdown, /^\| Region \| Revenue \|$/m)
  assert.match(result.markdown, /^\| --- \| --- \|$/m)
  assert.match(result.markdown, /^\| North \| 42 \|$/m)
})
