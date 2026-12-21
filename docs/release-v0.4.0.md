# dsh-bilingual-reader v0.4.0 / PPTX 与 EPUB 导入

v0.4.0 补齐编辑器与电子书两种常见文档：演示文稿按幻灯片导入，EPUB 按书脊章节导入；同时把 `engines.dsh` 收紧到带宿主路由准入的版本。

v0.4.0 adds presentations and e-books: PPTX decks import slide by slide and EPUB books import chapter by chapter. `engines.dsh` is tightened to DSH releases that gate plugin HTTP routes through host admission.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- 版本：`0.4.0`
- 升级：`dsh plugin --profile web add dsh-bilingual-reader@0.4.0`

## 变化 / Changes

- **PPTX 导入**：侧栏「上传文档」和 `bilingual_translate_document` 现在接受 `.pptx`。按 `presentation.xml` 的幻灯片顺序（缺失时按文件名序号）读取每页，生成 `## 第 N 页` 锚点；标题占位符输出为 `### 标题`，项目符号与层级转为 Markdown 列表，PowerPoint 表格转为 GFM 表格；幻灯片编号、日期、页眉页脚不计入正文。文档标题取自 `docProps/core.xml` 的 `dc:title`，没有时回退到文件名。
- **EPUB 导入**：读取 `META-INF/container.xml` 指向的 OPF，按书脊顺序导入 XHTML 章节（跳过 `linear="no"` 的导航页），沿用与网页/DOCX 相同的 Turndown 规则，保留标题、加粗、列表与表格；章节 `<title>` 不会再混进正文。书名取自 `dc:title`，没有时回退到文件名。
- **界面与工具**：上传选择器接受 `.pptx` / `.epub` 及对应 MIME 类型，文档来源标签新增 `PPTX` / `EPUB`；`bilingual_translate_document` 的说明与系统提示同步列出这两种格式。
- **错误处理**：损坏的压缩包、缺少 `content.opf`、没有任何可提取文字的 PPTX / EPUB 都返回 `ImportError`（HTTP 400）；不会把损坏文件当成文本送进模型。
- **DSH 版本范围**：`engines.dsh` 现为 `>=0.2.3 <0.3.0 || >=0.3.0-rc.3 <0.4.0`，不再允许缺少宿主路由准入保护的 DSH 0.2.0–0.2.2；这同时满足 awesome-dsh-plugin 列表移除安全提示的条件。

## 验证 / Verification

- 98 项单测、`npm run verify`、`npm pack --dry-run` 通过。
- 新增 `test/fixtures/slides.pptx`（2 页：标题、正文、两级项目符号、表格）与 `test/fixtures/book.epub`（OPF 书脊 2 章 + 非书脊导航页），覆盖：`documentKind` 识别、幻灯片顺序与锚点/标题/列表/表格、无标题回退文件名、EPUB 书脊顺序与导航页跳过、损坏/空/缺清单压缩包拒绝；路由层新增原始 PPTX 上传测试；工具层新增 PPTX 翻译测试；`npm run verify` 增加 PPTX 与 EPUB 导入检查。

## 兼容性 / Compatibility

- 新增直接依赖 `jszip`（`^3.10.1`，按需动态导入）。旧文档、缓存、术语表格式不变。
- 文档 `meta` 新增 `source: "pptx" | "epub"`；PPTX 带 `slides`，EPUB 带 `chapters`。
- 要求 DSH `>=0.2.3 <0.3.0 || >=0.3.0-rc.3 <0.4.0`，Node.js `>=22.12`。
- `/api/health` 的 `version` 字段为 `0.4.0`。

## 说明 / Notes

- PPTX 只提取文本层与表格：图表、SmartArt、图片、演讲者备注暂不导入。
- EPUB 只导入书脊里的文字章节：封面与插图不导出，需要 OCR 的扫描版 PDF 仍不支持。