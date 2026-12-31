const API = '/dsh-bilingual-reader/api'
const VIEW_KEY = 'dsh-bilingual-reader:view'
const FONT_KEY = 'dsh-bilingual-reader:font'
const POSITION_PREFIX = 'dsh-bilingual-reader:pos:'
const LAST_DOC_KEY = 'dsh-bilingual-reader:last-doc'
const VIEWS = new Set(['inline', 'bilingual', 'original', 'translation'])
const FONT_SCALES = [90, 100, 110, 120, 130]

const $ = (selector, root = document) => root.querySelector(selector)
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

function storedFontScale() {
  try {
    const value = Number(localStorage.getItem(FONT_KEY))
    if (FONT_SCALES.includes(value)) return value
  } catch {
    // localStorage can be unavailable in hardened webviews; default is fine.
  }
  return 100
}

function storedView() {
  try {
    const value = localStorage.getItem(VIEW_KEY)
    if (VIEWS.has(value)) return value
  } catch {
    // localStorage can be unavailable in hardened webviews; default is fine.
  }
  return 'inline'
}

const state = {
  health: null,
  docs: [],
  doc: null,
  view: storedView(),
  fontScale: storedFontScale(),
  composerMode: 'url',
  poll: null,
  busy: false,
  glossary: [],
  inboxAvailable: false,
  restoreUntil: 0,
  warningIndex: -1,
  file: null,
  stats: null,
}

function applyFontScale(scale, persist = true) {
  const index = FONT_SCALES.indexOf(Number(scale))
  const safe = index === -1 ? FONT_SCALES.indexOf(100) : index
  state.fontScale = FONT_SCALES[safe]
  els.blocks.style.fontSize = `${state.fontScale}%`
  els.fontSmaller.disabled = safe === 0
  els.fontLarger.disabled = safe === FONT_SCALES.length - 1
  if (persist) {
    try {
      localStorage.setItem(FONT_KEY, String(state.fontScale))
    } catch {
      // Preference persistence is optional.
    }
  }
  syncScrollMode()
}

function stepFont(delta) {
  const index = FONT_SCALES.indexOf(state.fontScale)
  const next = Math.min(FONT_SCALES.length - 1, Math.max(0, index + delta))
  applyFontScale(FONT_SCALES[next])
}

const rendered = {
  docId: null,
  signatures: [],
}

let openGeneration = 0
let pollGeneration = 0
let findQuery = ''
let findHits = []
let findIndex = -1
let findTimer = null
let findRefreshTimer = null
const MAX_FIND_HITS = 500

const els = {
  form: $('#read-form'),
  url: $('#url-input'),
  text: $('#text-input'),
  composerModes: $$('.composer-modes button'),
  lang: $('#lang-select'),
  readBtn: $('#read-btn'),
  aiHint: $('#ai-hint'),
  notice: $('#notice'),
  docs: $('#docs'),
  refreshDocs: $('#refresh-docs'),
  reader: $('.reader'),
  empty: $('#empty'),
  docView: $('#doc-view'),
  title: $('#doc-title'),
  meta: $('#doc-meta'),
  status: $('#doc-status'),
  progress: $('#progress-bar'),
  progressWrap: $('#progress-wrap'),
  blocks: $('#blocks'),
  fontSmaller: $('#font-smaller'),
  fontReset: $('#font-reset'),
  fontLarger: $('#font-larger'),
  exportLink: $('#export-link'),
  inboxLink: $('#inbox-link'),
  printBtn: $('#print-btn'),
  copyBtn: $('#copy-btn'),
  retry: $('#retry-btn'),
  delete: $('#delete-btn'),
  findBtn: $('#find-btn'),
  findBar: $('#find-bar'),
  findInput: $('#find-input'),
  findCount: $('#find-count'),
  findPrev: $('#find-prev'),
  findNext: $('#find-next'),
  findClose: $('#find-close'),
  tocBtn: $('#toc-btn'),
  tocDialog: $('#toc-dialog'),
  tocClose: $('#toc-close'),
  tocHeadings: $('#toc-headings'),
  tocWarnings: $('#toc-warnings'),
  tocWarningCount: $('#toc-warning-count'),
  warnBtn: $('#warn-btn'),
  helpBtn: $('#help-btn'),
  helpDialog: $('#help-dialog'),
  helpClose: $('#help-close'),
  glossaryBtn: $('#glossary-btn'),
  glossaryCount: $('#glossary-count'),
  glossaryDialog: $('#glossary-dialog'),
  glossaryClose: $('#glossary-close'),
  glossaryList: $('#glossary-list'),
  glossaryExport: $('#glossary-export'),
  glossaryImport: $('#glossary-import'),
  glossaryFile: $('#glossary-file'),
  glossaryForm: $('#glossary-form'),
  termSource: $('#term-source'),
  termTarget: $('#term-target'),
  termNote: $('#term-note'),
  glossaryNotice: $('#glossary-notice'),
  fileWrap: $('#file-input-wrap'),
  filePick: $('#file-pick'),
  fileName: $('#file-name'),
  fileInput: $('#file-input'),
  engineHint: $('#engine-hint'),
  statsBtn: $('#stats-btn'),
  statsBadge: $('#stats-badge'),
  statsDialog: $('#stats-dialog'),
  statsClose: $('#stats-close'),
  statsList: $('#stats-list'),
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("'", '&#39;')
}

