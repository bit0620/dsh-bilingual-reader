# DSH Bilingual Reader

[中文](README.md) | **English**

> **Read the web, documents and chat bilingually: the translation sits under each paragraph while code, formulas, links and tables stay intact.** A local-first reading workbench for DeepSeek Harness.

[![test](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml/badge.svg)](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.12-2f6f4f)](package.json)
[![dsh](https://img.shields.io/badge/dsh-0.2.3%2B%20%7C%200.3.0--rc.3%2B-1f6feb)](package.json)

![Bilingual reader: translation directly under each paragraph, code blocks intact, glossary and cache](docs/demo.jpg)

## Why

DSH already has 297 translation-related plugins, but most cover a single entry point: selection translation, assistant-reply translation, PDF translation, or paper/book reading. **None completes the chain from an arbitrary web article to clean text, paragraph-level bilingual output, a glossary, a cache, export, and agent tools.**

This plugin replicates the core experience of Immersive Translate and Read Frog, but in a DSH-native way:

- **Bilingual next to the original** — every paragraph keeps its translation underneath; no separate translation window.
- **Translation in the conversation** — right-click a selection in an assistant reply to translate it, then copy it or insert it into the composer; each reply also has its own **译** button so you translate only what you want, and the original always stays.
- **Web page, text or document** — fetch a public article, switch to **Paste text** when a login wall or SPA blocks extraction, or upload a PDF / DOCX / PPTX / EPUB / HTML / Markdown file; PDF and PPTX keep page anchors, DOCX keeps heading levels and tables, EPUB imports its chapters in spine order, and HTML is extracted through the article reader.
- **Read while it translates** — finished paragraphs appear in place, and progress updates replace only the blocks that changed, so your scroll position stays put.
- **Structure preserved** — code blocks, inline code, LaTeX, link URLs, tables and heading levels are protected; dropped tokens are detected and retried.
- **Token-efficient** — blocks are batched into one request; translations are cached by `original + target language + glossary hash`; the usage panel shows model calls, input/output tokens and the cache hit rate.
- **Reusable** — a glossary enforces consistent terms, and translations that miss a required term or look untranslated are flagged for review; bilingual Markdown exports; agents read and write the same data.
- **Local-first** — data lives in `~/.dsh-bilingual-reader/`; no telemetry. It uses the DSH model by default, so no extra API key is needed; an OpenAI-compatible endpoint is optional.

## Install

Requires **DSH >= 0.2.3 < 0.4.0 (including 0.3.0-rc.3 prereleases)** and **Node.js >= 22.12**.

From npm:

```sh
dsh plugin --profile web add dsh-bilingual-reader
```

From GitHub:

```sh
dsh plugin --profile web add github:Bit0620/dsh-bilingual-reader
```

Local development:

```sh
dsh plugin --profile web add file:C:/path/to/dsh-bilingual-reader
```

Restart DSH and open **Bilingual Reader** in the sidebar. The plugin uses the **DSH default model**, so no separate API key is required. If the profile has no model, the UI explains it; already translated documents remain readable.

## Usage

### In the conversation

- **Selection translation** — select text in an assistant reply and right-click. A card shows the translation, with **Copy** and **Insert into composer** actions. Plain selection stays with `dsh-message-quotes`; this plugin only claims the context menu when a selection exists.
- **Per-reply bilingual** — every assistant reply gets a **译** action. The first click appends a translation block and keeps the original; click **原文** to collapse it or `×` to clear it. Long replies are chunked at 3,500 characters; only the first 20,000 characters are translated and the block says so.
- Both paths use the same plain-text endpoint and share the reader's glossary and cache, so a cached selection makes no model call.

### Sidebar

Paste a public article URL, choose the target language (Simplified Chinese, Traditional Chinese, English, Japanese, Korean) and click **Read and translate**. If a page cannot be extracted, switch to **Paste text** and translate Markdown or plain text directly; or switch to **Upload document** and pick a PDF, DOCX, PPTX, EPUB, HTML, Markdown or plain-text file. PDFs get a `## 第 N 页` anchor per page and PPTX presentations one per slide (the reader's page-heading format, kept in the Chinese UI); PPTX also keeps titles, bullets and tables, DOCX keeps heading levels, lists, tables and bold text, EPUB imports chapters in spine order, and HTML is extracted through the article reader. Every format stays fully viewable, searchable and exportable.

- **Usage** — the top-bar **Usage** button shows the engine, model calls, input/output/total tokens, cache entries and hit rate, plus the glossary count.

- **Inline** (default) — the translation sits directly under each paragraph, best for narrow windows and immersive reading.
- **Bilingual** — original on the left, translation on the right.
- **Original** / **Translation** — single-column reading; the view choice is remembered.
- **Text size and position** — A− / A / A+ in the top bar; the setting is remembered, and each document reopens at your last scroll position. Opening the sidebar again resumes the last document; `?doc=<id>` opens a specific one, `?url=<link>` prefills a URL, and `start=1` begins translation.
- **Glossary** — add terms such as `token → 令牌`; translations must use them, **Retry this block** bypasses the cache for a fresh attempt, and JSON import/export makes the glossary easy to back up or move.
- **Export bilingual Markdown** — headings, lists, tables and code blocks are kept.
- **Find and outline** — `/` or Ctrl/Cmd+F searches the original and translation with highlighted, counted hits; `t` opens an outline that jumps by heading and lists every paragraph that needs review.
- **Keyboard** — `1`–`4` switch views, `j` / `k` move by paragraph, `g` / `G` jump to top / bottom, `?` shows help.
- **Print** — reader layout with navigation, sidebar and action buttons hidden.
- **Copy translations** — copy all translated blocks as Markdown for notes or chat.
- **Retry failed blocks** — completed blocks are not translated again.

### Command

```sh
/bilingual https://example.com/article
/bilingual https://example.com/article zh-TW
```

The command returns a document id immediately; translation continues in the background.

### Agent tools

| Tool | Purpose |
| --- | --- |
| `bilingual_read_url` | Fetch a public page, extract the article, translate and store a bilingual document; waits by default, `wait=false` for long reads |
| `bilingual_translate` | Translate Markdown/plain text; `bilingual=true` returns original + translation |
| `bilingual_translate_document` | Translate a local PDF / DOCX / PPTX / EPUB / Markdown / text file; waits by default, `wait=false` for long documents |
| `bilingual_status` | Show progress, failed blocks and partial translations |
| `bilingual_glossary` | List, add or remove glossary terms |

## How it works

1. `fetchHtml` fetches the page with manual redirects, per-hop SSRF checks, DNS-rebinding protection and GBK/Big5 charset detection. Uploaded PDFs are text-extracted per page with `unpdf`; DOCX goes through `mammoth` and the same Turndown rules. PPTX and EPUB are unpacked with `jszip`: PPTX reads DrawingML text runs and tables in slide order, while EPUB follows the OPF spine and converts each XHTML chapter to Markdown.
2. Readability extracts the article; Turndown converts it to Markdown.
3. `segmentMarkdown` splits it into blocks: headings, paragraphs, lists, tables and quotes are translatable; code fences, rules and image-only blocks are skipped.
4. `protectInline` replaces inline code, LaTeX, link URLs, bare URLs and HTML tags with `⟦n⟧` tokens.
5. Up to 6 blocks / 3500 characters are sent per request; the model must return an ordered JSON array. A failed batch falls back to single-block requests, and 2 batches run at a time by default.
6. Tokens are restored, heading prefixes are repaired, and translations are written to the cache by content hash; provider usage is folded into the global token tally.
7. Documents live under `~/.dsh-bilingual-reader/docs/<id>/`; the UI defaults to inline bilingual view and exports bilingual Markdown.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DSH_BILINGUAL_READER_DIR` | `~/.dsh-bilingual-reader` | Data directory |
| `DSH_BILINGUAL_TARGET_LANG` | `zh-CN` | Default target language |
| `DSH_BILINGUAL_BATCH_BLOCKS` | `6` | Max blocks per request |
| `DSH_BILINGUAL_BATCH_CHARS` | `3500` | Max characters per request |
| `DSH_BILINGUAL_CONCURRENCY` | `2` | Concurrent translation batches (1–4) |
| `DSH_BILINGUAL_MAX_BLOCKS` | `400` | Max blocks per document |
| `DSH_BILINGUAL_MAX_TRANSLATE_CHARS` | `20000` | Pasted-text and ad-hoc translation limit |
| `DSH_BILINGUAL_MAX_BYTES` | `5242880` | Page size cap |
| `DSH_BILINGUAL_MAX_UPLOAD_BYTES` | `15728640` | Upload size cap |
| `DSH_BILINGUAL_MAX_MARKDOWN_CHARS` | `400000` | Markdown character cap (truncated beyond it) |
| `DSH_BILINGUAL_ENGINE` | `dsh` | Engine: `dsh` (default model) or `openai` |
| `DSH_BILINGUAL_OPENAI_BASE_URL` | empty | OpenAI-compatible endpoint; setting it enables that engine |
| `DSH_BILINGUAL_OPENAI_MODEL` | empty | Model name for the compatible endpoint |
| `DSH_BILINGUAL_OPENAI_API_KEY` | empty | Key for the compatible endpoint (environment only) |
| `DSH_BILINGUAL_CACHE_LIMIT` | `20000` | Cache entry cap |
| `DSH_BILINGUAL_GLOSSARY_LIMIT` | `500` | Glossary term cap |
| `DSH_BILINGUAL_TIMEOUT_MS` | `20000` | Fetch timeout |
| `DSH_BILINGUAL_MODEL_TIMEOUT_MS` | `120000` | Per-request model timeout (OpenAI-compatible engine) |
| `DSH_BILINGUAL_PROXY` | environment proxy | Fetch proxy |
| `DSH_BILINGUAL_ALLOW_PRIVATE` | `0` | Allow private hosts (tests only) |
| `DSH_BILINGUAL_BLOCK_FAKE_IP` | `0` | Reject 198.18/15 fake-IPs (breaks Clash TUN) |

## Security and privacy

- http/https only; loopback, private, link-local, CGNAT, multicast and cloud-metadata hosts are rejected, and every redirect is re-checked.
- Rendered HTML is filtered through a `sanitize-html` allowlist; HTTP routes are loopback-only.
- Article text is never uploaded to the plugin's own service; no telemetry. Model calls go through the DSH provider by default. If you set `DSH_BILINGUAL_OPENAI_BASE_URL`, article text is sent to that endpoint instead, and the key is read from the environment only.
- Cache and glossary are local JSON files that can be backed up or deleted.

## Limitations

- Public pages only; login walls, SPAs and anti-bot pages may fail extraction. Switch to **Paste text** to translate the body directly.
- Documents: PDF / DOCX / PPTX / EPUB / HTML / Markdown / plain text. Scanned PDFs (OCR) are not supported.
- In-conversation translation is **opt-in per reply**: nothing is translated automatically and the original is never rewritten.
- Translation quality depends on the DSH default model; malformed batch responses fall back to single blocks.
- Cache entries are shared across documents; changing the glossary produces new cache keys.

## FAQ

**Does this conflict with `dsh-reading-inbox`?** No. The inbox saves, organizes, searches and annotates; the bilingual reader fetches the article, translates it and shows the parallel text. With both installed, web documents get a **Save to reading inbox** action.

**What content is supported?** Public web pages, pasted Markdown/plain text, and PDF, DOCX, PPTX, EPUB and Markdown files. Scanned PDFs are not supported.

**Does it conflict with `dsh-think-translate` / `dsh-bilingual`?** No, and it does not duplicate them. Those translate whole replies automatically; this plugin translates nothing until you click **译** on one reply, and it shares the reader's glossary and cache. Plain selection belongs to `dsh-message-quotes`; this plugin only takes over the context menu when text is selected.

**Which model does it use?** The DSH default model, with no separate API key. If the profile has no model, the UI explains it; translated documents remain readable.

**What does "glossary miss" mean?** The translation did not use the target term configured in the glossary. Edit the term and click **Retry this block** to bypass the cache for that block.

**Where is the data?** `~/.dsh-bilingual-reader/` by default, containing documents, cache and glossary; override it with `DSH_BILINGUAL_READER_DIR`.

## Development

```sh
npm install
npm test          # 99 tests: segmentation, reply chunking, protection, prompts, cache, glossary and term matching, quality checks, security, store/translator, job lifecycle, HTTP routes, PDF/DOCX/PPTX/EPUB/HTML import, agent tools
npm run verify    # local HTTP fixture → fetch → translate → export → cache; also selection translation, PDF/DOCX/PPTX/EPUB import and token accounting
npm run dev       # local UI with a demo model: http://127.0.0.1:4183/dsh-bilingual-reader/
```

Demo article for `npm run dev`: `http://127.0.0.1:4183/demo-article.html`.

Architecture and data layout: [docs/architecture.md](docs/architecture.md).

## Related

- [dsh-reading-inbox](https://github.com/bit0620/dsh-reading-inbox) — a local read-later inbox. When both plugins are installed, web documents get a **Save to reading inbox** action that hands the original URL to the inbox for archiving and search.

## Inspiration

Product shape inspired by [Immersive Translate](https://github.com/immersive-translate/immersive-translate), [Read Frog](https://github.com/tomode1/read-frog), [NextAI Translator](https://github.com/nextai-translator/nextai-translator) and [Saladict](https://github.com/crimx/ext-saladict). The implementation is independent; no affiliation.

## Release notes

- [v0.4.1](docs/release-v0.4.1.md): support uploading local HTML / HTM files and extracting their article body before translation.
- [v0.4.0](docs/release-v0.4.0.md): PPTX and EPUB import (slide anchors, titles, bullets and tables; EPUB chapters in spine order) and `engines.dsh` tightened to `>=0.2.3`.
- [v0.3.0](docs/release-v0.3.0.md): in-conversation selection and per-reply translation, PDF/DOCX import, a usage panel (tokens and cache hit rate), and the `bilingual_translate_document` tool.
- [v0.2.2](docs/release-v0.2.2.md): find-in-document, outline and review navigation, keyboard shortcuts, plus fixes for polling races, inherited scroll and deep-link syncing.
- [v0.2.1](docs/release-v0.2.1.md): fixes for currency/inequality/nested protected fragments, misaligned batch translations, poisoned cache reuse, and retry/delete during a running job; 62 tests.
- [v0.2.0](docs/release-v0.2.0.md): paste-text mode, reading-inbox handoff, translation quality warnings, text-size controls and a render cache.
- [v0.1.1](docs/release-v0.1.1.md): inline bilingual view by default, incremental progress rendering, parallel batches, cache and write consistency fixes.
- [v0.1.0](docs/release-v0.1.0.md): first release — web/document bilingual reading, glossary, cache, export and agent tools.

## License

MIT
