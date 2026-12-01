# dsh-bilingual-reader v0.1.0 / 首个版本

面向 DeepSeek Harness 的双语阅读工作台：把网页或 Markdown 文档读成“原文 + 译文”的结构化双语页面，代码、公式、链接和表格保持原样。

A bilingual reading workbench for DeepSeek Harness: read web articles or Markdown documents with the translation beside each block while code, formulas, links and tables stay intact.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- License: MIT

## 亮点 / Highlights

- **网页双语**：URL → Readability 正文 → 段落翻译 → 对照 / 原文 / 译文三种视图。
- **保结构**：代码块不翻译；行内代码、LaTeX、链接 URL、HTML 标签用占位符保护，丢失会重试。
- **省 token**：默认 6 段 / 3500 字符合并请求；按“原文 + 目标语言 + 术语表哈希”缓存。
- **术语表**：本地 `glossary.json`，翻译时强制统一译法，Agent 可增删查。
- **双语导出**：保留标题层级、列表、表格和代码块。
- **Agent 工具**：`bilingual_read_url`、`bilingual_translate`、`bilingual_status`、`bilingual_glossary`。
- **本地优先**：数据在 `~/.dsh-bilingual-reader/`，无遥测，无独立 API key，使用 DSH 默认模型。

## 安装 / Install

```sh
dsh plugin --profile web add dsh-bilingual-reader
```

或从 GitHub：

```sh
dsh plugin --profile web add github:Bit0620/dsh-bilingual-reader
```

重启 DSH，从侧栏打开“双语阅读”。

## 验证 / Verification

- 34 项单测：切分、保护、提示词解析、缓存、术语表、SSRF、正文抽取、store/translator 集成。
- `npm run verify`：本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存，端到端通过。
- GitHub Actions Node 22/24 矩阵、`npm pack --dry-run` 全部通过。
- 独立 `DSH_HOME` + `dsh plugin add` 安装后，`--dump-config` 能组合出插件条目。

## 限制 / Limitations

- 只支持公开页面；登录墙、SPA、反爬页可能提取失败。
- 第一版不做 PDF / EPUB / DOCX 版面翻译、浏览器扩展、对话回复翻译。
- 翻译质量取决于 DSH 默认模型；批量解析失败会降级到单段。
- 缓存按段落跨文档共享；修改术语表会产生新的缓存键。
