# dsh-bilingual-reader v0.3.0 / 会话内双语与文档导入

v0.3.0 把双语阅读从侧栏带进会话：选中助手回复的一段文字就能翻译，单条回复可以按需追加译文；阅读器开始支持 PDF / DOCX 上传；翻译成本第一次变成看得见的数字。

v0.3.0 brings bilingual reading from the sidebar into the conversation: translate a selection from an assistant reply, append a translation to a single reply on demand, upload PDF/DOCX documents, and see what translation actually costs.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- 版本：`0.3.0`
- 升级：`dsh plugin --profile web add dsh-bilingual-reader@0.3.0`

## 变化 / Changes

- **划词翻译（会话内）**：在助手回复里选中文字后右键，弹出「译」卡片，译文直接显示在选区下方。卡片支持复制、插入输入框（按当前光标位置插入，草稿被改动时会提示重试）和重试；命中缓存时标注「缓存」。普通选区仍由 `dsh-message-quotes` 处理，本插件只在有选区的右键菜单里出现，两边不争手势。
- **单条回复双语**：每条助手回复的操作栏新增「译」按钮。首次点击追加译文块，原文保留；按钮变为「原文」可收起，译文块里的 `×` 清除该条。超长回复按 3500 字符切块顺序请求，最多译前 20000 字，并在译文块里注明「仅前 20000 字」。流式更新时按钮只在正文变化时重新读取文本，快照索引按快照缓存，不会在长对话里退化。
- **PDF / DOCX 导入**：侧栏新增「上传文档」模式，支持 PDF、DOCX、Markdown、纯文本，上限 15 MB。PDF 用 `unpdf` 按页抽取，每页生成 `## 第 N 页` 锚点；DOCX 用 `mammoth` 转 HTML 后走与网页相同的 Turndown 规则，保留标题层级、列表、表格与加粗。导入后的文档与网页文档一样可以对照、查找、导出、重试失败段。
- **用量面板**：顶栏「用量」显示引擎（DSH 默认模型或 OpenAI 兼容接口）、模型调用次数、输入 / 输出 / 合计 token、缓存条目、缓存命中率与术语条数；按钮上的数字是累计 token。`/api/health` 与 `/api/stats` 都返回 `engine` 与 `tokens` 字段（`/api/stats` 另含 `jobs`）。provider 报告 usage 时计数，划词翻译与回复翻译也计入。
- **`bilingual_translate_document` 工具**：Agent 可以直接翻译本机文件。支持绝对路径和相对当前工作目录的路径，拒绝不存在的文件、目录和超过上限的文件，不支持的扩展名会给出明确错误；默认等待完成，长文档可 `wait=false` 后用 `bilingual_status` 轮询。
- **引擎抽象**：`src/engine.js` 把「模型调用」收敛成 `complete(prompt, options)`。默认使用 DSH 默认模型；设置 `DSH_BILINGUAL_OPENAI_BASE_URL` 即可切到 OpenAI 兼容接口。没有可用模型时插件照常挂载，界面提示原因，已翻译文档仍可阅读。
- **修复**：划词翻译此前只把 usage 返回给调用方，没有累加到全局 token 计数；现在与文档翻译走同一条记录路径。

## 验证 / Verification

- 92 项单测、`npm run verify`、`npm pack --dry-run` 通过。
- 新增 `test/import.test.js`（PDF 页锚点、DOCX 标题与加粗、纯文本标题、拒绝 PPTX 与损坏 PDF）、`test/tools.test.js`（工具注册、Markdown/DOCX 翻译、相对路径、拒绝不存在与不支持的文件）、`test/chunk.test.js`（回复分块：短回复不切、按行打包、代码块整体成块、围栏只认同字符且不短于开栏的收栏、超长代码块单独发送、超长单行切断）、路由测试中的 `translate-plain` 缓存与客户端断开取消、`import` 原始字节上传与错误状态码（415 / 413 / 500）、`health/stats` token 断言。
- 浏览器冒烟（`npm run dev`）：上传 1 页 PDF 得到 `PDF · 2/2 段 · token 91`，页锚点渲染为「第 1 页」；上传 DOCX 得到 3 段与标题；同一段文本第二次粘贴时 `缓存 2 · 请求 0`；用量面板显示引擎、调用次数、输入/输出/合计 token 与命中率。

## 兼容性 / Compatibility

- 新增路由 `/api/import`、`/api/translate-plain`；`/api/health` 新增 `version`、`engine` 与 `tokens` 字段，`/api/stats` 增加 `engine` 与 `tokens`。旧字段不变。
- `doc.json` 仍是唯一事实来源；上传文档的 `meta` 增加 `filename`、`bytes`、`truncated`，旧文档不受影响。
- 新增运行时依赖 `unpdf`、`mammoth`；二者都按需动态导入，不导入文档的 profile 不会加载它们。
- 仍要求 DSH `>=0.2.0 <0.3.0`、Node.js `>=22.12`。

## 说明 / Notes

- 会话内翻译默认关闭、按条开启；不复制 `dsh-think-translate` 的「整段回复自动双语」。
- PPTX 放到后续版本；扫描版 PDF 需要 OCR，当前只提取文字层。
- DeepL / Google / Bing 等专用引擎不在本版范围；OpenAI 兼容端点（含 Ollama / LM Studio / vLLM）可用，`complete()` 是接入点。
