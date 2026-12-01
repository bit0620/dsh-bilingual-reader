# dsh-bilingual-reader v0.1.1 / 阅读体验与翻译速度

v0.1.1 把默认阅读方式改成“上下对照”：译文紧跟在每一段原文下面，和 README 里承诺的沉浸式阅读一致；同时让翻译并行运行、进度逐段呈现。

v0.1.1 makes inline bilingual reading the default — the translation sits directly under each paragraph — and speeds up translation with bounded concurrency and incremental progress rendering.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- 版本：`0.1.1`
- 升级：`dsh plugin --profile web add dsh-bilingual-reader` 或重新安装 GitHub 源

## 变化 / Changes

- **上下对照成为默认视图**：原文在上、译文紧随其下；新增“上下 / 对照 / 原文 / 译文”四个视图，选择会记在浏览器里。
- **边译边读**：轮询只替换发生变化的那几个段落，不再整页重绘；滚动位置和文本选择不会被打断。
- **并行翻译**：默认同时跑 2 个批次（`DSH_BILINGUAL_CONCURRENCY` 可调，范围 1–4），长文完成得更快；进度仍按批次保存。
- **缓存一致性**：一轮翻译固定使用开始时的术语表哈希，运行中修改术语表不会把结果写到错误的缓存键；保护片段重试成功后会清掉旧警告。
- **并发写入更稳**：文档写入串行化，临时文件名加入随机后缀，避免并行批次在 Windows 上互相覆盖。

## 验证 / Verification

- 36 项单测：新增批量并发上限、运行中术语表哈希一致性两项；原有切分、保护、提示词、缓存、术语表、SSRF、抽取、store/translator 测试全部通过。
- `npm run verify`：本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存，端到端通过。
- 本地演示 UI：默认 `上下` 视图；翻译过程中检查了 DOM 节点，未变化的代码块保持同一个节点，只有译文段落被替换。
- GitHub Actions Node 22/24 矩阵与 `npm pack --dry-run` 通过。

## 兼容性 / Compatibility

- 环境变量新增 `DSH_BILINGUAL_CONCURRENCY`（默认 `2`）。
- 文档格式和缓存格式不变；0.1.0 的文档可以直接打开。
- 仅支持 DSH `>=0.2.0 <0.3.0`、Node.js `>=22.12`。
