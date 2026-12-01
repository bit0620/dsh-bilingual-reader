import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { countWords, parseArticle, renderMarkdown } from '../src/extract.js'

const html = await readFile(new URL('./fixtures/article.html', import.meta.url), 'utf8')

test('extracts metadata and markdown from an article', () => {
  const article = parseArticle(html, { url: 'https://example.com/article' })
  assert.equal(article.ok, true)
  assert.equal(article.title, 'Building a Resilient Reader')
  assert.equal(article.siteName, 'Example Notes')
  assert.equal(article.byline, 'Ada')
  assert.match(article.markdown, /Reading long articles should not lose the structure/)
  assert.match(article.markdown, /## Keep structure/)
  assert.match(article.markdown, /```/)
  assert.match(article.markdown, /const answer = 42/)
  assert.match(article.markdown, /https:\/\/example\.com\/docs/)
  assert.equal(article.truncated, false)
  assert.equal(article.wordCount > 0, true)
})

test('rejects empty or tiny pages', () => {
  const article = parseArticle('<html><body><p>hi</p></body></html>', { url: 'https://example.com' })
  assert.equal(article.ok, false)
  assert.match(article.reason, /没有提取到正文/)
})

test('renderMarkdown sanitizes scripts and keeps safe links', () => {
  const rendered = renderMarkdown('[x](https://example.com) <script>alert(1)</script> **bold**')
  assert.equal(rendered.includes('<script'), false)
  assert.match(rendered, /target="_blank"/)
  assert.match(rendered, /<strong>bold<\/strong>/)
})

test('countWords counts CJK and latin tokens', () => {
  const counts = countWords('hello world 你好')
  assert.equal(counts.wordCount, 4)
  assert.equal(counts.charCount, 'hello world 你好'.length)
  assert.equal(counts.cjk, 2)
})
