# DSH Bilingual Reader

[中文](README.md) | **English**

> **Read the web bilingually: the translation sits under each paragraph while code, formulas, links and tables stay intact.** A local-first reading workbench for DeepSeek Harness.

[![test](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml/badge.svg)](https://github.com/bit0620/dsh-bilingual-reader/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.12-2f6f4f)](package.json)

![Bilingual reader: translation directly under each paragraph, code blocks intact, glossary and cache](docs/demo.jpg)

## Why

DSH already has 297 translation-related plugins, but most cover a single entry point: selection translation, assistant-reply translation, PDF translation, or paper/book reading. **None completes the chain from an arbitrary web article to clean text, paragraph-level bilingual output, a glossary, a cache, export, and agent tools.**

This plugin replicates the core experience of Immersive Translate and Read Frog, but in a DSH-native way:

- **Bilingual next to the original** — every paragraph keeps its translation underneath; no separate translation window.
- **Read while it translates** — finished paragraphs appear in place, and progress updates replace only the blocks that changed, so your scroll position stays put.
- **Structure preserved** — code blocks, inline code, LaTeX, link URLs, tables and heading levels are protected; dropped tokens are detected and retried.
- **Token-efficient** — blocks are batched into one request; translations are cached by `original + target language + glossary hash`.
- **Reusable** — a glossary enforces consistent terms; bilingual Markdown exports; agents read and write the same data.
- **Local-first** — data lives in `~/.dsh-bilingual-reader/`; no telemetry, no separate API key.

## Install

Requires **DSH >= 0.2.0 < 0.3.0** and **Node.js >= 22.12**.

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

### Sidebar

Paste a public article URL, choose the target language (Simplified Chinese, Traditional Chinese, English, Japanese, Korean) and click **Read and translate**.

- **Inline** (default) — the translation sits directly under each paragraph, best for narrow windows and immersive reading.
- **Bilingual** — original on the left, translation on the right.
- **Original** / **Translation** — single-column reading; the view choice is remembered.
- **Glossary** — add terms such as `token → 令牌`; translations must use them.
- **Export bilingual Markdown** — headings, lists, tables and code blocks are kept.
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
| `bilingual_status` | Show progress, failed blocks and partial translations |
| `bilingual_glossary` | List, add or remove glossary terms |

## How it works

1. `fetchHtml` fetches the page with manual redirects, per-hop SSRF checks, DNS-rebinding protection and GBK/Big5 charset detection.
2. Readability extracts the article; Turndown converts it to Markdown.
3. `segmentMarkdown` splits it into blocks: headings, paragraphs, lists, tables and quotes are translatable; code fences, rules and image-only blocks are skipped.
4. `protectInline` replaces inline code, LaTeX, link URLs, bare URLs and HTML tags with `⟦n⟧` tokens.
5. Up to 6 blocks / 3500 characters are sent per request; the model must return an ordered JSON array. A failed batch falls back to single-block requests, and 2 batches run at a time by default.
6. Tokens are restored, heading prefixes are repaired, and translations are written to the cache by content hash.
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
| `DSH_BILINGUAL_MAX_BYTES` | `5242880` | Page size cap |
| `DSH_BILINGUAL_TIMEOUT_MS` | `20000` | Fetch timeout |
| `DSH_BILINGUAL_PROXY` | environment proxy | Fetch proxy |
| `DSH_BILINGUAL_ALLOW_PRIVATE` | `0` | Allow private hosts (tests only) |
| `DSH_BILINGUAL_BLOCK_FAKE_IP` | `0` | Reject 198.18/15 fake-IPs (breaks Clash TUN) |

## Security and privacy

- http/https only; loopback, private, link-local, CGNAT, multicast and cloud-metadata hosts are rejected, and every redirect is re-checked.
- Rendered HTML is filtered through a `sanitize-html` allowlist; HTTP routes are loopback-only.
- Article text is never uploaded; no telemetry. Model calls go through the DSH provider.
- Cache and glossary are local JSON files that can be backed up or deleted.

## Limitations

- Public pages only; login walls, SPAs and anti-bot pages may fail extraction and will suggest pasting the text.
- No PDF/EPUB/DOCX layout translation in v0.1; convert PDFs to Markdown first.
- Does not translate assistant replies (covered by `dsh-bilingual` / `dsh-think-translate`); it focuses on web and document reading.
- Translation quality depends on the DSH default model; malformed batch responses fall back to single blocks.
- Cache entries are shared across documents; changing the glossary produces new cache keys.

## Development

```sh
npm install
npm test          # 36 tests: segmentation, protection, prompts, cache, glossary, security, store/translator
npm run verify    # local HTTP fixture → fetch → translate → export → cache
npm run dev       # local UI with a demo model: http://127.0.0.1:4183/dsh-bilingual-reader/
```

Demo article for `npm run dev`: `http://127.0.0.1:4183/demo-article.html`.

Architecture and data layout: [docs/architecture.md](docs/architecture.md).

## Inspiration

Product shape inspired by [Immersive Translate](https://github.com/immersive-translate/immersive-translate), [Read Frog](https://github.com/tomode1/read-frog), [NextAI Translator](https://github.com/nextai-translator/nextai-translator) and [Saladict](https://github.com/crimx/ext-saladict). The implementation is independent; no affiliation.

## Release notes

- [v0.1.1](docs/release-v0.1.1.md): inline bilingual view by default, incremental progress rendering, parallel batches, cache and write consistency fixes.
- [v0.1.0](docs/release-v0.1.0.md): first release — web/document bilingual reading, glossary, cache, export and agent tools.

## License

MIT
