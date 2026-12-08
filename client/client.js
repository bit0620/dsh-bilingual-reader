/* dsh-bilingual-reader client — built by scripts/build-client.mjs */
window.__ModuleLoader__.load({
  id: 'dsh-bilingual-reader',
  factory: (e) => {
    const module = { exports: {} }
    const exports = module.exports
    const require = e
    var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// src/client.js
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_react = require("react");

// src/chunk.js
var MAX_REPLY_CHARS = 2e4;
var CHUNK_CHARS = 3500;
var FENCE_OPEN = /^\s*(`{3,}|~{3,})/;
var FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;
function closesFence(line, marker) {
  const close = FENCE_CLOSE.exec(line);
  return close !== null && close[1][0] === marker[0] && close[1].length >= marker.length;
}
function splitReply(text) {
  const value = String(text ?? "").trim();
  if (value === "") return [];
  const units = [];
  let fence = null;
  let block = [];
  const flushBlock = () => {
    if (block.length > 0) units.push({ text: block.join("\n"), fence: true });
    block = [];
  };
  for (const line of value.split("\n")) {
    if (fence === null) {
      const open = FENCE_OPEN.exec(line);
      if (open !== null) {
        fence = open[1];
        block.push(line);
        continue;
      }
      units.push({ text: line, fence: false });
      continue;
    }
    block.push(line);
    if (closesFence(line, fence)) {
      flushBlock();
      fence = null;
    }
  }
  flushBlock();
  const chunks = [];
  let current = "";
  const push = () => {
    if (current !== "") chunks.push(current);
    current = "";
  };
  for (const unit of units) {
    if (unit.fence && unit.text.length > CHUNK_CHARS) {
      push();
      chunks.push(unit.text);
      continue;
    }
    let line = unit.text;
    while (line.length > CHUNK_CHARS) {
      push();
      chunks.push(line.slice(0, CHUNK_CHARS));
      line = line.slice(CHUNK_CHARS);
    }
    if (current === "") current = line;
    else if (current.length + 1 + line.length > CHUNK_CHARS) {
      push();
      current = line;
    } else current = `${current}
${line}`;
  }
  push();
  return chunks;
}

// src/client.js
var name = "dsh-bilingual-reader-client";
var inject = ["slots", "uiConversation"];
var ID = "dsh-bilingual-reader";
var LABEL = "\u53CC\u8BED\u9605\u8BFB";
var API = "/dsh-bilingual-reader/api";
var CARD = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  boxSizing: "border-box",
  width: "360px",
  maxWidth: "100%",
  maxHeight: "42vh",
  overflow: "auto",
  padding: "8px 10px",
  border: "1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.35))",
  borderRadius: "10px",
  background: "var(--dsw-alias-bg-layer-2, Canvas)",
  boxShadow: "0 8px 24px rgba(0,0,0,.16)",
  color: "var(--dsw-alias-label-primary, inherit)",
  fontSize: "13px",
  lineHeight: "20px"
};
var ROW = { display: "flex", alignItems: "center", gap: "8px" };
var TEXT = { whiteSpace: "pre-wrap", wordBreak: "break-word", userSelect: "text" };
var MUTED = { color: "var(--dsw-alias-label-tertiary, #888)", fontSize: "12px" };
var BUTTON = {
  font: "inherit",
  fontSize: "12px",
  lineHeight: "18px",
  padding: "1px 8px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-alias-border-l3, rgba(127,127,127,.35))",
  background: "transparent",
  color: "inherit",
  cursor: "pointer"
};
var ICON_BUTTON = {
  ...BUTTON,
  width: "auto",
  padding: "4px 8px",
  fontSize: "12px"
};
var ACTION_BUTTON = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "28px",
  height: "28px",
  padding: "0 6px",
  border: "none",
  borderRadius: "6px",
  background: "transparent",
  color: "var(--dsw-alias-label-tertiary, inherit)",
  font: "inherit",
  fontSize: "13px",
  cursor: "pointer"
};
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
async function requestTranslation(text, signal) {
  const response = await fetch(`${API}/translate-plain`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    ...signal === void 0 ? {} : { signal }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
var snapshotIndexes = /* @__PURE__ */ new WeakMap();
function indexFor(snapshot) {
  let index = snapshotIndexes.get(snapshot);
  if (index !== void 0) return index;
  const byMessage = /* @__PURE__ */ new Map();
  const bySeq = /* @__PURE__ */ new Map();
  for (const node of snapshot.nodes.values()) {
    if (node.kind !== "assistant-step") continue;
    const final = node.data?.finalNode;
    if (final === void 0) continue;
    const text = (node.data.blocks ?? []).flatMap((block) => block.kind === "text" ? [block.text] : []).join("");
    if (final.messageId !== void 0) byMessage.set(final.messageId, text);
    bySeq.set(final.seq, final.messageId ?? null);
  }
  index = { byMessage, bySeq };
  snapshotIndexes.set(snapshot, index);
  return index;
}
function assistantSource(snapshot, messageId) {
  return indexFor(snapshot).byMessage.get(messageId) ?? "";
}
function messageIdForSeq(snapshot, seq) {
  return indexFor(snapshot).bySeq.get(seq) ?? null;
}
var SessionTranslations = class {
  constructor() {
    __publicField(this, "getSnapshot", () => this.view);
    __publicField(this, "subscribe", (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    });
    this.view = { selection: null, replies: /* @__PURE__ */ new Map() };
    this.listeners = /* @__PURE__ */ new Set();
    this.selectionController = null;
    this.replyRuns = /* @__PURE__ */ new Map();
    this.replyControllers = /* @__PURE__ */ new Map();
  }
  publish(next) {
    this.view = next;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[bilingual] subscriber threw", error);
      }
    }
  }
  dispose() {
    this.selectionController?.abort();
    for (const controller of this.replyControllers.values()) controller.abort();
    this.replyControllers.clear();
    this.replyRuns.clear();
    this.listeners.clear();
  }
  setSelection(selection) {
    this.publish({ ...this.view, selection });
  }
  async translateSelection(text) {
    const current = this.view.selection;
    if (current !== null && current.text === text && current.status !== "error") return;
    this.selectionController?.abort();
    const controller = new AbortController();
    this.selectionController = controller;
    this.setSelection({ text, status: "loading", result: "", error: "", cached: false, warnings: [], glossary: 0 });
    try {
      const response = await fetch(`${API}/translate-plain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
      if (this.view.selection?.text !== text) return;
      this.setSelection({
        text,
        status: "done",
        result: data.text,
        error: "",
        cached: data.cached === true,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
        glossary: Number(data.glossaryTerms) || 0
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (this.view.selection?.text !== text) return;
      this.setSelection({ text, status: "error", result: "", error: errorText(error), cached: false, warnings: [], glossary: 0 });
    } finally {
      if (this.selectionController === controller) this.selectionController = null;
    }
  }
  setReply(messageId, entry) {
    const replies = new Map(this.view.replies);
    if (entry === null) replies.delete(messageId);
    else replies.set(messageId, entry);
    this.publish({ ...this.view, replies });
  }
  async startReply(messageId, text) {
    const entry = this.view.replies.get(messageId);
    if (entry !== void 0 && entry.status === "loading") return;
    const source = String(text ?? "").trim();
    if (source === "") {
      this.setReply(messageId, { status: "error", text: "", error: "\u8FD9\u6761\u56DE\u590D\u6CA1\u6709\u53EF\u7FFB\u8BD1\u7684\u6B63\u6587", visible: true, truncated: false, glossary: 0 });
      return;
    }
    this.replyControllers.get(messageId)?.abort();
    const run = (this.replyRuns.get(messageId) ?? 0) + 1;
    this.replyRuns.set(messageId, run);
    const controller = new AbortController();
    this.replyControllers.set(messageId, controller);
    const live = () => this.replyRuns.get(messageId) === run;
    this.setReply(messageId, { status: "loading", text: "", error: "", visible: true, truncated: false, glossary: 0 });
    try {
      const truncated = source.length > MAX_REPLY_CHARS;
      const chunks = splitReply(truncated ? source.slice(0, MAX_REPLY_CHARS) : source);
      const parts = [];
      let glossary = 0;
      for (const chunk of chunks) {
        if (!live()) return;
        const data = await requestTranslation(chunk, controller.signal);
        parts.push(data.text);
        glossary = Math.max(glossary, Number(data.glossaryTerms) || 0);
      }
      if (!live()) return;
      this.setReply(messageId, {
        status: "done",
        text: parts.join("\n\n"),
        error: "",
        visible: true,
        truncated,
        glossary
      });
    } catch (error) {
      if (!live() || controller.signal.aborted) return;
      this.setReply(messageId, { status: "error", text: "", error: errorText(error), visible: true, truncated: false, glossary: 0 });
    } finally {
      if (this.replyControllers.get(messageId) === controller) this.replyControllers.delete(messageId);
    }
  }
  setReplyVisible(messageId, visible) {
    const entry = this.view.replies.get(messageId);
    if (entry === void 0) return;
    this.setReply(messageId, { ...entry, visible });
  }
  removeReply(messageId) {
    this.replyControllers.get(messageId)?.abort();
    this.replyControllers.delete(messageId);
    this.setReply(messageId, null);
  }
};
function CopyButton({ text, label = "\u590D\u5236" }) {
  const [copied, setCopied] = (0, import_react.useState)(false);
  (0, import_react.useEffect)(() => {
    if (!copied) return void 0;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (0, import_react.createElement)("button", {
    type: "button",
    style: BUTTON,
    // Keep the browser selection alive: the card is dismissed when the
    // selection it belongs to disappears, and a plain click would collapse it.
    onPointerDown: (event) => event.preventDefault(),
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(String(text ?? ""));
        setCopied(true);
      } catch {
        setCopied(false);
      }
    }
  }, copied ? "\u5DF2\u590D\u5236" : label);
}
function SelectionCard({ dismiss, readText, clearSelection, inputActions, useTranslations, translateSelection }) {
  const selection = useTranslations((view) => view.selection);
  const text = typeof readText === "function" ? readText() : null;
  const [insertError, setInsertError] = (0, import_react.useState)("");
  const present = text !== null && String(text).trim() !== "";
  const wasPresent = (0, import_react.useRef)(false);
  (0, import_react.useEffect)(() => {
    if (present) {
      wasPresent.current = true;
      return;
    }
    if (wasPresent.current) dismiss();
  }, [present, dismiss]);
  (0, import_react.useEffect)(() => {
    if (!present) return;
    void translateSelection(String(text));
  }, [present, text, translateSelection]);
  if (!present) return null;
  const insert = () => {
    const result = selection !== null && selection.text === String(text) ? selection.result : "";
    if (result === "" || inputActions === void 0) return;
    const span = inputActions.captureInsertion();
    if (inputActions.insertText(result, span)) {
      setInsertError("");
      clearSelection();
      dismiss();
      return;
    }
    setInsertError("\u8F93\u5165\u6846\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u8BD5");
  };
  const current = selection !== null && selection.text === String(text) ? selection : null;
  const status = current?.status ?? "loading";
  return (0, import_react.createElement)(
    "div",
    { style: CARD, "data-bilingual-selection": "" },
    (0, import_react.createElement)(
      "div",
      { style: { ...ROW, justifyContent: "space-between" } },
      (0, import_react.createElement)(
        "span",
        { style: { ...ROW, gap: "6px", fontWeight: 600 } },
        (0, import_react.createElement)("span", { style: { color: "var(--dsw-alias-state-business-primary, #4c6ef5)" } }, "\u8BD1"),
        status === "loading" ? (0, import_react.createElement)("span", { style: MUTED }, "\u6B63\u5728\u7FFB\u8BD1\u2026") : null,
        current?.cached === true ? (0, import_react.createElement)("span", { style: MUTED }, "\u7F13\u5B58") : null,
        status === "done" && (current?.glossary ?? 0) > 0 ? (0, import_react.createElement)("span", { style: MUTED }, `\u672F\u8BED ${current.glossary}`) : null
      ),
      (0, import_react.createElement)("button", {
        type: "button",
        style: { ...BUTTON, border: "none", padding: "0 4px", color: "inherit", fontSize: "14px" },
        "aria-label": "\u5173\u95ED",
        onClick: () => dismiss()
      }, "\xD7")
    ),
    status === "error" ? (0, import_react.createElement)("div", { style: { color: "var(--dsw-alias-state-error-primary, #d64545)" } }, current?.error || "\u7FFB\u8BD1\u5931\u8D25") : status === "done" ? (0, import_react.createElement)("div", { style: TEXT }, current?.result) : null,
    status === "done" && Array.isArray(current?.warnings) && current.warnings.length > 0 ? (0, import_react.createElement)("div", { style: MUTED }, `\u26A0 ${current.warnings.join("\uFF1B")}`) : null,
    status === "done" ? (0, import_react.createElement)(
      "div",
      { style: ROW },
      (0, import_react.createElement)(CopyButton, { text: current?.result ?? "" }),
      (0, import_react.createElement)("button", {
        type: "button",
        style: BUTTON,
        onPointerDown: (event) => event.preventDefault(),
        onClick: insert
      }, "\u63D2\u5165\u8F93\u5165\u6846"),
      insertError === "" ? null : (0, import_react.createElement)("span", { style: MUTED }, insertError)
    ) : status === "error" ? (0, import_react.createElement)(
      "div",
      { style: ROW },
      (0, import_react.createElement)("button", {
        type: "button",
        style: BUTTON,
        onClick: () => {
          void translateSelection(String(text));
        }
      }, "\u91CD\u8BD5")
    ) : null
  );
}
function ReplyTranslateAction({ messageId, useChat, useTranslations, startReply, setReplyVisible }) {
  const text = useChat((snapshot) => assistantSource(snapshot, messageId));
  const entry = useTranslations((view) => view.replies.get(messageId));
  const loading = entry?.status === "loading";
  const failed = entry?.status === "error";
  const visible = entry !== void 0 && entry.visible === true;
  const label = loading ? "\u8BD1\u2026" : failed ? "\u91CD\u8BD5" : visible ? "\u539F\u6587" : "\u8BD1";
  const title = loading ? "\u6B63\u5728\u7FFB\u8BD1\u8FD9\u6761\u56DE\u590D" : failed ? "\u7FFB\u8BD1\u5931\u8D25\uFF0C\u70B9\u51FB\u91CD\u8BD5" : visible ? "\u6536\u8D77\u8BD1\u6587" : "\u7FFB\u8BD1\u8FD9\u6761\u56DE\u590D";
  return (0, import_react.createElement)("button", {
    type: "button",
    style: { ...ACTION_BUTTON, ...visible || failed ? { color: "var(--dsw-alias-state-business-primary, #4c6ef5)" } : {} },
    "aria-label": title,
    title,
    "aria-pressed": visible,
    disabled: loading || String(text ?? "").trim() === "",
    onClick: () => {
      if (loading) return;
      if (entry === void 0 || failed) startReply(messageId, text);
      else setReplyVisible(messageId, !visible);
    }
  }, label);
}
function ReplyTranslationTail({ seq, useChat, useTranslations, removeReply, setReplyVisible }) {
  const messageId = useChat((snapshot) => messageIdForSeq(snapshot, seq));
  const entry = useTranslations((view) => messageId === null ? void 0 : view.replies.get(messageId));
  if (messageId === null || entry === void 0 || entry.visible !== true) return null;
  const close = () => {
    setReplyVisible(messageId, false);
  };
  return (0, import_react.createElement)(
    "div",
    {
      style: {
        borderLeft: "2px solid var(--dsw-alias-state-business-primary, #4c6ef5)",
        padding: "2px 0 2px 12px",
        marginTop: "4px",
        color: "inherit",
        fontSize: "inherit"
      },
      "data-bilingual-reply": messageId
    },
    (0, import_react.createElement)(
      "div",
      { style: { ...ROW, justifyContent: "space-between", marginBottom: "4px" } },
      (0, import_react.createElement)(
        "span",
        { style: { ...ROW, gap: "6px", ...MUTED, fontWeight: 600 } },
        "\u8BD1",
        entry.status === "loading" ? (0, import_react.createElement)("span", { style: MUTED }, "\u6B63\u5728\u7FFB\u8BD1\u2026") : null,
        entry.truncated === true ? (0, import_react.createElement)("span", { style: MUTED }, `\u4EC5\u524D ${MAX_REPLY_CHARS} \u5B57`) : null,
        entry.status === "done" && (entry.glossary ?? 0) > 0 ? (0, import_react.createElement)("span", { style: MUTED }, `\u672F\u8BED ${entry.glossary}`) : null
      ),
      (0, import_react.createElement)(
        "span",
        { style: ROW },
        entry.status === "done" ? (0, import_react.createElement)(CopyButton, { text: entry.text }) : null,
        (0, import_react.createElement)("button", { type: "button", style: { ...BUTTON, border: "none", padding: "0 4px" }, onClick: close }, "\u6536\u8D77"),
        (0, import_react.createElement)("button", {
          type: "button",
          style: { ...BUTTON, border: "none", padding: "0 4px" },
          title: "\u6E05\u9664\u8FD9\u6761\u8BD1\u6587",
          onClick: () => removeReply(messageId)
        }, "\xD7")
      )
    ),
    entry.status === "loading" ? null : entry.status === "error" ? (0, import_react.createElement)("div", { style: { color: "var(--dsw-alias-state-error-primary, #d64545)" } }, entry.error || "\u7FFB\u8BD1\u5931\u8D25") : (0, import_react.createElement)("div", { style: TEXT }, entry.text)
  );
}
function TranslateIcon(owner = {}) {
  const size = owner.size ?? 16;
  return (0, import_react.createElement)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true"
    },
    (0, import_react.createElement)("path", { d: "M4 5h8M8 3v2c0 4-1.5 7-4 9" }),
    (0, import_react.createElement)("path", { d: "M5 11c2 2.5 4.5 4 7 5" }),
    (0, import_react.createElement)("path", { d: "M14 20l4-10 4 10" }),
    (0, import_react.createElement)("path", { d: "M15.5 16h5" })
  );
}
function apply(ctx) {
  const slots = ctx.slots;
  const stores = /* @__PURE__ */ new Map();
  const storeFor = (sessionId) => {
    let store = stores.get(sessionId);
    if (store === void 0) {
      store = new SessionTranslations();
      stores.set(sessionId, store);
    }
    return store;
  };
  ctx.effect(() => () => {
    for (const store of stores.values()) store.dispose();
    stores.clear();
  }, "dsh-bilingual-reader: per-session translations");
  const sessions = typeof ctx.get === "function" ? ctx.get("sessions", false) : void 0;
  const sessionList = sessions?.list;
  if (sessionList !== void 0 && typeof sessionList.subscribe === "function") {
    ctx.effect(() => {
      const seen = /* @__PURE__ */ new Set();
      const prune = () => {
        const snapshot = sessionList.getSnapshot();
        if (snapshot?.phase !== "ready") return;
        const live = /* @__PURE__ */ new Set([...snapshot.ids ?? [], ...Object.keys(snapshot.byId ?? {})]);
        for (const [id, store] of stores) {
          if (live.has(id)) {
            seen.add(id);
            continue;
          }
          if (!seen.has(id)) continue;
          store.dispose();
          stores.delete(id);
        }
      };
      prune();
      return sessionList.subscribe(prune);
    }, "dsh-bilingual-reader: evict closed sessions");
  }
  slots.inject("sidebar.panellist", () => slots.register({
    name: "sidebar.panellist",
    id: ID,
    order: 3,
    label: () => LABEL
  }, TranslateIcon));
  slots.inject("main", () => slots.register({
    name: "main",
    id: ID,
    key: ID,
    order: 3
  }, () => (0, import_react.createElement)("iframe", {
    src: "/dsh-bilingual-reader/",
    title: LABEL,
    style: {
      display: "block",
      width: "100%",
      height: "100%",
      border: "0",
      background: "transparent"
    }
  })));
  ctx.effect(() => ctx.uiConversation.interactions.register({
    id: ID,
    onInteraction(request) {
      if (request.trigger !== "contextmenu" || request.hasSelection !== true) return;
      const text = request.readText();
      if (text === null || text.trim() === "") return;
      request.open();
    }
  }), "dsh-bilingual-reader: contextmenu interaction");
  slots.inject("conversation.chat.text-interaction", () => slots.register({
    name: "conversation.chat.text-interaction",
    key: ID,
    inject: (sessionId) => {
      const store = storeFor(sessionId);
      return {
        hooks: { translations: store },
        translateSelection: (text) => store.translateSelection(text)
      };
    }
  }, SelectionCard));
  slots.inject("conversation.chat.assistant-actions", () => slots.register({
    name: "conversation.chat.assistant-actions",
    id: ID,
    order: 20,
    inject: (sessionId) => {
      const store = storeFor(sessionId);
      return {
        hooks: { translations: store },
        startReply: (messageId, text) => {
          void store.startReply(messageId, text);
        },
        setReplyVisible: (messageId, visible) => store.setReplyVisible(messageId, visible)
      };
    }
  }, ReplyTranslateAction));
  slots.inject("conversation.chat.turnTail", () => slots.register({
    name: "conversation.chat.turnTail",
    id: ID,
    order: 5,
    inject: (sessionId) => {
      const store = storeFor(sessionId);
      return {
        hooks: { translations: store },
        setReplyVisible: (messageId, visible) => store.setReplyVisible(messageId, visible),
        removeReply: (messageId) => store.removeReply(messageId)
      };
    }
  }, ReplyTranslationTail));
}

    return module.exports
  },
});
