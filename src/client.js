import { createElement as h, useEffect, useRef, useState } from 'react'
import { MAX_REPLY_CHARS, splitReply } from './chunk.js'

export const name = 'dsh-bilingual-reader-client'
export const inject = ['slots', 'uiConversation']

const ID = 'dsh-bilingual-reader'
const LABEL = '双语阅读'
const API = '/dsh-bilingual-reader/api'

const CARD = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  boxSizing: 'border-box',
  width: '360px',
  maxWidth: '100%',
  maxHeight: '42vh',
  overflow: 'auto',
  padding: '8px 10px',
  border: '1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.35))',
  borderRadius: '10px',
  background: 'var(--dsw-alias-bg-layer-2, Canvas)',
  boxShadow: '0 8px 24px rgba(0,0,0,.16)',
  color: 'var(--dsw-alias-label-primary, inherit)',
  fontSize: '13px',
  lineHeight: '20px',
}

const ROW = { display: 'flex', alignItems: 'center', gap: '8px' }

const TEXT = { whiteSpace: 'pre-wrap', wordBreak: 'break-word', userSelect: 'text' }

const MUTED = { color: 'var(--dsw-alias-label-tertiary, #888)', fontSize: '12px' }

const BUTTON = {
  font: 'inherit',
  fontSize: '12px',
  lineHeight: '18px',
  padding: '1px 8px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.35))',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
}

const ICON_BUTTON = {
  ...BUTTON,
  width: 'auto',
  padding: '4px 8px',
  fontSize: '12px',
}

const ACTION_BUTTON = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: '28px',
  height: '28px',
  padding: '0 6px',
  border: 'none',
  borderRadius: '6px',
  background: 'transparent',
  color: 'var(--dsw-alias-label-tertiary, inherit)',
  font: 'inherit',
  fontSize: '13px',
  cursor: 'pointer',
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

