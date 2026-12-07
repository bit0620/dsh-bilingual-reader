# dsh-bilingual-reader v0.2.1 / 翻译正确性与任务生命周期修复

v0.2.1 修复了一组会让用户拿到“看似成功、实际已损坏”译文的问题：金额和不等式被当成公式或 HTML、批量译文错位、丢失链接的坏译文进入缓存、短术语误命中，以及运行中重试丢失、删除后文档复活。

v0.2.1 fixes silent translation corruption: currency and inequality text was protected as math/HTML, batch entries could be misaligned, degraded translations were cached, short glossary terms matched inside unrelated words, and retry/delete during a running job could lose data.

- GitHub: <https://github.com/bit0620/dsh-bilingual-reader>
- npm: <https://www.npmjs.com/package/dsh-bilingual-reader>
- 版本：`0.2.1`
- 升级：`dsh plugin --profile web add dsh-bilingual-reader@0.2.1`

## 变化 / Changes

- **占位符保护**：`$5 ... $9` 这类金额对不再被当成行内公式，`x < 5 and y > 3` 不再被当成 HTML；`<https://…>` 与带 URL 的 `<a href="…">` 不再产生嵌套 token。还原阶段最多展开 5 轮，嵌套或循环 token 会进入 `missing` 并触发警告。
- **批量条数校验**：一次请求返回的译文条数必须与段落数一致；多一条或少一条都会判失败并逐段回退，不再静默错位或丢段。
- **缓存完整性**：丢失保护片段（链接、行内代码、公式）的降级译文不再写入缓存；命中缓存时会校验保护片段，坏条目会被剔除并重新翻译。
- **术语匹配**：英文术语按词边界匹配，`AI` 不再命中 `Spain`，`in` 不再命中 `raining`；术语表满额时仍可更新已有术语。
- **任务生命周期**：删除运行中的文档会先中止任务，目录不会被后台写入复活；运行中调用重试接口返回 409，不再被旧任务快照覆盖；重启后未开始的 `pending` 文档会标记为已中断。

## 验证 / Verification

- 62 项单测全部通过（新增占位符、批量条数、缓存自愈、术语匹配、任务生命周期用例）。
- `npm run verify`：本地 HTTP fixture → 抓取 → 翻译 → 导出 → 缓存，端到端通过。
- `npm pack --dry-run`：33 个文件，包含新增的 `src/terms.js`。
- 浏览器冒烟：粘贴文本 → 翻译完成，金额、比较符、autolink 与 `<a>` 均正常，无 token 泄漏。

## 兼容性 / Compatibility

- 不新增或删除 HTTP 路由；`POST /docs/:id/retry` 与单段重试在任务进行中现在返回 **409**。
- 缓存键格式不变；旧缓存命中时会校验保护片段，坏条目会被惰性剔除并重译，正常条目继续命中。
- 英文术语匹配变严格；需要匹配派生词时会把对应形式单独加入术语表。
- 仍要求 DSH `>=0.2.0 <0.3.0`、Node.js `>=22.12`。

## 说明 / Notes

- 批量条数不一致时改为逐段请求，token 成本会上升，但结果不会错位。
- 模型持续丢失保护片段时，该段每次都会重新请求并保留警告，这是有意的失败可见化。