async function api(path, options = {}) {
  const headers = { ...(options.headers ?? {}) }
  let body = options.body
  // A File/Blob is sent as-is (the import route reads the raw body); anything
  // else is JSON. A caller that passes a raw string body sets its own type.
  if (body !== undefined && typeof body !== 'string' && !(body instanceof Blob)) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(body)
  }
  const response = await fetch(`${API}${path}`, { ...options, headers, body })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${response.status}`)
  }
  return data
}

function statusLabel(status) {
  return {
    pending: '待翻译',
    running: '翻译中',
    done: '已完成',
    partial: '部分完成',
    failed: '失败',
    interrupted: '已中断',
  }[status] ?? status
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function showNotice(message, isError = false) {
  els.notice.textContent = message
  els.notice.hidden = message === ''
  els.notice.classList.toggle('error', isError)
}

function showGlossaryNotice(message, isError = false) {
  els.glossaryNotice.textContent = message
  els.glossaryNotice.hidden = message === ''
  els.glossaryNotice.classList.toggle('error', isError)
}

function submitLabel() {
  if (state.composerMode === 'text') return '翻译文本'
  if (state.composerMode === 'file') return '上传并翻译'
  return '读取并翻译'
}

function setBusy(busy) {
  state.busy = busy
  els.readBtn.disabled = busy
  els.readBtn.textContent = busy ? '处理中…' : submitLabel()
}

function setComposerMode(mode) {
  if (mode !== 'url' && mode !== 'text' && mode !== 'file') return
  state.composerMode = mode
  const isUrl = mode === 'url'
  els.url.hidden = !isUrl
  els.url.required = isUrl
  els.text.hidden = mode !== 'text'
  els.text.required = mode === 'text'
  els.fileWrap.hidden = mode !== 'file'
  for (const button of els.composerModes) {
    const active = button.dataset.composeMode === mode
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
  els.readBtn.textContent = submitLabel()
  showNotice('')
  const field = isUrl ? els.url : mode === 'text' ? els.text : els.filePick
  field.focus()
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('zh-CN')
}

function engineLabel(engine) {
  if (engine === null || engine === undefined) return '未知'
  if (engine.available !== true) return `不可用（${engine.error ?? '未配置'}）`
  if (engine.kind === 'openai') return `OpenAI 兼容 · ${engine.model || '未指定模型'}`
  return 'DSH 默认模型'
}

function renderStats(stats) {
  state.stats = stats
  const tokens = stats?.tokens ?? {}
  const cache = stats?.cache ?? {}
  const calls = tokens.calls ?? 0
  const total = tokens.totalTokens ?? 0
  const hitRate = Math.round((cache.hitRate ?? 0) * 100)
  els.statsBadge.textContent = calls === 0 ? '0' : formatNumber(total)
  const rows = [
    ['引擎', engineLabel(stats?.engine)],
    ['模型调用', `${formatNumber(calls)} 次`],
    ['输入 token', formatNumber(tokens.inputTokens)],
    ['输出 token', formatNumber(tokens.outputTokens)],
    ['合计 token', formatNumber(total)],
    ['缓存条目', formatNumber(cache.size)],
    ['缓存命中率', `${hitRate}%（命中 ${formatNumber(cache.hits)} / 未命中 ${formatNumber(cache.misses)}）`],
    ['术语', `${formatNumber(stats?.glossary)} 条`],
  ]
  els.statsList.innerHTML = rows
    .map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`)
    .join('')
  els.engineHint.hidden = stats?.engine === null || stats?.engine === undefined
  if (els.engineHint.hidden !== true) {
    els.engineHint.textContent = `翻译引擎：${engineLabel(stats.engine)}`
    els.engineHint.classList.toggle('error', stats.engine.available !== true)
  }
}

async function refreshStats() {
  try {
    const stats = await api('/stats')
    renderStats(stats)
  } catch {
    // The badge is advisory; a failed poll should not surface a notice.
  }
}

async function openStats() {
  await refreshStats()
  els.statsDialog.showModal()
}

function renderDocs() {
  if (state.docs.length === 0) {
    els.docs.innerHTML = '<p class="sidebar-empty">还没有文档。</p>'
    return
  }
  els.docs.innerHTML = state.docs.map(doc => {
    const active = state.doc?.id === doc.id ? ' active' : ''
    const percent = Math.round((doc.progress ?? 0) * 100)
    return `
      <button type="button" class="doc-item${active}" data-doc-id="${escapeAttr(doc.id)}">
        <span class="doc-item-title">${escapeHtml(doc.title)}</span>
        <span class="doc-item-sub">${escapeHtml(statusLabel(doc.status))} · ${percent}% · ${escapeHtml(formatDate(doc.createdAt))}</span>
      </button>
    `
  }).join('')
}

async function loadDocs() {
  const data = await api('/docs?limit=30')
  state.docs = data.docs
  renderDocs()
  // The list is a file snapshot; the open document is the source of truth for
  // its own status, which avoids a stale "翻译中" after the final poll.
  if (state.doc !== null) updateActiveDocItem(state.doc)
}

function stopPolling() {
  // Increment first so a response that is already in flight is ignored.
  pollGeneration += 1
  if (state.poll !== null) {
    clearInterval(state.poll)
    state.poll = null
  }
}

function startPolling() {
  stopPolling()
  if (state.doc === null) return
  if (!['pending', 'running'].includes(state.doc.status)) return
  const generation = pollGeneration
  const id = state.doc.id
  let inFlight = false
  state.poll = setInterval(async () => {
    if (inFlight) return
    if (generation !== pollGeneration || state.doc?.id !== id) return
    inFlight = true
    try {
      const data = await api(`/docs/${encodeURIComponent(id)}`)
      if (generation !== pollGeneration || state.doc?.id !== id) return
      state.doc = data.doc
      updateDocView()
      if (!['pending', 'running'].includes(state.doc.status)) {
        stopPolling()
        await loadDocs()
      }
    } catch {
      if (generation === pollGeneration) stopPolling()
    } finally {
      inFlight = false
    }
  }, 900)
}

