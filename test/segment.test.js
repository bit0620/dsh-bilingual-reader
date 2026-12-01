import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bilingualMarkdown, segmentMarkdown, translationMarkdown } from '../src/segment.js'

const SAMPLE = [
  '# Title',
  '',
  'First paragraph with [a link](https://example.com).',
  '',
  '```js',
  'const answer = 42',
  '```',
  '',
  '- one',
  '- two',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '---',
  '',
  '![image](https://example.com/a.png)',
].join('\n')

test('segments markdown into typed blocks', () => {
  const { blocks } = segmentMarkdown(SAMPLE)
  assert.deepEqual(blocks.map(block => block.type), [
    'heading', 'paragraph', 'code', 'list', 'table', 'hr', 'image',
  ])
  assert.equal(blocks[0].original, '# Title')
  assert.equal(blocks[2].translatable, false)
  assert.equal(blocks[3].translatable, true)
  assert.equal(blocks[4].translatable, true)
})

test('code fences stay atomic even with blank lines inside', () => {
  const markdown = ['```js', 'const a = 1', '', 'const b = 2', '```', '', 'After.'].join('\n')
  const { blocks } = segmentMarkdown(markdown)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].type, 'code')
  assert.match(blocks[0].original, /const b = 2/)
  assert.equal(blocks[1].original, 'After.')
})

test('skips image-only and empty scaffolding', () => {
  const { blocks } = segmentMarkdown('![alt](https://example.com/x.png)\n\n---')
  assert.equal(blocks.every(block => block.translatable === false), true)
})

test('respects maxBlocks', () => {
  const markdown = Array.from({ length: 5 }, (_, index) => `paragraph ${index}`).join('\n\n')
  const { blocks, truncated } = segmentMarkdown(markdown, { maxBlocks: 3 })
  assert.equal(blocks.length, 3)
  assert.equal(truncated, true)
})

test('bilingual and translation markdown interleave blocks', () => {
  const blocks = [
    { type: 'paragraph', original: 'Hello', translatable: true, translation: '你好' },
    { type: 'code', original: 'const a = 1', translatable: false, translation: '' },
    { type: 'paragraph', original: 'World', translatable: true, translation: '' },
  ]
  assert.equal(bilingualMarkdown(blocks), 'Hello\n\n你好\n\nconst a = 1\n\nWorld')
  assert.equal(translationMarkdown(blocks), '你好\n\nconst a = 1\n\nWorld')
})
