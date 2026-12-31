# DSH 双语阅读

**中文** | [English](README.en.md)

> **把网页、文档和对话读成双语：原文和译文贴着排，代码、公式、链接和表格保持原样。** 面向 DeepSeek Harness 的本地优先阅读工作台。

[![test](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml/badge.svg)](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.12-2f6f4f)](package.json)
[![dsh](https://img.shields.io/badge/dsh-0.2.3%2B%20%7C%200.3.0--rc.3%2B-1f6feb)](package.json)

![双语阅读界面：上下对照，译文在每段原文下方，代码块保持原样，术语表与缓存](docs/demo.jpg)

## 为什么做这个

DSH 里已经有 297 个和翻译相关的插件，但大多只覆盖一个入口：选中文本翻译、助手回复翻译、PDF 翻译，或者论文/书籍阅读。**没有一个把“任意网页文章 → 干净正文 → 段落级双语 → 术语表 → 缓存 → 导出 → Agent 工具”这条链路做完整。**

这个插件复刻的是 Immersive Translate / 陪读蛙最核心的体验，但按 DSH 的方式做：

- **双语贴着原文**：每段原文下方就是译文，不跳转到另一个翻译窗口。
- **会话里也能译**：选中助手回复右键即可划词翻译，结果可以复制或插入输入框；每条回复还有独立的「译」按钮，只翻译你想看的那一条，原文始终保留。
- **网页、文本或文档**：公开文章直接抓正文；登录墙、SPA 可以切到“粘贴文本”；PDF / DOCX / PPTX / EPUB / HTML / Markdown 直接上传，PDF / PPTX 保留页码，DOCX 保留标题层级与表格，EPUB 按章节导入，HTML 走正文抽取。
- **边译边读**：完成的段落立即出现，进度更新只替换变化的段落，不会重置滚动位置。
- **保结构**：代码块、行内代码、公式、链接 URL、表格、标题层级不翻译；模型丢失保护片段会被检测并重试。
- **省 token**：多段合并成一次请求；按“原文 + 目标语言 + 术语表哈希”缓存，重复段落不再调用模型；用量面板显示模型调用次数、输入/输出 token 与缓存命中率。
- **可沉淀**：术语表强制统一译法，译文没用上指定术语或疑似未翻译时会标记出来；双语 Markdown 可导出；Agent 可以读写同一份数据。
- **本地优先**：数据在 `~/.dsh-bilingual-reader/`，不发送遥测；默认用 DSH 模型，无需额外 API key，也可选 OpenAI 兼容端点。

## 安装

要求 **DSH >= 0.2.3 < 0.4.0（支持 0.3.0-rc.3 预发布）**、**Node.js >= 22.12**。

从 npm 安装：

```sh
dsh plugin --profile web add dsh-bilingual-reader
```

直接从 GitHub 安装：

```sh
dsh plugin --profile web add github:Bit0620/dsh-bilingual-reader
```

本地开发：

```sh
dsh plugin --profile web add file:C:/path/to/dsh-bilingual-reader
```

安装后重启 DSH，侧栏会出现“双语阅读”。插件使用 **DSH 默认模型**，不需要额外配置 API key；如果 profile 没有可用模型，界面会提示，已翻译的文档仍可浏览。

## 使用

### 会话里

- **划词翻译**：在助手回复里选中一段文字，右键（或长按触发右键菜单）→ 卡片里直接给出译文。译文可以复制，也可以一键插入输入框继续追问。普通选区仍归 `dsh-message-quotes`，两边不会抢同一个手势。
- **单条回复双语**：每条助手回复的操作栏多一个「译」按钮。点一次追加译文块，原文保留；再点「原文」收起，`×` 清除。译文按 3500 字符切块请求，超长回复只译前 20000 字并明确提示。
- 划词与回复翻译都走同一个纯文本接口，和阅读器共享术语表与缓存；命中缓存时不调用模型。

### 侧栏

粘贴公开网页链接，选择目标语言（简体中文 / 繁體中文 / English / 日本語 / 한국어），点击“读取并翻译”；抓不到正文的页面可以切到“粘贴文本”，直接翻译 Markdown 或纯文本；也可以切到“上传文档”，选择 PDF、DOCX、PPTX、EPUB、HTML、Markdown 或纯文本文件。PDF 按页、PPTX 按幻灯片生成 `## 第 N 页` 锚点（PPTX 保留标题、列表与表格）；DOCX 保留标题层级、列表、表格和加粗；EPUB 按书脊顺序导入章节；HTML 文件按正文抽取。所有格式都能照常对照、查找、导出。

- **用量**：顶栏“用量”显示翻译引擎、模型调用次数、输入/输出/合计 token、缓存条目与命中率；术语表条数也在同一处。
- **上下**（默认）：原文在上，译文紧随其下，适合窄窗口和沉浸阅读。
- **对照**：左原文、右译文。
- **原文** / **译文**：单栏阅读；视图选择会记住。
- **字号与位置**：顶栏 A− / A / A+ 调整正文大小，选择会记住；每篇文档的阅读位置也会保存，重新打开回到上次处。
- **继续阅读**：再次打开侧栏会自动恢复上次文档；也支持 `?doc=<id>` 直接打开某一篇，`?url=<链接>` 预填链接，加 `start=1` 可直接开始翻译。
- **术语表**：添加 `token → 令牌` 这类术语，翻译时强制使用；质量提示旁的“重试此段”会绕过缓存重新翻译该段；支持 JSON 导入/导出，方便备份和换机器。
- **导出双语 Markdown**：保留标题、列表、表格和代码块。
- **查找与目录**：`/` 或 Ctrl/Cmd+F 在原文和译文中查找，命中高亮并计数；`t` 打开目录，按标题层级跳转，底部列出全部待复核段落。
- **快捷键**：`1`–`4` 切换视图，`j` / `k` 翻段，`g` / `G` 到顶部 / 底部，`?` 查看帮助。
- **打印**：按阅读版式输出，自动隐藏导航、侧栏和操作按钮。
- **复制译文**：一键复制全部译文 Markdown，方便贴进笔记或对话。
- 失败的段落可以“重试失败段”，不会重跑已完成的段落。

### 命令

```sh
/bilingual https://example.com/article
/bilingual https://example.com/article zh-TW
```

命令会立即返回文档 id，翻译在后台进行，可在侧栏查看进度。

### Agent 工具

| 工具 | 作用 |
| --- | --- |
| `bilingual_read_url` | 抓取公开网页、提取正文、翻译并保存双语文档；默认等待完成，长文可 `wait=false` |
| `bilingual_translate` | 翻译一段 Markdown/纯文本；`bilingual=true` 返回原文 + 译文 |
| `bilingual_translate_document` | 翻译本机 PDF / DOCX / PPTX / EPUB / Markdown / 文本文件；默认等待完成，长文可 `wait=false` |
| `bilingual_status` | 查看文档进度、失败段落和部分译文 |
| `bilingual_glossary` | 术语表 list / add / remove |

## 工作原理

1. `fetchHtml` 抓取页面：手动重定向、逐跳 SSRF 校验、DNS rebinding 防护、GBK/Big5 字符集检测。上传的 PDF 用 `unpdf` 按页抽取文字；DOCX 用 `mammoth` 转 HTML 后走同一套 Turndown 规则；PPTX 与 EPUB 用 `jszip` 解包，PPTX 按幻灯片顺序读 DrawingML 文本与表格，EPUB 按 OPF 书脊顺序读取 XHTML 章节后转 Markdown。
2. Readability 抽取正文，Turndown 转成 Markdown。
3. `segmentMarkdown` 按块切分：标题、段落、列表、表格、引用可翻译；代码块、分隔线、纯图片跳过。
4. `protectInline` 把行内代码、LaTeX、链接 URL、裸 URL、HTML 标签替换成 `⟦n⟧` 占位符。
5. 默认每 6 段 / 3500 字符合并成一次模型请求，要求返回同序 JSON 数组；失败拆成单段重试。默认同时跑 2 个批次。
6. 译文恢复占位符；标题补回 `#` 前缀；按内容哈希写入缓存。provider 报告的 usage 累加到全局 token 计数。
7. 文档写入 `~/.dsh-bilingual-reader/docs/<id>/`，前端默认以“上下对照”逐段呈现，导出时生成双语 Markdown。

## 配置

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `DSH_BILINGUAL_READER_DIR` | `~/.dsh-bilingual-reader` | 数据目录 |
| `DSH_BILINGUAL_TARGET_LANG` | `zh-CN` | 默认目标语言 |
| `DSH_BILINGUAL_BATCH_BLOCKS` | `6` | 每次请求最多段落数 |
| `DSH_BILINGUAL_BATCH_CHARS` | `3500` | 每次请求最多字符数 |
| `DSH_BILINGUAL_CONCURRENCY` | `2` | 同时翻译的批次数（1–4） |
| `DSH_BILINGUAL_MAX_BLOCKS` | `400` | 单篇最多段落数 |
| `DSH_BILINGUAL_MAX_TRANSLATE_CHARS` | `20000` | 粘贴文本 / 即时翻译字符上限 |
| `DSH_BILINGUAL_MAX_BYTES` | `5242880` | 页面大小上限 |
| `DSH_BILINGUAL_MAX_UPLOAD_BYTES` | `15728640` | 上传文件大小上限 |
| `DSH_BILINGUAL_MAX_MARKDOWN_CHARS` | `400000` | 单篇 Markdown 字符上限（超出截断） |
| `DSH_BILINGUAL_ENGINE` | `dsh` | 翻译引擎：`dsh`（默认模型）或 `openai` |
| `DSH_BILINGUAL_OPENAI_BASE_URL` | 空 | OpenAI 兼容接口地址；设置后默认启用该引擎 |
| `DSH_BILINGUAL_OPENAI_MODEL` | 空 | 兼容接口的模型名 |
| `DSH_BILINGUAL_OPENAI_API_KEY` | 空 | 兼容接口的密钥（只存在环境变量里） |
| `DSH_BILINGUAL_CACHE_LIMIT` | `20000` | 缓存条目上限 |
| `DSH_BILINGUAL_GLOSSARY_LIMIT` | `500` | 术语表条数上限 |
| `DSH_BILINGUAL_TIMEOUT_MS` | `20000` | 抓取超时 |
| `DSH_BILINGUAL_MODEL_TIMEOUT_MS` | `120000` | 单次模型请求超时（OpenAI 兼容引擎） |
| `DSH_BILINGUAL_PROXY` | 环境代理 | 抓取代理 |
| `DSH_BILINGUAL_ALLOW_PRIVATE` | `0` | 允许抓取内网（仅测试） |
| `DSH_BILINGUAL_BLOCK_FAKE_IP` | `0` | 拒绝 198.18/15 fake-IP（会破坏 Clash TUN） |

## 安全与隐私

- 只接受 http/https；拒绝回环、私网、链路本地、CGNAT、组播、云 metadata 地址；每次重定向重新校验。
- 页面渲染使用 `sanitize-html` 白名单；HTTP 路由只允许回环请求。
- 不上传正文到本插件自己的服务，不发送遥测；默认模型调用走 DSH 已配置的 provider。若显式设置 `DSH_BILINGUAL_OPENAI_BASE_URL`，正文会发往该端点，密钥只从环境变量读取。
- 缓存和术语表都是本地 JSON，可直接备份或删除。

## 限制

- 网页只支持公开页面；登录墙、SPA、反爬页可能提取失败，可以切到“粘贴文本”直接翻译正文。
- 文档支持 PDF / DOCX / PPTX / EPUB / HTML / Markdown / 纯文本；扫描版 PDF（需要 OCR）暂不支持。
- 会话内翻译是**按条开启**的：不默认自动翻译整段回复，也不改写原文。
- 翻译质量取决于 DSH 默认模型；批量解析失败会自动降级到单段。
- 缓存按段落命中，跨文档共享；修改术语表会产生新的缓存键。

## 常见问题

**和 `dsh-reading-inbox` 冲突吗？** 不冲突：阅读箱负责收藏、归档、检索和批注，双语阅读负责抓正文、翻译和对照阅读。同时安装后，双语阅读的网页文档会出现“存入阅读箱”。

**支持哪些内容？** 公开网页、粘贴的 Markdown / 纯文本，以及 PDF、DOCX、PPTX、EPUB、Markdown 文件。扫描版 PDF 暂不支持。

**和 `dsh-think-translate` / `dsh-bilingual` 冲突吗？** 不冲突，也不重复：它们面向“整段回复自动双语”，本插件默认不自动翻译任何回复，只在用户点「译」时翻译一条，并且共用阅读器的术语表和缓存。划词右键这一手势让给 `dsh-message-quotes`，本插件只在有选区时接管右键菜单。

**用的哪个模型？** DSH 默认模型，不需要单独的 API key；没有配置模型时界面会提示，已翻译文档仍可浏览。

**“术语未命中”是什么意思？** 译文没有使用术语表里为该词指定的译法。可以修改术语后点“重试此段”，会绕过缓存重新翻译该段。

**数据在哪里？** 默认 `~/.dsh-bilingual-reader/`，包括文档、缓存和术语表；可以用 `DSH_BILINGUAL_READER_DIR` 改位置。

## 开发

```sh
npm install
npm test          # 99 项单测：切分、回复分块、保护、提示词、缓存、术语表与术语匹配、质量检查、安全、store/translator、任务生命周期、HTTP 路由、PDF/DOCX/PPTX/EPUB/HTML 导入、Agent 工具
npm run verify    # 本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存；另含划词翻译、PDF/DOCX/PPTX/EPUB 导入与 token 计数
npm run dev       # 带示范模型的本地 UI：http://127.0.0.1:4183/dsh-bilingual-reader/
```

`npm run dev` 的示范文章：`http://127.0.0.1:4183/demo-article.html`。

架构与数据格式见 [docs/architecture.md](docs/architecture.md)。

## 相关项目

- [dsh-reading-inbox](https://github.com/bit0620/dsh-reading-inbox) — 本地阅读收件箱。同时安装后，双语阅读的网页文档会出现“存入阅读箱”，把原文链接交给阅读箱归档和后续检索。

## 灵感与致谢

产品形态参考 [Immersive Translate](https://github.com/immersive-translate/immersive-translate)、[陪读蛙 Read Frog](https://github.com/tomode1/read-frog)、[NextAI Translator](https://github.com/nextai-translator/nextai-translator) 和 [Saladict](https://github.com/crimx/ext-saladict)；代码为独立实现，与这些项目没有隶属关系。

## 版本说明

- [v0.4.1](docs/release-v0.4.1.md)：支持上传本地 HTML / HTM 文件，按正文抽取后翻译。
- [v0.4.0](docs/release-v0.4.0.md)：PPTX 与 EPUB 导入（幻灯片锚点、标题/列表/表格；EPUB 按书脊章节）、`engines.dsh` 收紧到 `>=0.2.3`。
- [v0.3.0](docs/release-v0.3.0.md)：会话内划词翻译与单条回复双语、PDF/DOCX 导入、用量面板（token 与缓存命中率）、`bilingual_translate_document` 工具。
- [v0.2.2](docs/release-v0.2.2.md)：文内查找、目录与待复核跳转、快捷键，修复轮询竞态、滚动继承与深链同步。
- [v0.2.1](docs/release-v0.2.1.md)：修复金额/不等式/嵌套保护片段、批量译文错位、坏缓存复用与运行中重试/删除，62 项测试。
- [v0.2.0](docs/release-v0.2.0.md)：粘贴文本、阅读箱集成、翻译质量提示、阅读字号与渲染缓存。
- [v0.1.1](docs/release-v0.1.1.md)：默认“上下对照”视图，逐段渐进更新，批量并行翻译，缓存与并发写入修正。
- [v0.1.0](docs/release-v0.1.0.md)：首个版本，网页/文档双语阅读、术语表、缓存、导出与 Agent 工具。

## License

MIT