function positionKey(id) {
  return `${POSITION_PREFIX}${id}`
}

function storedLastDoc() {
  try {
    return localStorage.getItem(LAST_DOC_KEY)
  } catch {
    return null
  }
}

function rememberDoc(id) {
  try {
    localStorage.setItem(LAST_DOC_KEY, id)
  } catch {
    // Resume is optional.
  }
}

function forgetDoc(id) {
  try {
    if (localStorage.getItem(LAST_DOC_KEY) === id) localStorage.removeItem(LAST_DOC_KEY)
  } catch {
    // Resume is optional.
  }
}

function readerScrolls() {
  return els.reader.scrollHeight > els.reader.clientHeight + 1
}

/**
 * In a plain page the window scrolls and the reader grows with its content.
 * Leaving overflow:auto on the reader would make it a scroll container anyway,
 * which stops the find bar's position:sticky from following the viewport.
 */
function syncScrollMode() {
  document.body.classList.toggle('page-scroll', !readerScrolls())
}

function currentScrollTop() {
  if (readerScrolls()) return els.reader.scrollTop
  return window.scrollY || document.documentElement.scrollTop || 0
}

function setScrollTop(value) {
  // Set both: the page scrolls inside DSH's iframe, while the reader container
  // becomes the scroller in some embeddings. The inactive one ignores the value.
  els.reader.scrollTop = value
  window.scrollTo(0, value)
}

function saveScroll() {
  if (state.doc === null || Date.now() < state.restoreUntil) return
  try {
    localStorage.setItem(positionKey(state.doc.id), String(currentScrollTop()))
  } catch {
    // Position memory is optional.
  }
}

let restoreToken = 0

function restoreScroll(id) {
  let value = 0
  try {
    value = Number(localStorage.getItem(positionKey(id)))
  } catch {
    value = 0
  }
  if (!Number.isFinite(value) || value <= 0) {
    // A new document must not inherit the previous document's scroll offset.
    // Bump the token so a restore still pending from an earlier open cannot
    // pull this document away from the top.
    restoreToken += 1
    setScrollTop(0)
    return
  }
  const token = ++restoreToken
  state.restoreUntil = Date.now() + 500
  const apply = () => {
    if (token !== restoreToken || state.doc?.id !== id) return
    setScrollTop(value)
  }
  // Layout is synchronous after innerHTML; timers also work in background
  // webviews where requestAnimationFrame may be throttled.
  setTimeout(apply, 0)
  setTimeout(apply, 150)
}

function syncDocParam(id) {
  try {
    const url = new URL(location.href)
    url.searchParams.set('doc', id)
    url.searchParams.delete('url')
    url.searchParams.delete('start')
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // Deep-link syncing is a convenience; hardened webviews may block it.
  }
}

function clearDocParam() {
  try {
    const url = new URL(location.href)
    url.searchParams.delete('doc')
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // Deep-link syncing is a convenience.
  }
}

async function openDoc(id) {
  const generation = ++openGeneration
  saveScroll()
  stopPolling()
  closeFind({ restoreFocus: false })
  if (els.tocDialog.open) els.tocDialog.close()
  // While the new document renders, the browser can emit a scroll event at 0.
  // Hold position writes until the saved position has been restored.
  state.restoreUntil = Date.now() + 1000
  const data = await api(`/docs/${encodeURIComponent(id)}`)
  if (generation !== openGeneration) return
  state.doc = data.doc
  state.warningIndex = -1
  rememberDoc(id)
  syncDocParam(id)
  renderDocs()
  renderDoc()
  restoreScroll(id)
  startPolling()
}

function retryButton(block) {
  return `<button type="button" class="badge-action" data-retry-block="${escapeAttr(block.id)}">重试此段</button>`
}

function blockPlaceholder(block) {
  if (block.status === 'failed') {
    return `<p class="placeholder error">翻译失败${block.error ? `：${escapeHtml(block.error)}` : ''} ${retryButton(block)}</p>`
  }
  return '<p class="placeholder">待翻译</p>'
}

function warningLabel(value) {
  const text = String(value ?? '')
  if (text.includes('保护片段')) return '保护片段丢失'
  if (text.includes('术语未使用')) return '术语未命中'
  if (text.includes('译文与原文')) return '可能未翻译'
  return '需复核'
}

function renderBlock(block) {
  const id = ` data-block-id="${escapeAttr(block.id)}"`
  if (block.type === 'code' || block.type === 'hr') {
    return `<section class="block block-code"${id}>${block.originalHtml}</section>`
  }
  if (block.translatable !== true) {
    return `<section class="block block-plain"${id}>${block.originalHtml}</section>`
  }
  const warning = block.warning
    ? `<span class="badge warn" title="${escapeAttr(block.warning)}">${escapeHtml(warningLabel(block.warning))}</span>${retryButton(block)}`
    : ''
  const translation = block.translationHtml
    ? block.translationHtml
    : blockPlaceholder(block)
  return `
    <section class="block"${id}>
      <div class="orig">${block.originalHtml}</div>
      <div class="trans">${warning}${translation}</div>
    </section>
  `
}

function blockSignature(block) {
  return [block.status, block.translation ?? '', block.warning ?? '', block.error ?? ''].join('\u0000')
}

function renderBlocksFull(doc) {
  els.blocks.innerHTML = doc.blocks.map(renderBlock).join('')
  rendered.docId = doc.id
  rendered.signatures = doc.blocks.map(blockSignature)
  scheduleFindRefresh()
}

/**
 * Polling returns the whole document, but only a few blocks change per tick.
 * Replacing just those sections avoids resetting scroll and text selection.
 */
