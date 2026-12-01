const API = '/dsh-bilingual-reader/api'
const VIEW_KEY = 'dsh-bilingual-reader:view'
const VIEWS = new Set(['inline', 'bilingual', 'original', 'translation'])

const $ = (selector, root = document) => root.querySelector(selector)
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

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
  poll: null,
  busy: false,
  glossary: [],
}

const rendered = {
  docId: null,
  signatures: [],
}

const els = {
  form: $('#read-form'),
  url: $('#url-input'),
  lang: $('#lang-select'),
  readBtn: $('#read-btn'),
  aiHint: $('#ai-hint'),
  notice: $('#notice'),
  docs: $('#docs'),
  refreshDocs: $('#refresh-docs'),
  empty: $('#empty'),
  docView: $('#doc-view'),
  title: $('#doc-title'),
  meta: $('#doc-meta'),
  status: $('#doc-status'),
  progress: $('#progress-bar'),
  blocks: $('#blocks'),
  exportLink: $('#export-link'),
  retry: $('#retry-btn'),
  delete: $('#delete-btn'),
  glossaryBtn: $('#glossary-btn'),
  glossaryCount: $('#glossary-count'),
  glossaryDialog: $('#glossary-dialog'),
  glossaryClose: $('#glossary-close'),
  glossaryList: $('#glossary-list'),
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
  els.readBtn.textContent = busy ? '读取中…' : '读取并翻译'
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

async function openDoc(id) {
  const data = await api(`/docs/${encodeURIComponent(id)}`)
  state.doc = data.doc
  renderDoc()
  renderDocs()
  startPolling()
}

function blockPlaceholder(block) {
  if (block.status === 'failed') {
    return `<p class="placeholder error">翻译失败${block.error ? `：${escapeHtml(block.error)}` : ''}</p>`
  }
  return '<p class="placeholder">待翻译</p>'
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
    ? `<span class="badge warn" title="${escapeAttr(block.warning)}">保护片段丢失</span>`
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
  els.progress.style.width = `${Math.round((doc.progress ?? 0) * 100)}%`
  const failed = stats.failed ?? 0
  els.status.textContent = doc.error
    ? `${statusLabel(doc.status)} · ${doc.error}`
    : `${statusLabel(doc.status)} · ${Math.round((doc.progress ?? 0) * 100)}%`
  els.status.classList.toggle('error', ['failed', 'partial', 'interrupted'].includes(doc.status))
  els.retry.hidden = !(failed > 0 || ['failed', 'partial', 'interrupted'].includes(doc.status))
  els.exportLink.href = `${API}/docs/${encodeURIComponent(doc.id)}/export`
  els.exportLink.setAttribute('download', `${doc.id}.bilingual.md`)
  els.blocks.className = `blocks view-${state.view}`
  updateActiveDocItem(doc)
  return true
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

async function startRead(url) {
  setBusy(true)
  showNotice('正在抓取正文…')
  try {
    const data = await api('/read', {
      method: 'POST',
      body: { url, targetLang: els.lang.value },
    })
    showNotice('已开始翻译，完成后会自动刷新。')
    await loadDocs()
    await openDoc(data.doc.id)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  } finally {
    setBusy(false)
  }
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

async function deleteDoc() {
  if (state.doc === null) return
  if (!window.confirm(`删除《${state.doc.title}》？`)) return
  try {
    await api(`/docs/${encodeURIComponent(state.doc.id)}`, { method: 'DELETE' })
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
}

els.form.addEventListener('submit', event => {
  event.preventDefault()
  const url = els.url.value.trim()
  if (url === '' || state.busy) return
  void startRead(url)
})

els.refreshDocs.addEventListener('click', () => {
  void loadDocs().catch(error => showNotice(error.message, true))
})

els.docs.addEventListener('click', event => {
  const button = event.target.closest('[data-doc-id]')
  if (button === null) return
  void openDoc(button.dataset.docId).catch(error => showNotice(error.message, true))
})

for (const button of $$('.view-switch button')) {
  button.addEventListener('click', () => setView(button.dataset.view))
}

els.retry.addEventListener('click', () => void retryDoc())
els.delete.addEventListener('click', () => void deleteDoc())

els.glossaryBtn.addEventListener('click', () => void openGlossary())
els.glossaryClose.addEventListener('click', () => els.glossaryDialog.close())
els.glossaryDialog.addEventListener('click', event => {
  if (event.target === els.glossaryDialog) els.glossaryDialog.close()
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

window.addEventListener('beforeunload', () => {
  if (state.poll !== null) clearInterval(state.poll)
})

setView(state.view)
void init()
