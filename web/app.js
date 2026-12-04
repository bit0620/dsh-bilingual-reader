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
  let body
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(options.body)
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

function setBusy(busy) {
  state.busy = busy
  els.readBtn.disabled = busy
  els.readBtn.textContent = busy
    ? '处理中…'
    : state.composerMode === 'text' ? '翻译文本' : '读取并翻译'
}

function setComposerMode(mode) {
  if (mode !== 'url' && mode !== 'text') return
  state.composerMode = mode
  const isUrl = mode === 'url'
  els.url.hidden = !isUrl
  els.url.required = isUrl
  els.text.hidden = isUrl
  els.text.required = !isUrl
  for (const button of els.composerModes) {
    const active = button.dataset.composeMode === mode
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
  els.readBtn.textContent = isUrl ? '读取并翻译' : '翻译文本'
  showNotice('')
  const field = isUrl ? els.url : els.text
  field.focus()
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

function startPolling() {
  if (state.poll !== null) clearInterval(state.poll)
  state.poll = null
  if (state.doc === null) return
  if (!['pending', 'running'].includes(state.doc.status)) return
  state.poll = setInterval(async () => {
    if (state.doc === null) return
    try {
      const data = await api(`/docs/${encodeURIComponent(state.doc.id)}`)
      state.doc = data.doc
      updateDocView()
      if (!['pending', 'running'].includes(state.doc.status)) {
        clearInterval(state.poll)
        state.poll = null
        await loadDocs()
      }
    } catch {
      clearInterval(state.poll)
      state.poll = null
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
    return
  }
  if (!Number.isFinite(value) || value <= 0) return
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

async function openDoc(id) {
  saveScroll()
  // While the new document renders, the browser can emit a scroll event at 0.
  // Hold position writes until the saved position has been restored.
  state.restoreUntil = Date.now() + 1000
  const data = await api(`/docs/${encodeURIComponent(id)}`)
  state.doc = data.doc
  rememberDoc(id)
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
  doc.blocks.forEach((block, index) => {
    const signature = blockSignature(block)
    if (signature === rendered.signatures[index]) return
    const node = nodes[index]
    if (node === undefined) return
    node.outerHTML = renderBlock(block)
    rendered.signatures[index] = signature
  })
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
  const meta = [
    doc.siteName,
    doc.targetLang,
    `${stats.done ?? 0}/${stats.translatable ?? 0} 段`,
    `缓存 ${stats.cached ?? 0}`,
    `请求 ${stats.requests ?? 0}`,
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
  if (!renderDocChrome()) return
  renderBlocksFull(state.doc)
}

function updateDocView() {
  if (!renderDocChrome()) return
  updateBlocks(state.doc)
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
}

async function startDoc(path, body, progressNotice) {
  setBusy(true)
  showNotice(progressNotice)
  try {
    const data = await api(path, { method: 'POST', body })
    showNotice('已开始翻译，完成后会自动刷新。')
    await loadDocs()
    await openDoc(data.doc.id)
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

async function retryDoc() {
  if (state.doc === null) return
  try {
    await api(`/docs/${encodeURIComponent(state.doc.id)}/retry`, { method: 'POST' })
    await openDoc(state.doc.id)
    showNotice('已重新开始翻译失败段落。')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function retryBlock(blockId) {
  if (state.doc === null) return
  const id = state.doc.id
  try {
    await api(`/docs/${encodeURIComponent(id)}/blocks/${encodeURIComponent(blockId)}/retry`, { method: 'POST' })
    await openDoc(id)
    showNotice('已重试该段。')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function deleteDoc() {
  if (state.doc === null) return
  if (!window.confirm(`删除《${state.doc.title}》？`)) return
  try {
    const id = state.doc.id
    await api(`/docs/${encodeURIComponent(id)}`, { method: 'DELETE' })
    try {
      localStorage.removeItem(positionKey(id))
    } catch {
      // Position memory is optional.
    }
    forgetDoc(id)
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
      ? '使用 DSH 默认模型翻译；内容、术语表和缓存都保存在本机。'
      : '没有检测到可用的 DSH 默认模型；配置模型后才能翻译，已翻译的文档仍可浏览。'
    els.aiHint.classList.toggle('error', health.ai !== true)
  } catch (error) {
    els.aiHint.textContent = `无法连接插件：${error instanceof Error ? error.message : String(error)}`
    els.aiHint.classList.add('error')
  }
  try {
    await loadDocs()
  } catch {
    els.docs.innerHTML = '<p class="sidebar-empty">读取最近文档失败。</p>'
  }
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
    if (lastDoc !== null && state.docs.some(doc => doc.id === lastDoc)) {
      await openDoc(lastDoc).catch(() => forgetDoc(lastDoc))
    } else if (lastDoc !== null) {
      forgetDoc(lastDoc)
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
  const url = els.url.value.trim()
  if (url === '') return
  void startRead(url)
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