function updateBlocks(doc) {
  if (rendered.docId !== doc.id || rendered.signatures.length !== doc.blocks.length) {
    renderBlocksFull(doc)
    return
  }
  const nodes = [...els.blocks.children]
  let changed = false
  doc.blocks.forEach((block, index) => {
    const signature = blockSignature(block)
    if (signature === rendered.signatures[index]) return
    const node = nodes[index]
    if (node === undefined) return
    node.outerHTML = renderBlock(block)
    rendered.signatures[index] = signature
    changed = true
  })
  if (changed) scheduleFindRefresh()
}

function clearFindMarks() {
  for (const mark of [...els.blocks.querySelectorAll('mark.find-hit')]) {
    const parent = mark.parentNode
    if (parent === null) continue
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark)
    parent.normalize()
  }
  findHits = []
  findIndex = -1
}

function textNodesWithin(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes = []
  let node
  while ((node = walker.nextNode()) !== null) {
    if ((node.nodeValue ?? '') === '') continue
    const parent = node.parentElement
    if (parent === null) continue
    if (parent.closest('script, style')) continue
    // UI badges, retry buttons and placeholders are not article text.
    if (parent.closest('.badge, .badge-action, .placeholder') !== null) continue
    // Only match text that is visible in the current view.
    if (state.view === 'original' && parent.closest('.trans') !== null) continue
    if (state.view === 'translation' && parent.closest('.orig') !== null) continue
    nodes.push(node)
  }
  return nodes
}

function highlightInNode(node, needle) {
  const text = node.nodeValue ?? ''
  const lower = text.toLowerCase()
  const target = needle.toLowerCase()
  let index = lower.indexOf(target)
  if (index === -1) return []
  const parent = node.parentNode
  if (parent === null) return []
  const fragment = document.createDocumentFragment()
  const marks = []
  let from = 0
  while (index !== -1 && findHits.length + marks.length < MAX_FIND_HITS) {
    if (index > from) fragment.append(text.slice(from, index))
    const mark = document.createElement('mark')
    mark.className = 'find-hit'
    mark.textContent = text.slice(index, index + target.length)
    fragment.append(mark)
    marks.push(mark)
    from = index + target.length
    index = lower.indexOf(target, from)
  }
  if (from < text.length) fragment.append(text.slice(from))
  parent.replaceChild(fragment, node)
  return marks
}

function updateFindCount() {
  if (findQuery === '') {
    els.findCount.textContent = ''
    return
  }
  if (findHits.length === 0) {
    els.findCount.textContent = '无匹配'
    return
  }
  const capped = findHits.length >= MAX_FIND_HITS ? '+' : ''
  els.findCount.textContent = `${findIndex + 1}/${findHits.length}${capped}`
}

function findHitsDetached() {
  return findHits.length > 0 && findHits.some(mark => !mark.isConnected)
}

function scrollBehavior() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  } catch {
    return 'smooth'
  }
}

function setFindCurrent(index, { scroll = true } = {}) {
  if (findHits.length === 0) {
    findIndex = -1
    updateFindCount()
    return
  }
  findIndex = ((index % findHits.length) + findHits.length) % findHits.length
  findHits.forEach((mark, current) => mark.classList.toggle('find-current', current === findIndex))
  updateFindCount()
  if (scroll) findHits[findIndex].scrollIntoView({ block: 'center', behavior: scrollBehavior() })
}

function runFind(rawQuery, { preserve = false, scroll = true } = {}) {
  const previous = preserve ? findIndex : -1
  const needle = String(rawQuery ?? '').trim()
  findQuery = needle
  clearFindMarks()
  if (needle === '') {
    updateFindCount()
    return
  }
  for (const node of textNodesWithin(els.blocks)) {
    if (findHits.length >= MAX_FIND_HITS) break
    findHits.push(...highlightInNode(node, needle))
  }
  if (findHits.length === 0) {
    updateFindCount()
    return
  }
  const next = previous >= 0 ? Math.min(previous, findHits.length - 1) : 0
  setFindCurrent(next, { scroll })
}

function scheduleFindRefresh() {
  if (els.findBar.hidden || findQuery === '') return
  clearTimeout(findRefreshTimer)
  findRefreshTimer = setTimeout(() => {
    if (els.findBar.hidden || findQuery === '') return
    runFind(findQuery, { preserve: true, scroll: false })
  }, 80)
}

function openFind() {
  if (state.doc === null) return
  els.findBar.hidden = false
  els.findBtn.setAttribute('aria-expanded', 'true')
  els.findInput.focus()
  els.findInput.select()
  if (els.findInput.value.trim() !== '') runFind(els.findInput.value, { preserve: false })
}

function closeFind({ restoreFocus = true } = {}) {
  clearTimeout(findTimer)
  clearTimeout(findRefreshTimer)
  clearFindMarks()
  findQuery = ''
  els.findBar.hidden = true
  els.findCount.textContent = ''
  els.findBtn.setAttribute('aria-expanded', 'false')
  if (restoreFocus) els.findBtn.focus()
}

function moveFind(delta) {
  if (findQuery === '') return
  if (findHitsDetached()) {
    // A poll refreshed blocks and removed the marked nodes; rebuild before
    // moving so Enter never "jumps" on detached elements.
    runFind(findQuery, { preserve: true, scroll: false })
  }
  if (findHits.length === 0) return
  setFindCurrent(findIndex + delta)
}