async function requestTranslation(text, signal) {
  const response = await fetch(`${API}/translate-plain`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
    ...(signal === undefined ? {} : { signal }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

/**
 * One pass over the Chat nodes per snapshot. Every mounted action asks for its
 * own message text; indexing once keeps a long transcript from turning into
 * O(messages × nodes) work on each stream tick.
 */
const snapshotIndexes = new WeakMap()

function indexFor(snapshot) {
  let index = snapshotIndexes.get(snapshot)
  if (index !== undefined) return index
  const byMessage = new Map()
  const bySeq = new Map()
  for (const node of snapshot.nodes.values()) {
    if (node.kind !== 'assistant-step') continue
    const final = node.data?.finalNode
    if (final === undefined) continue
    const text = (node.data.blocks ?? []).flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('')
    if (final.messageId !== undefined) byMessage.set(final.messageId, text)
    bySeq.set(final.seq, final.messageId ?? null)
  }
  index = { byMessage, bySeq }
  snapshotIndexes.set(snapshot, index)
  return index
}

function assistantSource(snapshot, messageId) {
  return indexFor(snapshot).byMessage.get(messageId) ?? ''
}

function messageIdForSeq(snapshot, seq) {
  return indexFor(snapshot).bySeq.get(seq) ?? null
}

/**
 * Per-session translation state. The text-interaction surface unmounts whenever
 * the selection changes, so results live here rather than in component state.
 */
class SessionTranslations {
  constructor() {
    this.view = { selection: null, replies: new Map() }
    this.listeners = new Set()
    this.selectionController = null
    // Every startReply bumps the message's run id. A loop keeps writing only
    // while its own id is still the live one, so a clear followed by a new
    // translation cannot leave the old loop running alongside the new.
    this.replyRuns = new Map()
    this.replyControllers = new Map()
  }

  getSnapshot = () => this.view

  subscribe = listener => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  publish(next) {
    this.view = next
    for (const listener of [...this.listeners]) {
      try { listener() } catch (error) { console.error('[bilingual] subscriber threw', error) }
    }
  }

  dispose() {
    this.selectionController?.abort()
    for (const controller of this.replyControllers.values()) controller.abort()
    this.replyControllers.clear()
    this.replyRuns.clear()
    this.listeners.clear()
  }

  setSelection(selection) {
    this.publish({ ...this.view, selection })
  }

  async translateSelection(text) {
    const current = this.view.selection
    if (current !== null && current.text === text && current.status !== 'error') return
    this.selectionController?.abort()
    const controller = new AbortController()
    this.selectionController = controller
    this.setSelection({ text, status: 'loading', result: '', error: '', cached: false, warnings: [], glossary: 0 })
    try {
      const response = await fetch(`${API}/translate-plain`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`)
      if (this.view.selection?.text !== text) return
      this.setSelection({
        text,
        status: 'done',
        result: data.text,
        error: '',
        cached: data.cached === true,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
        glossary: Number(data.glossaryTerms) || 0,
      })
    } catch (error) {
      if (controller.signal.aborted) return
      if (this.view.selection?.text !== text) return
      this.setSelection({ text, status: 'error', result: '', error: errorText(error), cached: false, warnings: [], glossary: 0 })
    } finally {
      if (this.selectionController === controller) this.selectionController = null
    }
  }

  setReply(messageId, entry) {
    const replies = new Map(this.view.replies)
    if (entry === null) replies.delete(messageId)
    else replies.set(messageId, entry)
    this.publish({ ...this.view, replies })
  }

  async startReply(messageId, text) {
    const entry = this.view.replies.get(messageId)
    if (entry !== undefined && entry.status === 'loading') return
    const source = String(text ?? '').trim()
    if (source === '') {
      this.setReply(messageId, { status: 'error', text: '', error: '这条回复没有可翻译的正文', visible: true, truncated: false, glossary: 0 })
      return
    }
    // Cancel whatever run this message had: a retry after an error and a
    // re-start after a clear both must not race the previous loop.
    this.replyControllers.get(messageId)?.abort()
    const run = (this.replyRuns.get(messageId) ?? 0) + 1
    this.replyRuns.set(messageId, run)
    const controller = new AbortController()
    this.replyControllers.set(messageId, controller)
    const live = () => this.replyRuns.get(messageId) === run
    this.setReply(messageId, { status: 'loading', text: '', error: '', visible: true, truncated: false, glossary: 0 })
    try {
      const truncated = source.length > MAX_REPLY_CHARS
      const chunks = splitReply(truncated ? source.slice(0, MAX_REPLY_CHARS) : source)
      const parts = []
      let glossary = 0
      for (const chunk of chunks) {
        // The user can clear this reply (or start a new run) while later
        // chunks are still queued; stop paying for requests nobody will see.
        if (!live()) return
        const data = await requestTranslation(chunk, controller.signal)
        parts.push(data.text)
        glossary = Math.max(glossary, Number(data.glossaryTerms) || 0)
      }
      if (!live()) return
      this.setReply(messageId, {
        status: 'done',
        text: parts.join('\n\n'),
        error: '',
        visible: true,
        truncated,
        glossary,
      })
    } catch (error) {
      if (!live() || controller.signal.aborted) return
      this.setReply(messageId, { status: 'error', text: '', error: errorText(error), visible: true, truncated: false, glossary: 0 })
    } finally {
      if (this.replyControllers.get(messageId) === controller) this.replyControllers.delete(messageId)
    }
  }

  setReplyVisible(messageId, visible) {
    const entry = this.view.replies.get(messageId)
    if (entry === undefined) return
    this.setReply(messageId, { ...entry, visible })
  }

  removeReply(messageId) {
    // Keep the run counter: deleting it would let a fresh start reuse the id
    // of a loop that is still awaiting a response and resurrect it.
    this.replyControllers.get(messageId)?.abort()
    this.replyControllers.delete(messageId)
    this.setReply(messageId, null)
  }
}

function CopyButton({ text, label = '复制' }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(false), 1_500)
    return () => clearTimeout(timer)
  }, [copied])
  return h('button', {
    type: 'button',
    style: BUTTON,
    // Keep the browser selection alive: the card is dismissed when the
    // selection it belongs to disappears, and a plain click would collapse it.
    onPointerDown: event => event.preventDefault(),
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(String(text ?? ''))
        setCopied(true)
      } catch {
        setCopied(false)
      }
    },
  }, copied ? '已复制' : label)
}

/**
 * The 「译」 card shown under a selection. The host positions and dismisses it;
 * this component only translates, copies and inserts into the composer.
 */
function SelectionCard({ dismiss, readText, clearSelection, inputActions, useTranslations, translateSelection }) {
  const selection = useTranslations(view => view.selection)
  const text = typeof readText === 'function' ? readText() : null
  const [insertError, setInsertError] = useState('')
  const present = text !== null && String(text).trim() !== ''
  // Clicking the card clears the browser selection while the request is still
  // running; keep the card up in that case and close only when a selection
  // that was present disappears. On first mount the host still holds it.
  const wasPresent = useRef(false)

  useEffect(() => {
    if (present) {
      wasPresent.current = true
      return
    }
    if (wasPresent.current) dismiss()
  }, [present, dismiss])

  useEffect(() => {
    if (!present) return
    void translateSelection(String(text))
  }, [present, text, translateSelection])

  if (!present) return null

  const insert = () => {
    const result = selection !== null && selection.text === String(text) ? selection.result : ''
    if (result === '' || inputActions === undefined) return
    const span = inputActions.captureInsertion()
    if (inputActions.insertText(result, span)) {
      setInsertError('')
      clearSelection()
      dismiss()
      return
    }
    setInsertError('输入框已变化，请重试')
  }

  const current = selection !== null && selection.text === String(text) ? selection : null
  const status = current?.status ?? 'loading'

  return h('div', { style: CARD, 'data-bilingual-selection': '' },
    h('div', { style: { ...ROW, justifyContent: 'space-between' } },
      h('span', { style: { ...ROW, gap: '6px', fontWeight: 600 } },
        h('span', { style: { color: 'var(--dsw-alias-state-business-primary, #4c6ef5)' } }, '译'),
        status === 'loading' ? h('span', { style: MUTED }, '正在翻译…') : null,
        current?.cached === true ? h('span', { style: MUTED }, '缓存') : null,
        status === 'done' && (current?.glossary ?? 0) > 0
          ? h('span', { style: MUTED }, `术语 ${current.glossary}`)
          : null),
      h('button', {
        type: 'button',
        style: { ...BUTTON, border: 'none', padding: '0 4px', color: 'inherit', fontSize: '14px' },
        'aria-label': '关闭',
        onClick: () => dismiss(),
      }, '×')),
    status === 'error'
      ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary, #d64545)' } }, current?.error || '翻译失败')
      : status === 'done' ? h('div', { style: TEXT }, current?.result) : null,
    status === 'done' && Array.isArray(current?.warnings) && current.warnings.length > 0
      ? h('div', { style: MUTED }, `⚠ ${current.warnings.join('；')}`)
      : null,
    status === 'done'
      ? h('div', { style: ROW },
        h(CopyButton, { text: current?.result ?? '' }),
        h('button', {
          type: 'button',
          style: BUTTON,
          onPointerDown: event => event.preventDefault(),
          onClick: insert,
        }, '插入输入框'),
        insertError === '' ? null : h('span', { style: MUTED }, insertError))
      : status === 'error'
        ? h('div', { style: ROW },
          h('button', {
            type: 'button',
            style: BUTTON,
            onClick: () => { void translateSelection(String(text)) },
          }, '重试'))
        : null)
}

/**
 * The per-reply 「译」 action in the assistant action row. The first click
 * translates; later clicks hide or show the block rendered by the turn tail.
 */
function ReplyTranslateAction({ messageId, useChat, useTranslations, startReply, setReplyVisible }) {
  const text = useChat(snapshot => assistantSource(snapshot, messageId))
  const entry = useTranslations(view => view.replies.get(messageId))
  const loading = entry?.status === 'loading'
  const failed = entry?.status === 'error'
  const visible = entry !== undefined && entry.visible === true
  const label = loading ? '译…' : failed ? '重试' : visible ? '原文' : '译'
  const title = loading ? '正在翻译这条回复' : failed ? '翻译失败，点击重试' : visible ? '收起译文' : '翻译这条回复'
  return h('button', {
    type: 'button',
    style: { ...ACTION_BUTTON, ...(visible || failed ? { color: 'var(--dsw-alias-state-business-primary, #4c6ef5)' } : {}) },
    'aria-label': title,
    title,
    'aria-pressed': visible,
    disabled: loading || String(text ?? '').trim() === '',
    onClick: () => {
      if (loading) return
      // An error entry is a failed attempt, not a visible translation: the
      // button retries instead of just re-showing the stale error.
      if (entry === undefined || failed) startReply(messageId, text)
      else setReplyVisible(messageId, !visible)
    },
  }, label)
}

/** The bilingual block appended after the reply it belongs to. */
function ReplyTranslationTail({ seq, useChat, useTranslations, removeReply, setReplyVisible }) {
  const messageId = useChat(snapshot => messageIdForSeq(snapshot, seq))
  const entry = useTranslations(view => (messageId === null ? undefined : view.replies.get(messageId)))
  if (messageId === null || entry === undefined || entry.visible !== true) return null
  const close = () => { setReplyVisible(messageId, false) }
  return h('div', {
    style: {
      borderLeft: '2px solid var(--dsw-alias-state-business-primary, #4c6ef5)',
      padding: '2px 0 2px 12px',
      marginTop: '4px',
      color: 'inherit',
      fontSize: 'inherit',
    },
    'data-bilingual-reply': messageId,
  },
  h('div', { style: { ...ROW, justifyContent: 'space-between', marginBottom: '4px' } },
    h('span', { style: { ...ROW, gap: '6px', ...MUTED, fontWeight: 600 } },
      '译',
      entry.status === 'loading' ? h('span', { style: MUTED }, '正在翻译…') : null,
      entry.truncated === true ? h('span', { style: MUTED }, `仅前 ${MAX_REPLY_CHARS} 字`) : null,
      entry.status === 'done' && (entry.glossary ?? 0) > 0
        ? h('span', { style: MUTED }, `术语 ${entry.glossary}`)
        : null),
    h('span', { style: ROW },
      entry.status === 'done' ? h(CopyButton, { text: entry.text }) : null,
      h('button', { type: 'button', style: { ...BUTTON, border: 'none', padding: '0 4px' }, onClick: close }, '收起'),
      h('button', {
        type: 'button',
        style: { ...BUTTON, border: 'none', padding: '0 4px' },
        title: '清除这条译文',
        onClick: () => removeReply(messageId),
      }, '×'))),
  entry.status === 'loading'
    ? null
    : entry.status === 'error'
      ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary, #d64545)' } }, entry.error || '翻译失败')
      : h('div', { style: TEXT }, entry.text))
}

function TranslateIcon(owner = {}) {
  const size = owner.size ?? 16
  return h('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
  h('path', { d: 'M4 5h8M8 3v2c0 4-1.5 7-4 9' }),
  h('path', { d: 'M5 11c2 2.5 4.5 4 7 5' }),
  h('path', { d: 'M14 20l4-10 4 10' }),
  h('path', { d: 'M15.5 16h5' }))
}

/**
 * The sidebar row and the main panel. The panel is an iframe to the plugin's
 * own same-origin route so the reader UI can live as plain HTML/CSS/JS without
 * coupling to the host's React internals.
 */
export function apply(ctx) {
  const slots = ctx.slots
  const stores = new Map()
  const storeFor = sessionId => {
    let store = stores.get(sessionId)
    if (store === undefined) {
      store = new SessionTranslations()
      stores.set(sessionId, store)
    }
    return store
  }

  ctx.effect(() => () => {
    for (const store of stores.values()) store.dispose()
    stores.clear()
  }, 'dsh-bilingual-reader: per-session translations')

  // Closed sessions never unmount their slots, so nothing else would release
  // their reply maps. `sessions` is read through ctx.get because it is not a
  // hard dependency of this plugin; when the host has no session service the
  // stores simply live until unload.
  const sessions = typeof ctx.get === 'function' ? ctx.get('sessions', false) : undefined
  const sessionList = sessions?.list
  if (sessionList !== undefined && typeof sessionList.subscribe === 'function') {
    ctx.effect(() => {
      // A session that was never in a ready catalog is new (its list row may
      // still be in flight) and must not be evicted on the first prune.
      const seen = new Set()
      const prune = () => {
        const snapshot = sessionList.getSnapshot()
        // Wait for the catalog: a pending list is empty, and treating that as
        // "every session closed" would drop live translations.
        if (snapshot?.phase !== 'ready') return
        const live = new Set([...(snapshot.ids ?? []), ...Object.keys(snapshot.byId ?? {})])
        for (const [id, store] of stores) {
          if (live.has(id)) { seen.add(id); continue }
          if (!seen.has(id)) continue
          store.dispose()
          stores.delete(id)
        }
      }
      prune()
      return sessionList.subscribe(prune)
    }, 'dsh-bilingual-reader: evict closed sessions')
  }

  slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: ID,
    order: 3,
    label: () => LABEL,
  }, TranslateIcon))

  slots.inject('main', () => slots.register({
    name: 'main',
    id: ID,
    key: ID,
    order: 3,
  }, () => h('iframe', {
    src: '/dsh-bilingual-reader/',
    title: LABEL,
    style: {
      display: 'block',
      width: '100%',
      height: '100%',
      border: '0',
      background: 'transparent',
    },
  })))

  // Right-click on a selection opens our card. Plain selection is left to
  // dsh-message-quotes, which registers first and would otherwise be shadowed;
  // the contextmenu trigger is only dispatched when a selection exists here.
  ctx.effect(() => ctx.uiConversation.interactions.register({
    id: ID,
    onInteraction(request) {
      if (request.trigger !== 'contextmenu' || request.hasSelection !== true) return
      const text = request.readText()
      if (text === null || text.trim() === '') return
      request.open()
    },
  }), 'dsh-bilingual-reader: contextmenu interaction')

  slots.inject('conversation.chat.text-interaction', () => slots.register({
    name: 'conversation.chat.text-interaction',
    key: ID,
    inject: sessionId => {
      const store = storeFor(sessionId)
      return {
        hooks: { translations: store },
        translateSelection: text => store.translateSelection(text),
      }
    },
  }, SelectionCard))

  slots.inject('conversation.chat.assistant-actions', () => slots.register({
    name: 'conversation.chat.assistant-actions',
    id: ID,
    order: 20,
    inject: sessionId => {
      const store = storeFor(sessionId)
      return {
        hooks: { translations: store },
        startReply: (messageId, text) => { void store.startReply(messageId, text) },
        setReplyVisible: (messageId, visible) => store.setReplyVisible(messageId, visible),
      }
    },
  }, ReplyTranslateAction))

  slots.inject('conversation.chat.turnTail', () => slots.register({
    name: 'conversation.chat.turnTail',
    id: ID,
    order: 5,
    inject: sessionId => {
      const store = storeFor(sessionId)
      return {
        hooks: { translations: store },
        setReplyVisible: (messageId, visible) => store.setReplyVisible(messageId, visible),
        removeReply: messageId => store.removeReply(messageId),
      }
    },
  }, ReplyTranslationTail))
}
