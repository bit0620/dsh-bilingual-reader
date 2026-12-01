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
