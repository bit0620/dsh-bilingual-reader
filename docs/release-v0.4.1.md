# dsh-bilingual-reader v0.4.1 / 本地 HTML 导入

v0.4.1 增加本地 HTML / HTM 文件上传：文件先经过正文抽取，再按现有流程分段翻译和对照阅读，适合保存下来的网页、邮件导出页和离线文档。

v0.4.1 adds local HTML / HTM uploads. The file is passed through the article extractor before the existing paragraph translation and bilingual reading flow.

- 版本：`0.4.1`
- 安装 / 升级：`dsh plugin --profile web add dsh-bilingual-reader@0.4.1`

## 变化 / Changes

- 文件选择器与 `documentKind()` 支持 `.html` / `.htm`。
- HTML 上传复用 `parseArticle()`：提取标题与正文，过滤导航和页面外壳；提取失败时给出明确错误。
- README 中英文和测试说明同步更新。

## 验证 / Verification

- `npm test`：99/99 通过（含本地 HTML 导入用例）。
- `npm run verify`：通过。

## 兼容性 / Compatibility

- 要求 Node.js >= 22.12，DSH `>=0.2.3 <0.3.0 || >=0.3.0-rc.3 <0.4.0`。
