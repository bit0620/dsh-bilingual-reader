import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { TARGET_LANGUAGES, targetLanguageName } from './config.js'
import { bilingualMarkdown, translationMarkdown } from './segment.js'

const LANG_ENUM = TARGET_LANGUAGES.map(item => item.code)

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: { text: { type: 'string' } },
    required: ['text'],
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

function statusLabel(status) {
  return {
    pending: '待翻译',
    running: '翻译中',
    done: '已完成',
    partial: '部分完成',
    failed: '失败',
    interrupted: '已中断',
  }[status] ?? status
}

function sourceLine(doc) {
  if (doc.url) return `url: ${doc.url}`
  const filename = String(doc.meta?.filename ?? '').trim()
  const source = doc.meta?.source ?? ''
  if (filename !== '') return `来源：本地文件 ${filename}`
  return source === 'paste' ? '来源：粘贴文本' : '来源：本地文本'
}

function docSummary(doc) {
  const stats = doc.stats ?? {}
  const lines = [
    `《${doc.title}》`,
    `id: ${doc.id}`,
    sourceLine(doc),
    `目标语言：${targetLanguageName(doc.targetLang)}`,
    `状态：${statusLabel(doc.status)}（${Math.round((doc.progress ?? 0) * 100)}%）`,
    `段落：${stats.done ?? 0}/${stats.translatable ?? 0}，缓存命中 ${stats.cached ?? 0}，失败 ${stats.failed ?? 0}，请求 ${stats.requests ?? 0}`,
  ]
  if (doc.error) lines.push(`错误：${doc.error}`)
  if (doc.status === 'running') lines.push('翻译仍在后台进行，可稍后用 bilingual_status 查看。')
  return lines.join('\n')
}

function previewBlocks(doc, limit = 6) {
  const blocks = doc.blocks
    .filter(block => block.translatable && block.translation)
    .slice(0, limit)
  if (blocks.length === 0) return ''
  return blocks
    .map(block => `原文：${block.original}\n译文：${block.translation}`)
    .join('\n\n')
}

