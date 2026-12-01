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

// src/client.js
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_react = require("react");
var name = "dsh-bilingual-reader-client";
var inject = ["slots"];
var ID = "dsh-bilingual-reader";
var LABEL = "\u53CC\u8BED\u9605\u8BFB";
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
}

    return module.exports
  },
});
