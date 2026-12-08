import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildBatchPrompt,
  chunkBlocks,
  glossaryHash,
  parseBatchResponse,
  selectGlossary,
} from '../src/prompt.js'

test('chunkBlocks respects block and character limits', () => {
  const blocks = [
    { text: 'a'.repeat(40) },
    { text: 'b'.repeat(40) },
    { text: 'c'.repeat(40) },
  ]
  const batches = chunkBlocks(blocks, { maxBlocks: 2, maxChars: 100 })
  assert.equal(batches.length, 2)
  assert.equal(batches[0].length, 2)
  assert.equal(batches[1].length, 1)
})

test('selectGlossary keeps only terms present in the batch', () => {
  const terms = [
    { source: 'token', target: '令牌' },
    { source: 'alpha', target: '因子' },
  ]
  assert.deepEqual(selectGlossary(terms, 'The TOKEN budget is ready.'), [
    { source: 'token', target: '令牌' },
  ])
  assert.deepEqual(selectGlossary(terms, 'nothing relevant'), [])
})

test('selectGlossary does not match short terms inside unrelated words', () => {
  const terms = [
    { source: 'AI', target: '人工智能' },
    { source: 'in', target: '入' },
    { source: 'token', target: '令牌' },
  ]
  assert.deepEqual(selectGlossary(terms, 'Spain is a country.'), [])
  assert.deepEqual(selectGlossary(terms, 'raining'), [])
  assert.deepEqual(
    selectGlossary(terms, 'AI models use a token budget.').map(term => term.source),
    ['AI', 'token'],
  )
})

test('glossaryHash is stable and order independent', () => {
  const a = glossaryHash([{ source: 'a', target: '甲' }, { source: 'b', target: '乙' }])
  const b = glossaryHash([{ source: 'b', target: '乙' }, { source: 'a', target: '甲' }])
  assert.equal(a, b)
  assert.notEqual(a, glossaryHash([{ source: 'a', target: '甲' }]))
})

test('buildBatchPrompt includes language, glossary and tokens instruction', () => {
  const prompt = buildBatchPrompt({
    blocks: [{ text: 'Use ⟦0⟧ here.' }],
    targetLang: 'zh-CN',
    glossary: [{ source: 'token', target: '令牌' }],
    context: { title: 'Title', before: 'before', after: 'after' },
  })
  assert.match(prompt.system, /Simplified Chinese/)
  assert.match(prompt.system, /token => 令牌/)
  assert.match(prompt.system, /⟦0⟧/)
  const payload = JSON.parse(prompt.user)
  assert.equal(payload.targetLanguage, 'Simplified Chinese')
  assert.equal(payload.title, 'Title')
  assert.deepEqual(payload.blocks, ['Use ⟦0⟧ here.'])
})

test('parseBatchResponse accepts arrays, objects and fenced JSON', () => {
  assert.deepEqual(parseBatchResponse('["甲","乙"]', 2), ['甲', '乙'])
  assert.deepEqual(parseBatchResponse('```json\n{"translations":["甲","乙"]}\n```', 2), ['甲', '乙'])
  assert.deepEqual(parseBatchResponse('{"blocks":[{"translation":"甲"}]}', 1), ['甲'])
  assert.deepEqual(parseBatchResponse('just text', 1), ['just text'])
  assert.throws(() => parseBatchResponse('not json', 2), /JSON/)
})

test('parseBatchResponse rejects a batch whose entry count does not match', () => {
  assert.throws(() => parseBatchResponse('["甲"]', 2), /返回了 1 条译文，期望 2 条/)
  assert.throws(() => parseBatchResponse('["甲","乙","丙"]', 2), /返回了 3 条译文，期望 2 条/)
  assert.deepEqual(parseBatchResponse('["甲",null]', 2), ['甲', null])
  assert.deepEqual(parseBatchResponse('["甲","乙"]', 2), ['甲', '乙'])
  assert.throws(() => parseBatchResponse('{"translations":[]}', 1), /没有返回任何译文/)
})

test('parseBatchResponse never returns a JSON envelope as the translation', () => {
  assert.deepEqual(parseBatchResponse('{"translation":"你好"}', 1), ['你好'])
  // A truncated envelope must fail the block instead of being cached verbatim.
  assert.throws(() => parseBatchResponse('{"translations":["这是被截断的译', 1), /JSON/)
  assert.deepEqual(parseBatchResponse('plain 中文译文', 1), ['plain 中文译文'])
})
