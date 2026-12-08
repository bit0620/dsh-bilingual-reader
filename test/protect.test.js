import assert from 'node:assert/strict'
import { test } from 'node:test'
import { missingTokens, protectInline } from '../src/protect.js'

test('protects inline code, LaTeX, links and raw URLs', () => {
  const text = 'Use `npm test` and $E = mc^2$ with [docs](https://example.com/a) or https://example.com/b.'
  const protection = protectInline(text)
  assert.equal(protection.text.includes('`'), false)
  assert.equal(protection.text.includes('https://example.com/a'), false)
  assert.equal(protection.text.includes('https://example.com/b'), false)
  assert.equal(protection.values.length >= 4, true)
  const restored = protection.restore(`译文 ${protection.text}`)
  assert.equal(restored.missing.length, 0)
  assert.match(restored.text, /`npm test`/)
  assert.match(restored.text, /\$E = mc\^2\$/)
  assert.match(restored.text, /https:\/\/example\.com\/a/)
  assert.match(restored.text, /https:\/\/example\.com\/b/)
})

test('reports tokens the model dropped', () => {
  const protection = protectInline('Use `code` and https://example.com.')
  const firstToken = protection.text.match(/⟦(\d+)⟧/)?.[0]
  assert.ok(firstToken)
  const dropped = protection.restore('translated without tokens')
  assert.equal(dropped.missing.length > 0, true)
  assert.equal(dropped.text.includes(firstToken), false)
})

test('missingTokens scans restored text', () => {
  assert.deepEqual(missingTokens('no tokens here'), [])
  assert.deepEqual(missingTokens('a ⟦0⟧ b ⟦2⟧'), ['0', '2'])
})

test('protects inline HTML tags', () => {
  const protection = protectInline('<strong>bold</strong> text')
  assert.equal(protection.text.includes('<strong>'), false)
  const restored = protection.restore(protection.text)
  assert.equal(restored.missing.length, 0)
  assert.match(restored.text, /<strong>bold<\/strong>/)
})

test('does not protect currency pairs, ranges or inequalities as math/HTML', () => {
  for (const text of [
    'The upgrade costs $5 and the support plan costs $9 per month.',
    'Call $5-$9 for details.',
    'If x < 5 and y > 3, retry the request.',
  ]) {
    const protection = protectInline(text)
    assert.equal(protection.text, text)
    assert.deepEqual(protection.values, [])
    const restored = protection.restore(text)
    assert.equal(restored.text, text)
    assert.deepEqual(restored.missing, [])
  }
})

test('protects real inline math without swallowing adjacent prose', () => {
  const text = 'Use $E = mc^2$, $x_1 + y_1$ and $1 + 2 = 3$ before $5.'
  const protection = protectInline(text)
  assert.equal(protection.text.includes('$E = mc^2$'), false)
  assert.equal(protection.text.includes('$x_1 + y_1$'), false)
  assert.equal(protection.text.includes('$1 + 2 = 3$'), false)
  assert.equal(protection.text.includes('$5.'), true)
  const restored = protection.restore(protection.text)
  assert.equal(restored.text, text)
  assert.deepEqual(restored.missing, [])
})

test('autolinks and HTML with URLs round-trip without nested tokens', () => {
  for (const text of [
    'See <https://example.com/path> now.',
    '<a href="https://example.com">docs</a> and <strong>bold</strong>',
  ]) {
    const protection = protectInline(text)
    const restored = protection.restore(protection.text)
    assert.equal(restored.missing.length, 0)
    assert.equal(restored.text, text)
    assert.equal(restored.text.includes('⟦'), false)
  }
})

test('protects a whole fenced block as one token', () => {
  const text = 'Before.\n\n```js\nconst value = translate(input) // returns\n```\n\nAfter.'
  const protection = protectInline(text)
  assert.equal(protection.text, 'Before.\n\n⟦0⟧\n\nAfter.')
  assert.equal(protection.values.length, 1)
  const restored = protection.restore(protection.text)
  assert.deepEqual(restored.missing, [])
  assert.equal(restored.text, text)
})

test('protects an unclosed fence through the end of the text', () => {
  const text = 'Here:\n\n```js\nconst value = 1'
  const protection = protectInline(text)
  assert.equal(protection.text, 'Here:\n\n⟦0⟧')
  assert.equal(protection.restore(protection.text).text, text)
})

test('accepts a closing fence longer than the opening one', () => {
  const text = 'Before.\n\n```js\nconst a = 1\n````\n\nAfter.'
  const protection = protectInline(text)
  assert.equal(protection.text, 'Before.\n\n⟦0⟧\n\nAfter.')
  assert.equal(protection.restore(protection.text).text, text)
})
