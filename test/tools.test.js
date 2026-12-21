import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../src/config.js'
import { BilingualStore } from '../src/store.js'
import { registerTools } from '../src/tools.js'

function translateBlocks(text) {
  return text
    .split('\n\n')
    .map(block => {
      if (block.startsWith('```')) return block
      if (/^#{1,6}\s+/.test(block)) return block.replace(/^(#{1,6})\s+/, '$1 【译】')
      return `【译】${block}`
    })
    .join('\n\n')
}

const complete = async user => {
  const payload = JSON.parse(user)
  return {
    text: JSON.stringify({
      translations: payload.blocks.map(text => translateBlocks(text)),
    }),
  }
}

async function withTools(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-bilingual-tools-'))
  const store = new BilingualStore(loadConfig({ DSH_BILINGUAL_READER_DIR: dir }), { complete })
  await store.ready()
  const tools = new Map()
  registerTools({ tools: { register: definition => tools.set(definition.name, definition) } }, { store })
  try {
    return await fn({ store, tools, dir })
  } finally {
    await Promise.all([...store.jobs.values()].map(job => job.promise.catch(() => {})))
    await rm(dir, { recursive: true, force: true })
  }
}

test('registers the document tool alongside the existing tools', async () => {
  await withTools(async ({ tools }) => {
    assert.deepEqual(
      [...tools.keys()].sort(),
      ['bilingual_glossary', 'bilingual_read_url', 'bilingual_status', 'bilingual_translate', 'bilingual_translate_document'],
    )
  })
})

test('translate_document imports a local Markdown file and translates it', async () => {
  await withTools(async ({ tools, dir }) => {
    const file = join(dir, 'notes.md')
    await writeFile(file, '# Notes\n\nHello from disk.', 'utf8')
    const result = await tools.get('bilingual_translate_document').execute({ path: file }, {})
    assert.match(result.text, /《Notes》/)
    assert.match(result.text, /状态：已完成/)
    assert.match(result.text, /原文：# Notes\n译文：# 【译】Notes/)
  })
})

test('translate_document resolves relative paths against the working directory', async () => {
  await withTools(async ({ tools, dir }) => {
    const file = join(dir, 'relative.md')
    await writeFile(file, '# Relative\n\nBody.', 'utf8')
    const previous = process.cwd()
    process.chdir(dir)
    try {
      const result = await tools.get('bilingual_translate_document').execute({ path: 'relative.md' }, {})
      assert.match(result.text, /《Relative》/)
    } finally {
      process.chdir(previous)
    }
  })
})

test('translate_document reads a DOCX fixture and keeps its title', async () => {
  await withTools(async ({ tools }) => {
    const file = fileURLToPath(new URL('./fixtures/sample.docx', import.meta.url))
    const result = await tools.get('bilingual_translate_document').execute({ path: file }, {})
    assert.match(result.text, /Document title/)
    assert.match(result.text, /状态：已完成/)
    // Uploaded files are not "local text": say which file was imported.
    assert.match(result.text, /来源：本地文件 sample\.docx/)
    // The DOCX carries no metadata title, so the summary must fall back to the
    // filename stem — not the "Document title" heading or the full filename.
    assert.match(result.text, /^《sample》$/m)
  })
})

test('translate_document reads a PPTX fixture and keeps slide anchors', async () => {
  await withTools(async ({ tools }) => {
    const file = fileURLToPath(new URL('./fixtures/slides.pptx', import.meta.url))
    const result = await tools.get('bilingual_translate_document').execute({ path: file }, {})
    assert.match(result.text, /《Sample Deck》/)
    assert.match(result.text, /来源：本地文件 slides\.pptx/)
    assert.match(result.text, /状态：已完成/)
    assert.match(result.text, /Quarterly Review/)
  })
})

test('translate_document rejects a missing file and an unsupported kind', async () => {
  await withTools(async ({ tools, dir }) => {
    const tool = tools.get('bilingual_translate_document')
    await assert.rejects(tool.execute({ path: join(dir, 'nope.pdf') }, {}), /找不到文件/)
    const sheet = join(dir, 'sheet.xlsx')
    await writeFile(sheet, 'x', 'utf8')
    await assert.rejects(tool.execute({ path: sheet }, {}), /只支持/)
    await assert.rejects(tool.execute({}, {}), /需要非空的 path/)
  })
})
