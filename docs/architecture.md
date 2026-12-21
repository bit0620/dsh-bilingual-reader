# 架构说明

`dsh-bilingual-reader` 是一个 DSH 插件 bundle：服务端注册工具和 HTTP 路由，前端是同一路由下的独立页面，通过 iframe 放进 DSH 侧栏与主区域。

## 数据流

```
URL ──fetchHtml──> HTML ──Readability + Turndown──> Markdown
                                                       ▲
PDF  ──unpdf（按页）──────────────────────────────────┤
DOCX ──mammoth ──> HTML ──Turndown────────────────────┤
PPTX ──jszip（按幻灯片）──> Markdown ─────────────────┤
EPUB ──jszip（书脊章节）──> XHTML ──Turndown─────────┘
                                                       │
                                                 segmentMarkdown
                                                       │
                         ┌───────────────┬─────────────┴─────────────┐
                         │               │                           │
                     cache 命中    批量翻译（默认 6 段 / 3500 字符，2 批并行） 单段重试
                         │               │                           │
                         └───────────────┴─────────────┬─────────────┘
                                                       │
                                          doc.json（导出时生成 bilingual.md）

会话内：选区/回复 ──POST /api/translate-plain──> translatePlain ──> 同一个 cache + glossary
```

## 模块

| 文件 | 职责 |
| --- | --- |
| `index.js` | 插件入口：安装 store、路由、工具、`/bilingual` 命令与 system prompt |
| `src/engine.js` | 引擎解析：DSH 默认模型或 OpenAI 兼容接口；`complete(prompt, options)` 是唯一入口 |
| `src/fetch.js` | 带手动重定向、SSRF 校验、DNS rebinding 防护、字符集检测的抓取 |
| `src/security.js` | 内网 / 回环 / 链路本地 / CGNAT / IPv6 映射地址判定 |
| `src/extract.js` | Readability 正文抽取、Turndown Markdown、`renderMarkdown` 安全渲染 |
| `src/import.js` | PDF（`unpdf`）、DOCX（`mammoth`）、PPTX（`jszip`，幻灯片锚点）与 EPUB（`jszip`，书脊章节）转 Markdown |
| `src/segment.js` | Markdown 块切分；代码块 / 分隔线 / 纯图片不翻译 |
| `src/protect.js` | 行内代码、LaTeX、链接 URL、裸 URL、HTML 标签的占位保护与恢复 |
| `src/terms.js` | 术语匹配：拉丁术语按词边界，CJK 术语按子串 |
| `src/prompt.js` | 批次切分、术语筛选、提示词、容错 JSON 解析（批量条数必须一致） |
| `src/translator.js` | 缓存优先、批量请求（默认 2 批并行）、单段回退、标题前缀修复、进度与 usage 统计 |
| `src/store.js` | 文档目录、任务状态与取消、恢复中断、导出、术语表与缓存实例、全局 token 计数 |
| `src/routes.js` | 回环限定的 HTTP API（含 `/api/import`、`/api/translate-plain`、`/api/stats`）与静态页面 |
| `src/client.js` | DSH 侧栏入口、iframe 主面板、选区卡片、回复「译」按钮与译文块 |
| `web/app.js` | 阅读界面：视图切换、增量渲染、文内查找、目录、快捷键、滚动记忆、文档上传、用量面板 |

## 会话内扩展点

客户端只使用宿主公开的 slot 与交互 API：

- `uiConversation.interactions.register` 只接管 `contextmenu` 且有选区的手势；普通选区先由 `dsh-message-quotes` 同步 `open()`，本插件不与之争抢。
- `conversation.chat.text-interaction` 渲染选区卡片；`conversation.chat.assistant-actions` 提供「译」按钮；`conversation.chat.turnTail` 渲染译文块。三者共享同一个 per-session `SessionTranslations`（`hooks: { translations }` + `getSnapshot/subscribe`）。
- 回复文本从 `ChatSnapshot` 的 `assistant-step` 节点读取，并按快照 `WeakMap` 缓存索引，避免每次流式更新都全量扫描。

## 存储

`~/.dsh-bilingual-reader/`（可用 `DSH_BILINGUAL_READER_DIR` 覆盖）：

- `docs/<id>/article.md`：抓取或导入后的原始 Markdown
- `docs/<id>/doc.json`：块、译文、状态、统计、provenance（上传文件另有 `filename` / `bytes` / `truncated`）
- `glossary.json`：`{ source, target, note }`
- `cache.json`：`sha256(目标语言 + 术语表哈希 + 原文) -> 译文`

缓存只存译文，不存原文；删除文档不会删除缓存。`doc.json` 是唯一事实来源，`bilingual.md` 在导出时生成。

## 一致性与失败处理

- 翻译任务在内存中运行并持有 `AbortController`；进程重启后 `recover()` 把 `running` 和未开始的 `pending` 标记为 `interrupted`，用户可以重试。
- 运行中调用重试接口返回 409；删除运行中的文档会先中止任务再删目录，避免在途写入把文档复活。
- 一个批次失败会拆成单段重试；单段仍失败只标记该段，不影响其他段落。
- 模型丢失保护 token 时先重试单段；仍丢失则保留译文并给该段加 `warning`，不会静默删掉链接或代码。这类降级译文不写缓存，缓存命中时也会校验保护片段并剔除坏条目。
- 批量返回条数与段落数不一致时判失败并逐段重试，避免译文错位。
- 所有写文件使用唯一临时文件 + rename，避免半截 JSON；同一 store 的文档写入串行化，并行批次不会用旧快照覆盖新快照。
- HTTP 轮询返回的块 HTML 按内容哈希缓存，未变化段落不会重复执行 marked + sanitize-html；缓存有上限并在超限时清空。

## 安全边界

- 只接受 http/https；解析 DNS 后拒绝私网、回环、链路本地、CGNAT、组播、云 metadata；每次重定向重新校验；自定义 lookup 关闭 DNS rebinding 窗口。
- 页面 HTML 只在服务端经过 Readability/Turndown；前端渲染的 HTML 由 `sanitize-html` 白名单过滤。
- HTTP 路由只允许回环请求，并校验 Origin / Sec-Fetch-Site。
- 不发送遥测；默认模型调用走 DSH 默认模型，无需独立 API key。设置 `DSH_BILINGUAL_OPENAI_BASE_URL` 后正文会发往该端点，密钥只从环境变量读取。

## 测试

- `npm test`：切分、保护、提示词解析、缓存、术语表、抓取安全、正文抽取、PDF/DOCX/PPTX/EPUB 导入、store/translator 集成、Agent 工具。
- `npm run verify`：本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存，端到端检查。
- CI：Node 22/24 矩阵，`npm ci`、语法检查、构建、测试、verify、`npm pack --dry-run`。
