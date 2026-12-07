import assert from 'node:assert/strict'
import { test } from 'node:test'
import { translationWarnings } from '../src/quality.js'

test('flags a long translation that is identical to the original', () => {
  const original = 'This is a long sentence that should be translated.'
  const warnings = translationWarnings({ original, translation: original })
  assert.deepEqual(warnings, ['译文与原文相同'])
})

test('does not flag short identical strings such as product names', () => {
  assert.deepEqual(translationWarnings({ original: 'OpenAI', translation: 'OpenAI' }), [])
})

test('ignores heading prefixes when comparing', () => {
  const original = '# This is a long sentence that should be translated.'
  const translation = 'This is a long sentence that should be translated.'
  assert.deepEqual(translationWarnings({ original, translation }), ['译文与原文相同'])
})

test('flags glossary terms that are missing from the translation', () => {
  const glossary = [{ source: 'token', target: '令牌' }]
  const original = 'The token budget is limited.'
  assert.deepEqual(
    translationWarnings({ original, translation: '令牌预算有限。', glossary }),
    [],
  )
  assert.deepEqual(
    translationWarnings({ original, translation: '预算有限。', glossary }),
    ['术语未使用：token'],
  )
  assert.deepEqual(
    translationWarnings({ original: 'The budget is limited.', translation: '预算有限。', glossary }),
    [],
  )
})

test('does not treat a short term inside another word as a glossary hit', () => {
  const glossary = [{ source: 'AI', target: '人工智能' }]
  assert.deepEqual(
    translationWarnings({
      original: 'Spain is a country.',
      translation: '西班牙是一个国家。',
      glossary,
    }),
    [],
  )
  assert.deepEqual(
    translationWarnings({
      original: 'AI models are useful.',
      translation: '模型很有用。',
      glossary,
    }),
    ['术语未使用：AI'],
  )
})