export function registerTools(ctx, { store }) {
  ctx.tools.register({
    name: 'bilingual_read_url',
    description:
      '抓取一个公开网页，提取正文，按段落翻译成目标语言，并保存为双语阅读文档。' +
      '当用户要求“翻译这篇文章 / 双语阅读这个链接 / 读懂这个页面”时使用。' +
      '默认等待翻译完成（最多约 2 分钟）；长文章可传 wait=false，再用 bilingual_status 查询。' +
      '只能访问 http/https 公开页面，内网和本机地址会被拒绝。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: { type: 'string', description: '要阅读和翻译的 http/https URL。' },
        targetLang: {
          type: 'string',
          enum: LANG_ENUM,
          description: '目标语言，默认使用插件配置（通常是 zh-CN）。',
        },
        wait: {
          type: 'boolean',
          description: '是否等待翻译完成；默认 true。长文章可以设 false 后轮询。',
        },
      },
      required: ['url'],
    },
    output: OUTPUT,
    timeoutMs: 150_000,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (args === null || typeof args !== 'object' || typeof args.url !== 'string' || args.url.trim() === '') {
        throw new Error('bilingual_read_url 需要非空的 url')
      }
      const doc = await store.createDocFromUrl(args.url.trim(), {
        targetLang: args.targetLang,
        signal: exec.signal,
      })
      await store.startJob(doc)
      const current = args.wait === false
        ? doc
        : await store.waitForJob(doc.id, { timeoutMs: 115_000 })
      const lines = [docSummary(current)]
      const preview = previewBlocks(current)
      if (preview !== '') lines.push('', preview)
      if (current.status === 'done' || current.status === 'partial') {
        lines.push('', `可在侧栏“双语阅读”里打开对照视图，或导出双语 Markdown。`)
      }
      return { text: lines.join('\n') }
    },
  })

  ctx.tools.register({
    name: 'bilingual_translate',
    description:
      '把一段 Markdown 或纯文本翻译成目标语言，保留代码、链接、公式、表格和标题结构。' +
      '适合用户粘贴一段文字要求翻译；不需要保存为文档。结果会被缓存，重复内容不会再次调用模型。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要翻译的文本，支持 Markdown。' },
        targetLang: {
          type: 'string',
          enum: LANG_ENUM,
          description: '目标语言，默认使用插件配置。',
        },
        bilingual: {
          type: 'boolean',
          description: '为 true 时返回原文 + 译文对照，否则只返回译文。',
        },
      },
      required: ['text'],
    },
    output: OUTPUT,
    timeoutMs: 120_000,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (args === null || typeof args !== 'object' || typeof args.text !== 'string' || args.text.trim() === '') {
        throw new Error('bilingual_translate 需要非空的 text')
      }
      const doc = await store.translateText(args.text, {
        targetLang: args.targetLang,
        signal: exec.signal,
      })
      const body = args.bilingual === true
        ? bilingualMarkdown(doc.blocks)
        : translationMarkdown(doc.blocks)
      return {
        text: [
          `目标语言：${targetLanguageName(doc.targetLang)}`,
          `段落：${doc.stats?.done ?? 0}/${doc.stats?.translatable ?? 0}，缓存命中 ${doc.stats?.cached ?? 0}，失败 ${doc.stats?.failed ?? 0}`,
          '',
          body,
        ].join('\n'),
      }
    },
  })

  ctx.tools.register({
    name: 'bilingual_translate_document',
    description:
      '翻译本机上的一个 PDF / DOCX / PPTX / EPUB / Markdown / 纯文本文件，保存为双语阅读文档并返回进度与译文预览。' +
      '当用户说“翻译这份 PDF / 把这个 Word 文档或 PPT 翻成中文”并给出文件路径时使用。' +
      '相对路径按当前工作目录解析；只支持 .pdf / .docx / .pptx / .epub / .md / .markdown / .txt。' +
      '默认等待翻译完成（最多约 2 分钟）；长文档可传 wait=false，再用 bilingual_status 查询。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: '文件路径，绝对路径或相对当前工作目录的路径。' },
        targetLang: {
          type: 'string',
          enum: LANG_ENUM,
          description: '目标语言，默认使用插件配置（通常是 zh-CN）。',
        },
        wait: {
          type: 'boolean',
          description: '是否等待翻译完成；默认 true。长文档可以设 false 后轮询。',
        },
      },
      required: ['path'],
    },
    output: OUTPUT,
    timeoutMs: 150_000,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (args === null || typeof args !== 'object' || typeof args.path !== 'string' || args.path.trim() === '') {
        throw new Error('bilingual_translate_document 需要非空的 path')
      }
      const file = isAbsolute(args.path.trim()) ? args.path.trim() : resolve(process.cwd(), args.path.trim())
      let info
      try {
        info = await stat(file)
      } catch {
        throw new Error(`找不到文件：${file}`)
      }
      if (!info.isFile()) throw new Error(`不是文件：${file}`)
      // Same ceiling as an upload from the panel: this is a document, not a
      // fetched page, so the page-size limit does not apply.
      const limit = store.config.maxUploadBytes
      if (info.size > limit) {
        throw new Error(`文件超过 ${Math.round(limit / 1024 / 1024)} MB 上限`)
      }
      const data = await readFile(file)
      const filename = file.split(/[\\/]/).pop()
      const doc = await store.createDocFromFile({ filename, data }, {
        targetLang: args.targetLang,
      })
      await store.startJob(doc)
      const current = args.wait === false
        ? doc
        : await store.waitForJob(doc.id, { timeoutMs: 115_000 })
      const lines = [docSummary(current)]
      const preview = previewBlocks(current)
      if (preview !== '') lines.push('', preview)
      if (current.status === 'done' || current.status === 'partial') {
        lines.push('', '可在侧栏“双语阅读”里打开对照视图，或导出双语 Markdown。')
      }
      return { text: lines.join('\n') }
    },
  })

  ctx.tools.register({
    name: 'bilingual_status',
    description:
      '查看一个双语阅读文档的翻译进度、失败段落和部分译文。' +
      '当 bilingual_read_url 返回“翻译仍在后台进行”或用户问“翻译好了吗”时使用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'bilingual_read_url 返回的文档 id。' },
        includeTranslations: {
          type: 'boolean',
          description: '为 true 时附带前 20 个已完成段落的原文和译文。',
        },
      },
      required: ['id'],
    },
    output: OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    async execute(args) {
      await store.ready()
      const doc = await store.getDoc(args?.id)
      if (doc === null) throw new Error(`找不到文档：${args?.id}`)
      const lines = [docSummary(doc)]
      if (args.includeTranslations === true) {
        const preview = previewBlocks(doc, 20)
        if (preview !== '') lines.push('', preview)
      }
      return { text: lines.join('\n') }
    },
  })

  ctx.tools.register({
    name: 'bilingual_glossary',
    description:
      '管理双语阅读的术语表。翻译时会强制使用术语表里的译法。' +
      'action=list 查看；action=add 添加或更新（需要 source 和 target）；action=remove 删除（需要 source）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove'] },
        source: { type: 'string', description: '原文术语，例如 token。' },
        target: { type: 'string', description: '目标语言术语，例如 令牌。' },
        note: { type: 'string', description: '可选备注。' },
      },
      required: ['action'],
    },
    output: OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => false,
    async execute(args) {
      await store.ready()
      const action = args?.action
      if (action === 'add') {
        store.glossary.add(args.source, args.target, args.note)
        await store.glossary.flush()
      } else if (action === 'remove') {
        store.glossary.remove(args.source)
        await store.glossary.flush()
      } else if (action !== 'list') {
        throw new Error('action 只支持 list / add / remove')
      }
      const terms = store.glossary.list()
      const lines = terms.length === 0
        ? ['术语表为空。']
        : terms.map(term => `${term.source} => ${term.target}${term.note ? `（${term.note}）` : ''}`)
      return { text: lines.join('\n') }
    },
  })
}