function blockLabel(block) {
  const holder = document.createElement('div')
  holder.innerHTML = block.originalHtml
  const text = (holder.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text || String(block.original ?? '').replace(/^#{1,6}\s+/, '').trim()
}

function blockSnippet(block, max = 90) {
  const holder = document.createElement('div')
  holder.innerHTML = block.translationHtml || block.originalHtml
  const text = (holder.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function scrollToBlock(id, { highlight = true } = {}) {
  const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(String(id))
    : String(id)
  const node = els.blocks.querySelector(`[data-block-id="${escaped}"]`)
  if (node === null) return
  node.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
  if (!highlight) return
  node.classList.add('toc-target')
  setTimeout(() => node.classList.remove('toc-target'), 1400)
}

function renderToc() {
  if (state.doc === null) return
  const headings = state.doc.blocks.filter(block => block.type === 'heading')
  if (headings.length === 0) {
    els.tocHeadings.innerHTML = '<p class="sidebar-empty">本文没有标题。</p>'
  } else {
    els.tocHeadings.innerHTML = headings.map((block, index) => {
      const level = Math.min(6, Math.max(1, (/^(#{1,6})\s+/.exec(block.original)?.[1].length ?? 2)))
      return `<button type="button" class="toc-item level-${level}" data-toc-block="${escapeAttr(block.id)}"><span class="toc-index">${index + 1}</span><span>${escapeHtml(blockLabel(block))}</span></button>`
    }).join('')
  }
  const warnings = state.doc.blocks.filter(block => block.warning)
  els.tocWarningCount.textContent = String(warnings.length)
  if (warnings.length === 0) {
    els.tocWarnings.innerHTML = '<p class="sidebar-empty">没有待复核段落。</p>'
  } else {
    els.tocWarnings.innerHTML = warnings.map(block => `
      <button type="button" class="toc-item toc-warning" data-toc-block="${escapeAttr(block.id)}">
        <span class="badge warn">${escapeHtml(warningLabel(block.warning))}</span>
        <span class="toc-warning-text">${escapeHtml(blockSnippet(block))}</span>
      </button>
    `).join('')
  }
}

function openToc() {
  if (state.doc === null) return
  renderToc()
  els.tocBtn.setAttribute('aria-expanded', 'true')
  els.tocDialog.showModal()
}

function jumpToNextWarning() {
  if (state.doc === null) return
  const warnings = state.doc.blocks.filter(block => block.warning)
  if (warnings.length === 0) return
  state.warningIndex = (state.warningIndex + 1) % warnings.length
  const block = warnings[state.warningIndex]
  scrollToBlock(block.id)
  showNotice(`待复核 ${state.warningIndex + 1}/${warnings.length}：${warningLabel(block.warning)}`)
}

function scrollAdjacentBlock(direction) {
  const nodes = [...els.blocks.children]
  if (nodes.length === 0) return
  // When the reader itself scrolls, its visible top sits below the viewport
  // top (under the topbar and composer), so compare against its own edge.
  const top = readerScrolls() ? els.reader.getBoundingClientRect().top : 0
  let index = nodes.findIndex(node => node.getBoundingClientRect().bottom > top + 8)
  if (index === -1) index = nodes.length - 1
  const target = direction > 0
    ? Math.min(nodes.length - 1, index + 1)
    : Math.max(0, index - 1)
  // Step instantly: a smooth scroll still in flight would make the next press
  // read the old position and target the same block again.
  nodes[target].scrollIntoView({ block: 'start', behavior: 'auto' })
}

function isEditableTarget(target) {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') !== null
}

function anyDialogOpen() {
  return [els.glossaryDialog, els.tocDialog, els.helpDialog, els.statsDialog].some(dialog => dialog.open)
}

function updateActiveDocItem(doc) {
  const button = els.docs.querySelector(`[data-doc-id="${CSS.escape(doc.id)}"]`)
  if (button === null) return
  const sub = button.querySelector('.doc-item-sub')
  if (sub === null) return
  const percent = Math.round((doc.progress ?? 0) * 100)
  sub.textContent = `${statusLabel(doc.status)} · ${percent}% · ${formatDate(doc.createdAt)}`
}

function renderDocChrome() {
  const doc = state.doc
  if (doc === null) {
    els.empty.hidden = false
    els.docView.hidden = true
    els.progressWrap.setAttribute('aria-valuenow', '0')
    els.progressWrap.removeAttribute('aria-valuetext')
    return false
  }
  els.empty.hidden = true
  els.docView.hidden = false
  els.title.textContent = doc.title
  const stats = doc.stats ?? {}
  const sourceLabel = { pdf: 'PDF', docx: 'DOCX', pptx: 'PPTX', epub: 'EPUB', html: 'HTML', text: '文本', paste: '粘贴' }[doc.source] ?? ''
  const meta = [
    doc.siteName || sourceLabel,
    doc.targetLang,
    `${stats.done ?? 0}/${stats.translatable ?? 0} 段`,
    `缓存 ${stats.cached ?? 0}`,
    `请求 ${stats.requests ?? 0}`,
    stats.tokens?.totalTokens ? `token ${stats.tokens.totalTokens}` : '',
  ].filter(Boolean)
  els.meta.textContent = meta.join(' · ')
  const percent = Math.round((doc.progress ?? 0) * 100)
  els.progress.style.width = `${percent}%`
  els.progressWrap.setAttribute('aria-valuenow', String(percent))
  els.progressWrap.setAttribute('aria-valuetext', `${statusLabel(doc.status)} ${percent}%`)
  const failed = stats.failed ?? 0
  els.status.textContent = doc.error
    ? `${statusLabel(doc.status)} · ${doc.error}`
    : `${statusLabel(doc.status)} · ${Math.round((doc.progress ?? 0) * 100)}%`
  els.status.classList.toggle('error', ['failed', 'partial', 'interrupted'].includes(doc.status))
  els.retry.hidden = !(failed > 0 || ['failed', 'partial', 'interrupted'].includes(doc.status))
  const warningCount = doc.blocks.filter(block => block.warning).length
  els.warnBtn.hidden = warningCount === 0
  els.warnBtn.textContent = `待复核 ${warningCount}`
  els.exportLink.href = `${API}/docs/${encodeURIComponent(doc.id)}/export`
  els.exportLink.setAttribute('download', `${doc.id}.bilingual.md`)
  const canSaveToInbox = state.inboxAvailable && typeof doc.url === 'string' && doc.url.trim() !== ''
  els.inboxLink.hidden = !canSaveToInbox
  if (canSaveToInbox) {
    els.inboxLink.href = `/dsh-reading-inbox/?clip=${encodeURIComponent(doc.url)}`
    els.inboxLink.title = `在阅读箱中归档 ${doc.url}`
  }
  els.blocks.className = `blocks view-${state.view}`
  updateActiveDocItem(doc)
  return true
}

async function detectReadingInbox() {
  try {
    const response = await fetch('/dsh-reading-inbox/api/health', { cache: 'no-store' })
    state.inboxAvailable = response.ok
  } catch {
    state.inboxAvailable = false
  }
  if (state.doc !== null) renderDocChrome()
}

function renderDoc() {
  if (!renderDocChrome()) {
    syncScrollMode()
    return
  }
  renderBlocksFull(state.doc)
  syncScrollMode()
}

function updateDocView() {
  if (!renderDocChrome()) {
    syncScrollMode()
    return
  }
  updateBlocks(state.doc)
  syncScrollMode()
}

function setView(view) {
  if (!VIEWS.has(view)) return
  state.view = view
  for (const button of $$('.view-switch button')) {
    const active = button.dataset.view === view
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
  els.blocks.className = `blocks view-${view}`
  try {
    localStorage.setItem(VIEW_KEY, view)
  } catch {
    // Preference persistence is optional.
  }
  syncScrollMode()
  scheduleFindRefresh()
}

async function startDoc(path, body, progressNotice, options = {}) {
  setBusy(true)
  showNotice(progressNotice)
  const generation = openGeneration
  try {
    const data = await api(path, { method: 'POST', body, ...options })
    showNotice('已开始翻译，完成后会自动刷新。')
    await loadDocs()
    // Do not yank the reader back if the user opened another document while
    // the request was in flight; the new document is still in the sidebar.
    if (generation === openGeneration) await openDoc(data.doc.id)
    void refreshStats()
    return true
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
    return false
  } finally {
    setBusy(false)
  }
}

function startRead(url) {
  return startDoc('/read', { url, targetLang: els.lang.value }, '正在抓取正文…')
}

async function startText(text) {
  const started = await startDoc('/read-text', { text, targetLang: els.lang.value }, '正在准备文本…')
  if (started) els.text.value = ''
}

/**
 * Upload the selected file as a raw body. The filename travels in the query
 * string; the server infers the converter from its extension.
 */
async function startFile(file) {
  const query = new URLSearchParams({ filename: file.name, targetLang: els.lang.value })
  const started = await startDoc(`/import?${query}`, undefined, `正在解析 ${file.name}…`, {
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  })
  if (started) {
    state.file = null
    els.fileInput.value = ''
    els.fileName.textContent = '未选择文件'
  }
}

function chooseFile(file) {
  state.file = file ?? null
  els.fileName.textContent = file === null ? '未选择文件' : `${file.name}（${Math.max(1, Math.round(file.size / 1024))} KB）`
  showNotice('')
}

async function retryDoc() {
  if (state.doc === null) return
  const id = state.doc.id
  const generation = openGeneration
  try {
    await api(`/docs/${encodeURIComponent(id)}/retry`, { method: 'POST' })
    if (generation === openGeneration) await openDoc(id)
    showNotice('已重新开始翻译失败段落。')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function retryBlock(blockId) {
  if (state.doc === null) return
  const id = state.doc.id
  const generation = openGeneration
  try {
    await api(`/docs/${encodeURIComponent(id)}/blocks/${encodeURIComponent(blockId)}/retry`, { method: 'POST' })
    if (generation === openGeneration) await openDoc(id)
    showNotice('已重试该段。')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function deleteDoc() {
  if (state.doc === null) return
  if (!window.confirm(`删除《${state.doc.title}》？`)) return
  const id = state.doc.id
  try {
    await api(`/docs/${encodeURIComponent(id)}`, { method: 'DELETE' })
    try {
      localStorage.removeItem(positionKey(id))
    } catch {
      // Position memory is optional.
    }
    forgetDoc(id)
    if (state.doc?.id !== id) {
      // The user moved to another document while the delete was in flight;
      // leave that document and its polling alone.
      await loadDocs()
      showNotice('已删除。')
      return
    }
    stopPolling()
    closeFind({ restoreFocus: false })
    if (els.tocDialog.open) els.tocDialog.close()
    state.warningIndex = -1
    clearDocParam()
    state.doc = null
    renderDoc()
    await loadDocs()
    showNotice('已删除。')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

function renderGlossary() {
  els.glossaryCount.textContent = String(state.glossary.length)
  if (state.glossary.length === 0) {
    els.glossaryList.innerHTML = '<p class="sidebar-empty">术语表为空。</p>'
    return
  }
  els.glossaryList.innerHTML = state.glossary.map(term => `
    <div class="glossary-item">
      <span class="glossary-term">${escapeHtml(term.source)}</span>
      <span class="glossary-arrow">→</span>
      <span class="glossary-target">${escapeHtml(term.target)}</span>
      ${term.note ? `<span class="glossary-note">${escapeHtml(term.note)}</span>` : ''}
      <button type="button" class="icon-button glossary-remove" data-source="${escapeAttr(term.source)}" title="删除">×</button>
    </div>
  `).join('')
}

async function openGlossary() {
  try {
    const data = await api('/glossary')
    state.glossary = data.terms
    renderGlossary()
    showGlossaryNotice('')
    els.glossaryDialog.showModal()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function init() {
  try {
    const health = await api('/health')
    state.health = health
    els.lang.innerHTML = health.languages
      .map(language => `<option value="${escapeAttr(language.code)}">${escapeHtml(language.label)}</option>`)
      .join('')
    els.lang.value = health.targetLang
    els.glossaryCount.textContent = String(health.glossary)
    els.aiHint.textContent = health.ai
      ? '内容、术语表和缓存都保存在本机；只翻译正文，代码、公式和链接保持原样。'
      : '没有检测到可用的翻译引擎；配置模型或 OpenAI 兼容端点后才能翻译，已翻译的文档仍可浏览。'
    els.aiHint.classList.toggle('error', health.ai !== true)
    els.statsBadge.textContent = formatNumber(health.tokens?.totalTokens ?? 0)
  } catch (error) {
    els.aiHint.textContent = `无法连接插件：${error instanceof Error ? error.message : String(error)}`
    els.aiHint.classList.add('error')
  }
  try {
    await loadDocs()
  } catch {
    els.docs.innerHTML = '<p class="sidebar-empty">读取最近文档失败。</p>'
  }
  void refreshStats()
  const params = new URLSearchParams(location.search)
  const requestedDoc = params.get('doc')
  if (requestedDoc !== null && requestedDoc.trim() !== '') {
    try {
      await openDoc(requestedDoc.trim())
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), true)
    }
  } else {
    const lastDoc = storedLastDoc()
    if (lastDoc !== null) {
      // The document may be older than the visible 30-item list, so try it
      // instead of forgetting the pointer just because it was not listed.
      await openDoc(lastDoc).catch(error => {
        const message = error instanceof Error ? error.message : String(error)
        if (/找不到|404/.test(message)) forgetDoc(lastDoc)
      })
    }
  }
  const requestedUrl = params.get('url')
  if (requestedDoc === null && requestedUrl !== null && /^https?:\/\//i.test(requestedUrl.trim())) {
    const url = requestedUrl.trim()
    setComposerMode('url')
    els.url.value = url
    showNotice('已填入链接，点击“读取并翻译”。')
    if (params.get('start') === '1') void startRead(url)
  }
  void detectReadingInbox()
}

els.form.addEventListener('submit', event => {
  event.preventDefault()
  if (state.busy) return
  if (state.composerMode === 'text') {
    const text = els.text.value.trim()
    if (text === '') {
      showNotice('请先粘贴要翻译的文本。', true)
      return
    }
    void startText(text)
    return
  }
  if (state.composerMode === 'file') {
    if (state.file === null) {
      showNotice('请先选择一个 PDF、DOCX、PPTX、EPUB、HTML 或 Markdown 文件。', true)
      return
    }
    void startFile(state.file)
    return
  }
  const url = els.url.value.trim()
  if (url === '') return
  void startRead(url)
})

els.filePick.addEventListener('click', () => els.fileInput.click())
els.fileInput.addEventListener('change', () => {
  chooseFile(els.fileInput.files?.[0] ?? null)
})
els.statsBtn.addEventListener('click', () => void openStats())
els.statsClose.addEventListener('click', () => els.statsDialog.close())
els.statsDialog.addEventListener('click', event => {
  if (event.target === els.statsDialog) els.statsDialog.close()
})

for (const button of els.composerModes) {
  button.addEventListener('click', () => setComposerMode(button.dataset.composeMode))
}

els.text.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    els.form.requestSubmit()
  }
})

els.refreshDocs.addEventListener('click', () => {
  void loadDocs().catch(error => showNotice(error.message, true))
})

els.docs.addEventListener('click', event => {
  const button = event.target.closest('[data-doc-id]')
  if (button === null) return
  void openDoc(button.dataset.docId).catch(error => showNotice(error.message, true))
})

els.blocks.addEventListener('click', event => {
  const button = event.target.closest('[data-retry-block]')
  if (button === null) return
  void retryBlock(button.dataset.retryBlock)
})

for (const button of $$('.view-switch button')) {
  button.addEventListener('click', () => setView(button.dataset.view))
}

els.retry.addEventListener('click', () => void retryDoc())
els.delete.addEventListener('click', () => void deleteDoc())
els.printBtn.addEventListener('click', () => window.print())
els.copyBtn.addEventListener('click', async () => {
  if (state.doc === null) return
  const text = state.doc.blocks
    .filter(block => block.translatable && block.translation)
    .map(block => block.translation)
    .join('\n\n')
  if (text === '') {
    showNotice('还没有可复制的译文。', true)
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    showNotice('已复制全部译文。')
  } catch {
    showNotice('复制失败，请手动选择文本。', true)
  }
})
els.fontSmaller.addEventListener('click', () => stepFont(-1))
els.fontReset.addEventListener('click', () => applyFontScale(100))
els.fontLarger.addEventListener('click', () => stepFont(1))

els.findBtn.addEventListener('click', () => openFind())
els.findClose.addEventListener('click', () => closeFind())
els.findPrev.addEventListener('click', () => moveFind(-1))
els.findNext.addEventListener('click', () => moveFind(1))
els.findInput.addEventListener('input', () => {
  clearTimeout(findTimer)
  findTimer = setTimeout(() => runFind(els.findInput.value, { preserve: false }), 120)
})
els.findInput.addEventListener('keydown', event => {
  // Enter also confirms an IME composition; do not treat that as "next hit".
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    moveFind(event.shiftKey ? -1 : 1)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    closeFind()
  }
})

els.tocBtn.addEventListener('click', () => openToc())
els.tocClose.addEventListener('click', () => els.tocDialog.close())
els.tocDialog.addEventListener('close', () => els.tocBtn.setAttribute('aria-expanded', 'false'))
els.tocDialog.addEventListener('click', event => {
  if (event.target === els.tocDialog) {
    els.tocDialog.close()
    return
  }
  const button = event.target.closest?.('[data-toc-block]')
  if (button === null || button === undefined) return
  els.tocDialog.close()
  scrollToBlock(button.dataset.tocBlock)
})
els.warnBtn.addEventListener('click', () => jumpToNextWarning())

els.helpBtn.addEventListener('click', () => els.helpDialog.showModal())
els.helpClose.addEventListener('click', () => els.helpDialog.close())
els.helpDialog.addEventListener('click', event => {
  if (event.target === els.helpDialog) els.helpDialog.close()
})

document.addEventListener('keydown', event => {
  const key = event.key
  if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'f' && state.doc !== null) {
    if (anyDialogOpen()) return
    event.preventDefault()
    openFind()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (key === 'Escape') {
    // Close the topmost surface first; browsers also handle Escape for native
    // dialogs, so closing here is idempotent.
    if (anyDialogOpen()) {
      for (const dialog of [els.helpDialog, els.statsDialog, els.tocDialog, els.glossaryDialog]) {
        if (dialog.open) {
          dialog.close()
          break
        }
      }
      return
    }
    if (!els.findBar.hidden) {
      event.preventDefault()
      closeFind()
    }
    return
  }
  if (state.doc === null || isEditableTarget(event.target) || anyDialogOpen()) return
  if (key === '/') {
    event.preventDefault()
    openFind()
  } else if (key === '?') {
    event.preventDefault()
    els.helpDialog.showModal()
  } else if (key === 't' || key === 'T') {
    event.preventDefault()
    openToc()
  } else if (key === '1') {
    setView('inline')
  } else if (key === '2') {
    setView('bilingual')
  } else if (key === '3') {
    setView('original')
  } else if (key === '4') {
    setView('translation')
  } else if (key === 'j') {
    event.preventDefault()
    scrollAdjacentBlock(1)
  } else if (key === 'k') {
    event.preventDefault()
    scrollAdjacentBlock(-1)
  } else if (key === 'g') {
    event.preventDefault()
    els.reader.scrollTop = 0
    window.scrollTo(0, 0)
  } else if (key === 'G') {
    event.preventDefault()
    els.reader.scrollTop = els.reader.scrollHeight
    window.scrollTo(0, document.body.scrollHeight)
  }
})

els.glossaryBtn.addEventListener('click', () => void openGlossary())
els.glossaryClose.addEventListener('click', () => els.glossaryDialog.close())
els.glossaryDialog.addEventListener('click', event => {
  if (event.target === els.glossaryDialog) els.glossaryDialog.close()
})

els.glossaryExport.href = `${API}/glossary/export`
els.glossaryImport.addEventListener('click', () => els.glossaryFile.click())
els.glossaryFile.addEventListener('change', async () => {
  const file = els.glossaryFile.files?.[0]
  if (file === undefined) return
  try {
    const parsed = JSON.parse(await file.text())
    const terms = Array.isArray(parsed) ? parsed : parsed.terms
    if (!Array.isArray(terms)) throw new Error('JSON 里没有 terms 数组')
    const data = await api('/glossary/import', { method: 'POST', body: { terms } })
    state.glossary = data.terms
    renderGlossary()
    showGlossaryNotice(`导入完成：新增 ${data.added}，更新 ${data.updated}，跳过 ${data.skipped}。`)
  } catch (error) {
    showGlossaryNotice(error instanceof Error ? error.message : String(error), true)
  } finally {
    els.glossaryFile.value = ''
  }
})

els.glossaryForm.addEventListener('submit', async event => {
  event.preventDefault()
  const source = els.termSource.value.trim()
  const target = els.termTarget.value.trim()
  if (source === '' || target === '') return
  try {
    const data = await api('/glossary', {
      method: 'POST',
      body: { action: 'add', source, target, note: els.termNote.value.trim() },
    })
    state.glossary = data.terms
    renderGlossary()
    els.termSource.value = ''
    els.termTarget.value = ''
    els.termNote.value = ''
    els.termSource.focus()
    showGlossaryNotice('已添加。')
  } catch (error) {
    showGlossaryNotice(error instanceof Error ? error.message : String(error), true)
  }
})

els.glossaryList.addEventListener('click', async event => {
  const button = event.target.closest('.glossary-remove')
  if (button === null) return
  try {
    const data = await api('/glossary', {
      method: 'POST',
      body: { action: 'remove', source: button.dataset.source },
    })
    state.glossary = data.terms
    renderGlossary()
    showGlossaryNotice('已删除。')
  } catch (error) {
    showGlossaryNotice(error instanceof Error ? error.message : String(error), true)
  }
})

let scrollTimer = null
function scheduleScrollSave() {
  if (state.doc === null || scrollTimer !== null) return
  scrollTimer = setTimeout(() => {
    scrollTimer = null
    saveScroll()
  }, 300)
}

window.addEventListener('scroll', scheduleScrollSave, { passive: true })
els.reader.addEventListener('scroll', scheduleScrollSave, { passive: true })

window.addEventListener('beforeunload', () => {
  if (state.poll !== null) clearInterval(state.poll)
  saveScroll()
})

setView(state.view)
setComposerMode('url')
applyFontScale(state.fontScale, false)
void init()
