# dsh-bilingual-reader v0.2.0 / 粘贴文本、阅读箱与质量提示

v0.2.0 补齐了“抓不到网页时怎么办”：可以直接粘贴 Markdown 或纯文本翻译；网页文档可以把原文一键交给 `dsh-reading-inbox` 归档；译文漏用术语或疑似未翻译时会标记出来。

v0.2.0 adds a paste-text mode, a one-click handoff to `dsh-reading-inbox`, glossary/untranslated quality warnings, persisted text-size controls and a render cache for polling.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- 版本：`0.2.0`
- 升级：`dsh plugin --profile web add dsh-bilingual-reader@0.2.0`

## 变化 / Changes

- **粘贴文本**：侧栏可在“网页链接 / 粘贴文本”之间切换，直接翻译 Markdown 或纯文本；标题取第一行，文档照常保存、导出和重试。上限由 `DSH_BILINGUAL_MAX_TRANSLATE_CHARS` 控制（默认 20,000 字符），支持 Ctrl/Cmd+Enter 提交。
- **阅读箱集成**：检测到 `dsh-reading-inbox` 时，网页文档页显示“存入阅读箱”，通过阅读箱已有的 `?clip=<url>` 入口归档原文；粘贴文本文档不显示该按钮。
- **翻译质量提示**：译文与原文相同（长文本）、或术语表指定译法没有出现在译文中时，给该段加“可能未翻译 / 术语未命中”徽标；不改变通过状态，只提示复核。徽标旁的“重试此段”会绕过缓存重新翻译该段。
- **缓存也做质量检查**：命中的缓存译文同样会检查术语和未翻译情况，不会因为命中缓存而跳过提示。
- **术语表导入/导出**：术语表弹窗支持导出 JSON 和导入 JSON，导入按 source 合并（新增/更新/跳过计数），适合备份和换机器。
- **阅读字号与位置**：顶栏 A− / A / A+，90%–130% 五档，选择保存在 localStorage；每篇文档保存滚动位置，重新打开回到上次处。再次打开侧栏自动恢复上次文档，`?doc=<id>` 可深链到指定文档，`?url=<链接>&start=1` 可直接开始翻译。
- **打印**：文档页新增“打印”，打印样式隐藏导航、输入区、侧栏和操作按钮，按上下对照排版。
- **复制译文**：一键复制全部译文 Markdown，适合贴进笔记或对话。
- **无障碍**：进度条使用 `progressbar` 语义并同步进度值；输入方式按钮使用 `aria-pressed`；补充刷新按钮标签。
- **渲染性能**：轮询返回的块 HTML 按内容哈希缓存（上限 2000），未变化段落不再重复执行 marked + sanitize-html。

## 验证 / Verification

- 47 项单测：新增质量检查、粘贴文本路由、单段强制重试、术语表导入/导出、文档列表/导出/删除、跨站请求拒绝；全部通过。
- `npm run verify`：本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存，端到端通过。
- 本地 UI 实测：粘贴文本标题/段落/代码块切分正确；字号 110% 刷新后保持；术语未命中徽标显示；无阅读箱时“存入阅读箱”保持隐藏。
- 本地 `npm pack --dry-run` 通过；提交后由 GitHub Actions Node 22/24 矩阵复核。

## 兼容性 / Compatibility

- 新增 HTTP 入口 `POST /dsh-bilingual-reader/api/read-text`，供界面使用；Agent 工具不变。
- 文档、缓存和术语表格式不变；0.1.x 的文档可以直接打开。
- 仍要求 DSH `>=0.2.0 <0.3.0`、Node.js `>=22.12`。

## 说明 / Notes

- “存入阅读箱”只传递原文 URL，不复制双语正文；阅读箱负责归档与检索，双语阅读负责翻译与对照。
- 质量提示是启发式检查，不会因为提示而阻断导出或缓存。
