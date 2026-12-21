import { fileURLToPath } from 'node:url'
import { loadConfig, normalizeTargetLang, targetLanguageName } from './src/config.js'
import { createEngine } from './src/engine.js'
import { createRoutes } from './src/routes.js'
import { BilingualStore } from './src/store.js'
import { registerTools } from './src/tools.js'

export const name = 'dsh-bilingual-reader'
export const inject = ['webServer', 'tools', 'commands', 'systemPrompt']

const webDir = fileURLToPath(new URL('./web/', import.meta.url))

/**
 * Mount the bilingual reader: storage under ~/.dsh-bilingual-reader, a web
 * panel on the host webserver, five bilingual_* tools, a /bilingual command and
 * one system prompt section so the model knows when to read, translate and
 * manage the glossary.
 */
export function apply(ctx) {
  const config = loadConfig()
  const engine = createEngine(ctx, config)
  const store = new BilingualStore(config, { complete: engine.complete, engine })

  void store.ready().catch(error => {
    console.error(`[dsh-bilingual-reader] 初始化失败：${error instanceof Error ? error.message : String(error)}`)
  })

  registerTools(ctx, { store })

  ctx.effect(() => {
    const routes = createRoutes({ store, webDir })
    const disposers = routes.map(route => ctx.webServer.register(route))
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'dsh-bilingual-reader: web routes')

  try {
    ctx.effect(() => ctx.commands.register({
      name: 'bilingual',
      description: '把网页读成双语对照（也可从侧栏打开“双语阅读”）',
      input: { hint: '<url> [zh-CN|zh-TW|en|ja|ko]' },
      async handler({ rawInput }) {
        const input = String(rawInput ?? '').trim()
        if (input === '') {
          return { kind: 'error', text: '用法：/bilingual <url> [目标语言]；也可以从侧栏打开“双语阅读”。' }
        }
        const [url, lang] = input.split(/\s+/)
        const targetLang = normalizeTargetLang(lang, config.targetLang)
        try {
          const doc = await store.createDocFromUrl(url, { targetLang })
          await store.startJob(doc)
          return {
            kind: 'success',
            text: `已开始翻译《${doc.title}》（${targetLanguageName(doc.targetLang)}）。从侧栏打开“双语阅读”查看进度，或稍后用 bilingual_status 查询（id: ${doc.id}）。`,
          }
        } catch (error) {
          return { kind: 'error', text: `读取失败：${error instanceof Error ? error.message : String(error)}` }
        }
      },
    }), 'dsh-bilingual-reader: /bilingual command')
  } catch (error) {
    console.warn(`[dsh-bilingual-reader] /bilingual command unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    ctx.effect(() => ctx.systemPrompt.section({
      name: 'plugin:bilingual-reader',
      order: 150,
      text: [
        '本机已安装双语阅读工作台（dsh-bilingual-reader）。',
        '当用户说“翻译这个网页 / 双语阅读这个链接 / 读懂这篇文章”时，调用 bilingual_read_url（需要 http/https 公开链接）。',
        '当用户粘贴一段文字要求翻译时，调用 bilingual_translate；需要对照时传 bilingual=true。',
        '当用户给出本机 PDF / DOCX / PPTX / EPUB / Markdown 文件路径要求翻译时，调用 bilingual_translate_document。',
        '长文章的翻译在后台进行；bilingual_read_url 返回“翻译仍在后台进行”时，用 bilingual_status 查询 id，必要时 includeTranslations=true 取回已完成段落。',
        '用户要求统一术语（例如 token 译作“令牌”）时，调用 bilingual_glossary 添加术语；翻译时会强制使用。',
        '侧栏“双语阅读”面板提供对照 / 原文 / 译文三种视图和双语 Markdown 导出。',
        '不要编造翻译结果；如果模型不可用或抓取失败，明确说明原因。',
      ].join(''),
    }), 'dsh-bilingual-reader: system prompt')
  } catch (error) {
    console.warn(`[dsh-bilingual-reader] system prompt section unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
}
