import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHUNK_CHARS, splitReply } from '../src/chunk.js'

function fenceBalanced(chunk) {
  const fences = chunk.match(/^\s*(`{3,}|~{3,})/gm) ?? []
  return fences.length % 2 === 0
}

test('keeps a short reply whole', () => {
  assert.deepEqual(splitReply('Hello world.'), ['Hello world.'])
  assert.deepEqual(splitReply('   '), [])
})

test('packs prose on line boundaries', () => {
  const lines = Array.from({ length: 120 }, (_, index) => `Line ${index} with some prose to fill the chunk.`)
  const chunks = splitReply(lines.join('\n'))
  assert.ok(chunks.length > 1)
  assert.equal(chunks.join('\n'), lines.join('\n'))
  for (const chunk of chunks) assert.ok(chunk.length <= CHUNK_CHARS)
})

test('never splits a fenced code block across chunks', () => {
  const code = Array.from({ length: 200 }, (_, index) => `const value${index} = translate(input${index})`).join('\n')
  const text = `Intro paragraph.\n\n\`\`\`js\n${code}\n\`\`\`\n\nTail paragraph.`
  assert.ok(text.length > CHUNK_CHARS)
  const chunks = splitReply(text)
  for (const chunk of chunks) assert.ok(fenceBalanced(chunk), `unbalanced fence in ${JSON.stringify(chunk.slice(0, 60))}`)
  const fenceChunk = chunks.find(chunk => chunk.includes('```js'))
  assert.ok(fenceChunk.includes(code), 'the fence body must stay in one chunk')
  // The reply is reassembled with "\n\n" between chunk translations, so only
  // blank-line runs differ; every non-blank line must survive in order.
  const lines = value => value.split('\n').filter(line => line.trim() !== '')
  assert.deepEqual(lines(chunks.join('\n\n')), lines(text))
})

test('a fence only closes on the same character and a long enough run', () => {
  // A "~~~" line inside a ``` fence is content, not a closing fence; the fence
  // ends at the longer "````" run. Oversize the body so a wrong early close
  // would put the rest of the code in a later chunk.
  const body = Array.from({ length: 200 }, (_, index) => `const value${index} = translate(input${index})`)
  const code = `${body.join('\n')}\n~~~\nconst after = 2`
  const text = `Intro.\n\n\`\`\`js\n${code}\n\`\`\`\`\n\nTail.`
  const chunks = splitReply(text)
  const fenceChunk = chunks.find(chunk => chunk.includes('```js'))
  assert.ok(fenceChunk.includes('const after = 2'), 'the fence must run past the ~~~ line')
  assert.equal(fenceChunk.endsWith('````'), true)
})

test('sends an oversized fence alone instead of cutting it', () => {
  const code = 'x'.repeat(CHUNK_CHARS * 2)
  const text = `Before.\n\n\`\`\`\n${code}\n\`\`\`\n\nAfter.`
  const chunks = splitReply(text)
  assert.equal(chunks.length, 3)
  assert.ok(chunks[1].startsWith('```') && chunks[1].endsWith('```'))
  assert.equal(chunks[1].length > CHUNK_CHARS, true)
})

test('cuts a minified prose line longer than the chunk size', () => {
  const chunks = splitReply('y'.repeat(CHUNK_CHARS * 2 + 10))
  assert.equal(chunks.length, 3)
  assert.equal(chunks.join(''), 'y'.repeat(CHUNK_CHARS * 2 + 10))
})
