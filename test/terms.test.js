import assert from 'node:assert/strict'
import { test } from 'node:test'
import { escapeRegExp, mentionsTerm } from '../src/terms.js'

test('Latin terms need word boundaries', () => {
  assert.equal(mentionsTerm('OpenAI builds models.', 'AI'), false)
  assert.equal(mentionsTerm('AI builds models.', 'AI'), true)
  assert.equal(mentionsTerm('It is raining in Spain.', 'in'), true)
  assert.equal(mentionsTerm('raining', 'in'), false)
  assert.equal(mentionsTerm('Spain', 'AI'), false)
  assert.equal(mentionsTerm('The tokenizer is ready.', 'token'), false)
  assert.equal(mentionsTerm('Two tokens remain.', 'token'), true)
  assert.equal(mentionsTerm('The TOKEN budget is limited.', 'token'), true)
})

test('terms with regex characters are matched literally', () => {
  assert.equal(mentionsTerm('Use C++ here.', 'C++'), true)
  assert.equal(mentionsTerm('Use C here.', 'C++'), false)
  assert.equal(mentionsTerm('A (beta) release.', '(beta)'), true)
  assert.equal(escapeRegExp('a+b(c)'), 'a\\+b\\(c\\)')
})

test('CJK terms keep substring matching', () => {
  assert.equal(mentionsTerm('令牌预算有限。', '令牌'), true)
  assert.equal(mentionsTerm('预算有限。', '令牌'), false)
  assert.equal(mentionsTerm('使用 GPT 模型。', 'GPT'), true)
})
