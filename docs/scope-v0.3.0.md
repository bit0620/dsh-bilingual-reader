# 0.3.0 范围：从「阅读面板」到「会话内双语」

0.2.x 的双语阅读是一个**面板**：打开侧栏、贴链接或文本、读对照。0.3.0 把它推进到**会话里**，
补上产品文档里的前三件事，并把引擎成本做成可见的数字。

## MVP 六项 → 落点

| MVP 项 | 0.3.0 做法 | 依据 |
| --- | --- | --- |
| 划词翻译 | `uiConversation.interactions.register` + `conversation.chat.text-interaction` 浮层：选中助手回复 → 「译」→ 译文卡片（复制 / 插入输入框） | 与 `dsh-message-quotes` 同一套选区机制，互不抢占 |
| 双语回复 | `conversation.chat.assistant-actions` 加「译」按钮，`conversation.chat.turnTail` 渲染译文块；原文保留 | 两条 slot 共享同一个 per-session surface |
| 文档翻译 | 新增 PDF（`unpdf`）/ DOCX（`mammoth`）/ Markdown 导入，保留页/节锚点；导出双语 Markdown | 0.2.x 的 `segmentMarkdown` + `translateText` 直接复用 |
| 术语表 | 0.2.x 已有；0.3.0 在划词/回复翻译里同样走 glossary，并显示命中条数 | 复用 `selectGlossary` |
| 引擎与缓存 | 默认 DSH 模型；记录 `StreamChunk.usage`，在 stats / health / 界面显示 token 与缓存命中率 | `createCompletion` 目前丢弃 usage，补上即可 |
| Agent 工具 | `bilingual_translate_document`（本地文件，已实现）；`bilingual_translate` / `bilingual_read_url` 即 translate_text / translate_page | 工具名保持向后兼容 |

## 明确不做

- **PPTX**：放到 0.4，按文档要求。
- **DeepL / Google / Bing 等专用引擎**：0.3.0 只做 DSH 默认模型 + 一个 OpenAI 兼容端点
  （`src/engine.js`，可指向 Ollama / LM Studio / vLLM），不做各家专用适配。
  引擎抽象以 `complete(prompt, options)` 为唯一入口，后续接专用引擎不阻塞。
- **不复制 `dsh-think-translate`**：不做「整段回复自动双语」的默认开启，默认关闭、按条开启。

## 验收

- 选区翻译与回复翻译都走同一个 `/api/translate-plain`（纯文本接口），命中缓存时不调用模型。
- PDF/DOCX 导入后仍可对照、查找、导出；PDF 页码以 `## 第 N 页` 保留在正文里。
- `stats.tokens` 在真实模型调用后非零；缓存命中率 = `hits / (hits + misses)`，按本进程统计。
- `npm test`、`npm run verify`、`npm pack --dry-run` 通过。
