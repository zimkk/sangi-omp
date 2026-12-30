// Runs in every page of the browser on a Mac, in a world of its own that the page cannot see.
//
// WebKit has no DevTools protocol, which the app and its agents speak. This answers the part of
// it they use, so that nothing else has to know which engine a page is in.
(() => {
  if (globalThis.__sangi) return;

  const post = (method, params = {}) => {
    try {
      webkit.messageHandlers.sangi.postMessage(JSON.stringify({ method, params }));
    } catch {
      // The page is going away
    }
  };
  const squeeze = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const tag = (el) => (el.localName || "").toLowerCase();
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  // ---- Nodes by number -------------------------------------------------------------------

  const byId = new Map();
  const ids = new WeakMap();
  // Not from 1, or a number from the page before could be that of something else in this one
  let lastId = Math.floor(Math.random() * 2 ** 31) * 2 ** 20;

  function idOf(node) {
    let id = ids.get(node);
    if (!id) {
      id = ++lastId;
      ids.set(node, id);
      byId.set(id, new WeakRef(node));
    }
    return id;
  }

  function nodeOf(id) {
    const node = byId.get(Number(id))?.deref();
    if (!node?.isConnected) throw new Error("No node with given id found");
    return node;
  }

  const elementOf = (node) => (node.nodeType === 1 ? node : (node.parentElement ?? node.getRootNode().host));

  // ---- Frames ----------------------------------------------------------------------------

  const isFrame = (el) => tag(el) === "iframe" || tag(el) === "frame";

  /** The document in a frame, or null when it is one of another site. */
  function documentIn(frame) {
    try {
      return frame.contentDocument;
    } catch {
      return null;
    }
  }

  /** Where the content of a frame begins, seen from the document it is in. */
  function insets(frame) {
    const box = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    return {
      x: box.left + frame.clientLeft + (parseFloat(style.paddingLeft) || 0),
      y: box.top + frame.clientTop + (parseFloat(style.paddingTop) || 0),
    };
  }

  /** Where a document begins, seen from the page. */
  function origin(doc) {
    let [x, y] = [0, 0];
    for (let win = doc.defaultView; win && win !== window; win = win.parent) {
      const at = insets(win.frameElement);
      x += at.x;
      y += at.y;
    }
    return { x, y };
  }

  /** What is at this place of the page, down to the innermost document and shadow tree. */
  function hit(x, y) {
    let doc = document;
    let [left, top] = [x, y];
    for (;;) {
      let el = doc.elementFromPoint(left, top);
      while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(left, top);
        if (!inner || inner === el) break;
        el = inner;
      }
      if (!el) return { el: doc.documentElement, x: left, y: top, doc };
      if (!isFrame(el)) return { el, x: left, y: top, doc };
      const inside = documentIn(el);
      if (!inside) return { el, x: left, y: top, doc, foreign: true };
      const at = insets(el);
      doc = inside;
      left -= at.x;
      top -= at.y;
    }
  }

  /** What has the keyboard. */
  function active() {
    let el = document.activeElement;
    for (;;) {
      const inner = el?.shadowRoot?.activeElement ?? (el && isFrame(el) ? documentIn(el)?.activeElement : null);
      if (!inner) return el ?? document.body ?? document.documentElement;
      el = inner;
    }
  }

  const parentOf = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;

  function closest(el, test) {
    for (let at = el; at; at = parentOf(at)) if (test(at)) return at;
    return null;
  }

  // ---- The page as a screen reader has it -------------------------------------------------

  const SKIPPED = new Set(["script", "style", "noscript", "template", "head", "meta", "link", "title", "param", "source", "track", "base"]);
  const ROLES = {
    button: "button", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
    nav: "navigation", main: "main", aside: "complementary", article: "article", ul: "list", ol: "list", menu: "list",
    li: "listitem", table: "table", tr: "row", td: "cell", dialog: "dialog", p: "paragraph", fieldset: "group",
    figure: "figure", hr: "separator", progress: "progressbar", meter: "meter", option: "option", optgroup: "group",
    textarea: "textbox", video: "Video", audio: "Audio", canvas: "Canvas", label: "LabelText", dt: "term",
    dd: "definition", blockquote: "blockquote", code: "code", details: "group", output: "status", caption: "caption",
    summary: "button", search: "search", iframe: "Iframe", frame: "Iframe", math: "math", time: "time",
  };
  const INPUTS = {
    checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox", button: "button",
    submit: "button", reset: "button", image: "button", file: "button", color: "button",
  };
  /** Roles whose name is what is in them. */
  const NAMED_BY_CONTENT = new Set([
    "button", "link", "heading", "checkbox", "radio", "switch", "option", "tab", "menuitem", "menuitemcheckbox",
    "menuitemradio", "treeitem", "cell", "gridcell", "columnheader", "rowheader", "tooltip", "caption",
  ]);
  const EDITABLE_INPUT = /^(text|search|url|tel|email|password|number|)$/;
  const PICKED_INPUT = /^(date|time|month|week|datetime-local|color|range)$/;

  const typeOf = (el) => (tag(el) === "input" ? el.type : "");
  const isTextField = (el) => tag(el) === "textarea" || (tag(el) === "input" && EDITABLE_INPUT.test(el.type));
  const isEditingHost = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;

  function roleOf(el) {
    const given = squeeze(el.getAttribute("role")).split(" ")[0].toLowerCase();
    if (given === "none" || given === "presentation") return "generic";
    if (given) return given === "img" ? "image" : given;
    const name = tag(el);
    switch (name) {
      case "a":
      case "area":
        return el.hasAttribute("href") ? "link" : "generic";
      case "input":
        return el.hasAttribute("list") ? "combobox" : (INPUTS[el.type] ?? "textbox");
      case "select":
        return el.multiple || el.size > 1 ? "listbox" : "combobox";
      case "img":
      case "svg":
        return "image";
      case "th":
        return el.scope === "row" ? "rowheader" : "columnheader";
      case "header":
      case "footer":
        if (el.closest("article, aside, main, nav, section")) return "generic";
        return name === "header" ? "banner" : "contentinfo";
      case "section":
        return el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") ? "region" : "generic";
      case "form":
        return el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") ? "form" : "generic";
      default:
        return ROLES[name] ?? (isEditingHost(el) ? "textbox" : "generic");
    }
  }

  /** Whether an element, with everything in it, is not there to be seen. */
  function isGone(el, style) {
    if (SKIPPED.has(tag(el)) || el.getAttribute("aria-hidden") === "true" || el.inert) return true;
    if (tag(el) === "input" && el.type === "hidden") return true;
    return (style ?? getComputedStyle(el)).display === "none";
  }

  function childrenOf(el) {
    if (el.shadowRoot) return Array.from(el.shadowRoot.childNodes);
    if (tag(el) === "slot") {
      const given = el.assignedNodes({ flatten: true });
      if (given.length > 0) return given;
    }
    if (tag(el) === "details" && !el.open) {
      return Array.from(el.children).filter((c) => tag(c) === "summary").slice(0, 1);
    }
    return Array.from(el.childNodes);
  }

  function textOf(node, most = 1000, depth = 0) {
    if (node.nodeType === 3) return node.data;
    if (node.nodeType !== 1 || depth > 40) return "";
    const style = getComputedStyle(node);
    if (isGone(node, style)) return "";
    const label = node.getAttribute("aria-label");
    if (label && depth > 0) return ` ${label} `;
    const name = tag(node);
    if (name === "img") return ` ${node.alt} `;
    if (name === "svg") return ` ${node.querySelector("title")?.textContent ?? ""} `;
    if (name === "input" || name === "select" || name === "textarea") return depth > 0 ? ` ${valueOf(node)} ` : "";
    let text = "";
    for (const child of childrenOf(node)) {
      text += textOf(child, most - text.length, depth + 1);
      if (text.length >= most) break;
    }
    return /^inline/.test(style.display) && style.display !== "inline-block" ? text : ` ${text} `;
  }

  function named(el, attribute) {
    const root = el.getRootNode();
    return squeeze(
      squeeze(el.getAttribute(attribute))
        .split(" ")
        .map((id) => (id && root.getElementById?.(id)) || null)
        .filter(Boolean)
        .map((n) => n.getAttribute("aria-label") || textOf(n))
        .join(" ")
    );
  }

  function nameOf(el, role) {
    const own = named(el, "aria-labelledby") || squeeze(el.getAttribute("aria-label"));
    if (own) return own;
    const name = tag(el);
    if (el.labels?.length) {
      const labels = squeeze(Array.from(el.labels).map((l) => textOf(l)).join(" "));
      if (labels) return labels;
    }
    if (name === "input") {
      if (el.type === "submit" || el.type === "reset" || el.type === "button") {
        const value = el.value || { submit: "Submit", reset: "Reset" }[el.type];
        if (value) return squeeze(value);
      }
      if (el.type === "file") return "Choose file";
      if (el.type === "image" && el.alt) return squeeze(el.alt);
    }
    if (name === "img" && el.alt) return squeeze(el.alt);
    if (name === "option" && el.label) return squeeze(el.label);
    const inside = { fieldset: "legend", figure: "figcaption", table: "caption", svg: "title" }[name];
    if (inside) {
      const found = squeeze(el.querySelector(`:scope > ${inside}`)?.textContent);
      if (found) return found;
    }
    if (NAMED_BY_CONTENT.has(role)) {
      const content = squeeze(textOf(el));
      if (content) return content;
    }
    return squeeze(el.getAttribute("title") || el.getAttribute("placeholder") || el.getAttribute("aria-placeholder"));
  }

  function valueOf(el) {
    const name = tag(el);
    if (name === "input") {
      if (/^(checkbox|radio|submit|reset|button|image|hidden)$/.test(el.type)) return "";
      if (el.type === "password") return "•".repeat(el.value.length);
      return el.type === "file" ? Array.from(el.files ?? [], (f) => f.name).join(", ") : el.value;
    }
    if (name === "textarea" || name === "progress" || name === "meter") return String(el.value ?? "");
    if (name === "select") return Array.from(el.selectedOptions, (o) => squeeze(o.label)).join(", ");
    if (isEditingHost(el)) return squeeze(el.innerText).slice(0, 1000);
    return el.getAttribute("aria-valuetext") ?? el.getAttribute("aria-valuenow") ?? "";
  }

  function propertiesOf(el, role, focused) {
    const out = [];
    const add = (name, value) => out.push({ name, value: { value } });
    const aria = (name) => el.getAttribute(`aria-${name}`);
    const name = tag(el);
    if (role === "heading") add("level", Number(aria("level")) || Number(name.slice(1)) || 2);
    if (name === "input" && (el.type === "checkbox" || el.type === "radio")) {
      add("checked", el.indeterminate ? "mixed" : String(el.checked));
    } else if (aria("checked")) add("checked", aria("checked"));
    if (aria("pressed")) add("pressed", aria("pressed"));
    if (name === "summary" && tag(el.parentElement ?? el) === "details") add("expanded", el.parentElement.open);
    else if (aria("expanded")) add("expanded", aria("expanded") === "true");
    if (name === "option" ? el.selected : aria("selected") === "true") add("selected", true);
    if (aria("disabled") === "true" || el.matches(":disabled")) add("disabled", true);
    if (aria("readonly") === "true" || el.readOnly === true) add("readonly", true);
    if (aria("required") === "true" || el.required === true) add("required", true);
    if (aria("modal") === "true" || (name === "dialog" && el.open && isModal(el))) add("modal", true);
    if (aria("busy") === "true") add("busy", true);
    if (aria("invalid") && aria("invalid") !== "false") add("invalid", "true");
    if (role === "link" && el.href) add("url", String(el.href.baseVal ?? el.href));
    if (el === focused) add("focused", true);
    return out;
  }

  function isModal(el) {
    try {
      return el.matches(":modal");
    } catch {
      return false;
    }
  }

  const openModal = () => Array.from(document.querySelectorAll("dialog[open]")).filter(isModal).pop();

  const MOST_NODES = 20_000;

  function accessibilityTree(doc) {
    const focused = active();
    const nodes = [];
    const add = (parent, node) => {
      node.nodeId = String(nodes.length + 1);
      node.childIds = [];
      if (parent) {
        node.parentId = parent.nodeId;
        parent.childIds.push(node.nodeId);
      }
      nodes.push(node);
      return node;
    };
    const walk = (dom, parent, hidden) => {
      if (nodes.length >= MOST_NODES) return;
      if (dom.nodeType === 3) {
        const text = squeeze(dom.data);
        if (text && !hidden) {
          add(parent, { role: { value: "StaticText" }, name: { value: text }, backendDOMNodeId: idOf(dom) });
        }
        return;
      }
      if (dom.nodeType !== 1) return;
      const style = getComputedStyle(dom);
      const name = tag(dom);
      // Options of a closed dropdown have no box, and are what an agent wants to know
      const isOption = name === "option" || name === "optgroup";
      if (!isOption && isGone(dom, style)) return;
      const unseen = style.visibility === "hidden" || style.visibility === "collapse";
      const role = roleOf(dom);
      let below = parent;
      if (!unseen) {
        const called = nameOf(dom, role);
        const bare = role === "generic" || (role === "image" && !called);
        if (!bare || (called && dom.hasAttribute("aria-label"))) {
          const about = named(dom, "aria-describedby") || squeeze(dom.getAttribute("title"));
          below = add(parent, {
            role: { value: role },
            name: { value: called },
            value: { value: valueOf(dom) },
            ...(about && about !== called ? { description: { value: about } } : {}),
            properties: propertiesOf(dom, role, focused),
            backendDOMNodeId: idOf(dom),
          });
        }
      }
      if (name === "svg" || name === "textarea" || role === "Iframe") return;
      for (const child of childrenOf(dom)) walk(child, below, unseen);
    };
    const root = add(null, {
      role: { value: "RootWebArea" },
      name: { value: doc.title },
      backendDOMNodeId: idOf(doc),
    });
    const top = doc.body ?? doc.documentElement;
    if (top) walk(top, root, false);
    return nodes;
  }

  // ---- Places ----------------------------------------------------------------------------

  function boxes(node) {
    if (node.nodeType === 3) {
      const range = node.ownerDocument.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects());
    }
    const own = Array.from(node.getClientRects());
    if (own.length > 0 || node.nodeType !== 1) return own;
    // Has no box itself, only what is in it
    return Array.from(node.children).flatMap(boxes);
  }

  function quads(node) {
    const at = origin(node.ownerDocument);
    return boxes(node)
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => {
        const [l, t, rt, b] = [r.left + at.x, r.top + at.y, r.right + at.x, r.bottom + at.y];
        return [l, t, rt, t, rt, b, l, b];
      });
  }

  /** Whether the middle of it can be seen without scrolling. */
  function inView(el, node) {
    const box = boxes(node).find((r) => r.width > 0 && r.height > 0);
    if (!box) return true;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const win = el.ownerDocument.defaultView;
    if (x < 0 || y < 0 || x > win.innerWidth || y > win.innerHeight) return false;
    for (let at = parentOf(el); at && at !== el.ownerDocument.documentElement; at = parentOf(at)) {
      if (getComputedStyle(at).overflow === "visible" || at === el.ownerDocument.body) continue;
      const frame = at.getBoundingClientRect();
      if (x < frame.left || y < frame.top || x > frame.right || y > frame.bottom) return false;
    }
    return true;
  }

  function reveal(node) {
    const el = elementOf(node);
    if (!inView(el, node)) el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const frame = el.ownerDocument.defaultView?.frameElement;
    if (frame) reveal(frame);
  }

  function metrics() {
    const root = document.scrollingElement ?? document.documentElement;
    const html = document.documentElement;
    return {
      cssVisualViewport: {
        clientWidth: html.clientWidth || innerWidth,
        clientHeight: document.compatMode === "BackCompat" ? innerHeight : html.clientHeight || innerHeight,
        pageX: scrollX,
        pageY: scrollY,
      },
      cssContentSize: { width: root.scrollWidth, height: root.scrollHeight },
    };
  }

  // ---- Mouse -----------------------------------------------------------------------------

  /** WebKit's own number for the mouse. */
  const POINTER = 1;
  const BUTTONS = { left: 0, middle: 1, right: 2 };
  const HELD = { left: 1, middle: 4, right: 2 };
  const isDropdown = (el) => tag(el) === "select" && !el.multiple && el.size <= 1;
  const mouse = { over: null, down: null, buttons: 0, source: null, drag: null, x: 0, y: 0, count: 0 };

  function fire(el, Type, type, at, more = {}) {
    const win = el.ownerDocument.defaultView ?? window;
    const quiet = /(enter|leave)$/.test(type) && !type.startsWith("drag");
    return el.dispatchEvent(
      new Type(type, {
        bubbles: !quiet,
        cancelable: !quiet,
        composed: true,
        view: win,
        clientX: at.x,
        clientY: at.y,
        screenX: win.screenX + at.x,
        screenY: win.screenY + at.y,
        buttons: mouse.buttons,
        ...(Type === PointerEvent ? { pointerId: POINTER, pointerType: "mouse", isPrimary: true, width: 1, height: 1, pressure: mouse.buttons ? 0.5 : 0 } : {}),
        ...more,
      })
    );
  }

  /**
   * Sends an event of which WebKit itself is to do nothing: nobody here could close the menu of a
   * dropdown, a slider would follow the mouse of the user, and a space in a field scroll the page.
   * Tells whether the page left it alone.
   */
  function alone(el, type, send) {
    const win = el.ownerDocument.defaultView;
    const places = [...lineage(el), el.ownerDocument, win];
    let free = true;
    const last = (event) => {
      if (event.currentTarget !== win && !event.cancelBubble) return;
      free = !event.defaultPrevented;
      event.preventDefault();
    };
    for (const at of places) at.addEventListener(type, last);
    send();
    for (const at of places) at.removeEventListener(type, last);
    return free;
  }

  // WebKit lets nothing capture a mouse that it does not know to be pressed, so the page's own
  // calls are noted instead. The script in the page's world tells about them.
  let captor = null;
  addEventListener("sangi:capture", (event) => (captor = event.composedPath()[0]), true);
  addEventListener("sangi:release", () => (captor = null), true);

  /** Who hears of the mouse: what captured it while a button is held, or what is under it. */
  const listener = (el) => (mouse.buttons && captor?.isConnected ? captor : el);

  function lineage(el) {
    const out = [];
    for (let at = el; at; at = parentOf(at)) out.push(at);
    return out;
  }

  function moveOver(el, at) {
    const from = mouse.over?.isConnected ? mouse.over : null;
    if (from === el) return;
    mouse.over = el;
    const [before, now] = [from ? lineage(from) : [], lineage(el)];
    if (from) {
      fire(from, PointerEvent, "pointerout", at, { relatedTarget: el });
      for (const n of before) if (!now.includes(n)) fire(n, PointerEvent, "pointerleave", at, { relatedTarget: el });
      fire(from, MouseEvent, "mouseout", at, { relatedTarget: el });
      for (const n of before) if (!now.includes(n)) fire(n, MouseEvent, "mouseleave", at, { relatedTarget: el });
    }
    fire(el, PointerEvent, "pointerover", at, { relatedTarget: from });
    for (const n of now.slice().reverse()) if (!before.includes(n)) fire(n, PointerEvent, "pointerenter", at, { relatedTarget: from });
    fire(el, MouseEvent, "mouseover", at, { relatedTarget: from });
    for (const n of now.slice().reverse()) if (!before.includes(n)) fire(n, MouseEvent, "mouseenter", at, { relatedTarget: from });
  }

  const FOCUSABLE = "input, select, textarea, button, a[href], area[href], summary, iframe, audio[controls], video[controls], [tabindex], [contenteditable]";
  const canFocus = (el) => el.matches?.(FOCUSABLE) && !el.matches(":disabled") && !(el.isContentEditable === false && el.getAttribute("contenteditable") === "false" && !el.hasAttribute("tabindex"));

  /** Gives an element the keyboard. A page that is not in front may not be told, so it is here. */
  function focus(el) {
    const before = active();
    if (before === el) return true;
    let told = false;
    const heard = () => (told = true);
    el.addEventListener("focus", heard, { capture: true, once: true });
    el.focus({ preventScroll: true });
    el.removeEventListener("focus", heard, { capture: true });
    if (active() !== el && !closest(active(), (n) => n === el)) return false;
    if (!told) {
      if (before?.isConnected && before !== before.ownerDocument.body) {
        before.dispatchEvent(new FocusEvent("blur", { relatedTarget: el, composed: true }));
        before.dispatchEvent(new FocusEvent("focusout", { relatedTarget: el, bubbles: true, composed: true }));
      }
      el.dispatchEvent(new FocusEvent("focus", { relatedTarget: before, composed: true }));
      el.dispatchEvent(new FocusEvent("focusin", { relatedTarget: before, bubbles: true, composed: true }));
    }
    return true;
  }

  function changed(el, types = ["input", "change"]) {
    for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true, composed: type === "input" }));
  }

  /** Puts the handle of a slider where the mouse is. */
  function slide(el, at) {
    const box = el.getBoundingClientRect();
    const [min, max] = [Number(el.min || 0), Number(el.max || 100)];
    const upright = box.height > box.width;
    let part = upright ? 1 - (at.y - box.top) / box.height : (at.x - box.left) / box.width;
    if (!upright && getComputedStyle(el).direction === "rtl") part = 1 - part;
    const before = el.value;
    el.value = String(min + Math.max(0, Math.min(1, part)) * (max - min));
    if (el.value !== before) changed(el, ["input"]);
  }

  function select(el, at, count) {
    if (isTextField(el)) {
      const length = el.value.length;
      try {
        if (count > 1) el.select();
        else el.setSelectionRange(length, length);
      } catch {
        // Numbers and addresses have no caret to ask about
      }
      return;
    }
    const doc = el.ownerDocument;
    const range = doc.caretRangeFromPoint?.(at.x, at.y);
    const chosen = doc.defaultView.getSelection();
    if (!range || !chosen) return;
    chosen.removeAllRanges();
    chosen.addRange(range);
    if (count === 2) {
      chosen.modify("move", "backward", "word");
      chosen.modify("extend", "forward", "word");
    } else if (count > 2) {
      const block = closest(el, (n) => !/^inline/.test(getComputedStyle(n).display));
      if (block) chosen.selectAllChildren(block);
    }
  }

  const FOREIGN = "This part belongs to another site inside the page, which can only be looked at here.";

  function drag(at, target) {
    const { drag: held } = mouse;
    const send = (el, type, more = {}) =>
      fire(el, DragEvent, type, at, { dataTransfer: held.data, ...more });
    if (target !== held.over) {
      send(target, "dragenter", { relatedTarget: held.over });
      if (held.over?.isConnected) send(held.over, "dragleave", { relatedTarget: target });
      held.over = target;
    }
    send(held.source, "drag");
    held.welcome = !send(target, "dragover");
  }

  function mouseEvent({ type, x, y, button = "left", clickCount = 1, deltaX = 0, deltaY = 0 }) {
    const place = hit(x, y);
    const at = { x: place.x, y: place.y };
    if (type === "mouseMoved") {
      if (mouse.drag) return drag(at, place.el);
      if (mouse.source && Math.hypot(x - mouse.x, y - mouse.y) > 3) {
        const source = mouse.source;
        mouse.source = null;
        mouse.drag = { source, data: new DataTransfer(), over: null, welcome: false };
        if (fire(source, DragEvent, "dragstart", at, { dataTransfer: mouse.drag.data })) return drag(at, place.el);
        mouse.drag = null;
      }
      const to = listener(place.el);
      if (to === place.el) moveOver(place.el, at);
      fire(to, PointerEvent, "pointermove", at, { button: -1 });
      fire(to, MouseEvent, "mousemove", at);
      if (mouse.down && typeOf(mouse.down) === "range") slide(mouse.down, at);
      return undefined;
    }
    if (type === "mouseWheel") {
      const went = fire(place.el, WheelEvent, "wheel", at, { deltaX, deltaY, deltaMode: 0 });
      if (went) scroll(place.el, deltaX, deltaY);
      return undefined;
    }
    if (place.foreign) throw new Error(FOREIGN);
    const which = BUTTONS[button] ?? 0;
    if (type === "mousePressed") {
      mouse.buttons |= HELD[button] ?? 1;
      Object.assign(mouse, { down: place.el, x, y, count: clickCount });
      captor = null;
      if (place.el.closest(":disabled")) return undefined;
      const heard = fire(place.el, PointerEvent, "pointerdown", at, { button: which });
      const press = () => fire(place.el, MouseEvent, "mousedown", at, { button: which, detail: clickCount });
      const own = isDropdown(place.el) || typeOf(place.el) === "range";
      const free = !heard || (own ? alone(place.el, "mousedown", press) : press());
      if (free && which === 0) {
        const chosen = closest(place.el, canFocus);
        // Buttons and links do not take the keyboard here, as anywhere on a Mac
        const takes = chosen && !(/^(button|a|summary)$/.test(tag(chosen)) && !chosen.hasAttribute("tabindex"));
        if (takes) focus(chosen);
        else {
          const before = active();
          if (before && before !== document.body && !closest(place.el, (n) => n === before)) before.blur?.();
        }
        if (takes && (isTextField(chosen) || chosen.isContentEditable)) select(isTextField(chosen) ? chosen : place.el, at, clickCount);
        if (typeOf(place.el) === "range") slide(place.el, at);
        mouse.source = closest(place.el, (n) => n.draggable && n.getAttribute("draggable") === "true");
      }
      if (which === 2) fire(place.el, MouseEvent, "contextmenu", at, { button: 2 });
      return undefined;
    }
    if (type !== "mouseReleased") throw new Error(`Unknown mouse event ${type}`);
    const { down, drag: held, count } = mouse;
    mouse.buttons &= ~(HELD[button] ?? 1);
    if (held) {
      Object.assign(mouse, { down: null, drag: null, source: null });
      const over = held.over?.isConnected ? held.over : place.el;
      const data = { dataTransfer: held.data };
      if (held.welcome) fire(over, DragEvent, "drop", at, data);
      else fire(over, DragEvent, "dragleave", at, data);
      if (held.source.isConnected) fire(held.source, DragEvent, "dragend", at, data);
      return undefined;
    }
    const to = captor?.isConnected ? captor : place.el;
    captor = null;
    Object.assign(mouse, { down: null, source: null });
    if (!place.el.closest(":disabled")) {
      fire(to, PointerEvent, "pointerup", at, { button: which });
      fire(to, MouseEvent, "mouseup", at, { button: which, detail: count });
    }
    if (down && typeOf(down) === "range") changed(down, ["change"]);
    // A click is of what both ends of it have in common
    const both = down?.isConnected ? closest(down, (n) => n === place.el || lineage(place.el).includes(n)) : null;
    if (!both || both.closest(":disabled")) return undefined;
    if (which !== 0) {
      fire(both, MouseEvent, "auxclick", at, { button: which, detail: count });
      return undefined;
    }
    fire(both, MouseEvent, "click", at, { button: 0, detail: count });
    if (count === 2 && both.isConnected) fire(both, MouseEvent, "dblclick", at, { button: 0, detail: 2 });
    return undefined;
  }

  /** Scrolls what the wheel would scroll. */
  function scroll(el, dx, dy) {
    for (let at = el; at; ) {
      const doc = at.ownerDocument;
      const root = doc.scrollingElement ?? doc.documentElement;
      const isRoot = at === root || at === doc.documentElement || at === doc.body;
      const box = isRoot ? root : at;
      const style = getComputedStyle(box);
      const free = (axis) => isRoot ? style[axis] !== "hidden" : /auto|scroll|overlay/.test(style[axis]);
      const [left, top] = [box.scrollLeft, box.scrollTop];
      if ((dy && free("overflowY")) || (dx && free("overflowX"))) {
        box.scrollBy({ left: dx, top: dy, behavior: "instant" });
        if (box.scrollLeft !== left || box.scrollTop !== top) return;
      }
      at = isRoot ? doc.defaultView?.frameElement : parentOf(at);
    }
  }

  // ---- Keyboard --------------------------------------------------------------------------

  /** Sets what the browser itself has a picker for. */
  function setValue(el, value) {
    el.value = value;
    if (value && !el.value) throw new Error(`"${value}" is not a value this ${el.type} field takes.`);
    changed(el);
  }

  function insert(text) {
    const el = active();
    if (tag(el) === "input" && PICKED_INPUT.test(el.type)) return setValue(el, text);
    if (el.readOnly || el.matches?.(":disabled")) throw new Error("This field cannot be changed.");
    if (!isTextField(el) && !el.isContentEditable) return undefined;
    const doc = el.ownerDocument;
    if (doc.execCommand("insertText", false, text) || !isTextField(el)) return undefined;
    const [from, to] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length];
    try {
      el.setRangeText(text, from, to, "end");
    } catch {
      el.value += text;
    }
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
    return undefined;
  }

  function tabStops(root = document, out = []) {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) tabStops(el.shadowRoot, out);
      if (!canFocus(el) || el.tabIndex < 0 || el.inert || el.closest("[inert]")) continue;
      if (el.getClientRects().length === 0 || getComputedStyle(el).visibility === "hidden") continue;
      if (el.type === "radio" && !el.checked && el.name && el.form?.elements[el.name]?.value) continue;
      out.push(el);
    }
    return out;
  }

  function nextStop(from, back) {
    const stops = tabStops(openModal() ?? document);
    const order = [...stops.filter((e) => e.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...stops.filter((e) => e.tabIndex === 0)];
    if (order.length === 0) return;
    const at = order.indexOf(from);
    const to = at < 0 && !back ? 0 : at < 0 ? order.length - 1 : (at + (back ? -1 : 1) + order.length) % order.length;
    reveal(order[to]);
    focus(order[to]);
    if (isTextField(order[to])) order[to].select?.();
  }

  function moveCaret(el, key, extend) {
    const doc = el.ownerDocument;
    if (isTextField(el)) {
      let [from, to] = [0, 0];
      try {
        [from, to] = [el.selectionStart, el.selectionEnd];
      } catch {
        return;
      }
      if (from === null) return;
      const text = el.value;
      const backward = el.selectionDirection === "backward";
      let at = backward ? from : to;
      const anchor = backward ? to : from;
      const line = text.lastIndexOf("\n", at - 1) + 1;
      const end = (from2) => (text.indexOf("\n", from2) < 0 ? text.length : text.indexOf("\n", from2));
      if (!extend && from !== to && /^Arrow(Left|Right)$/.test(key)) at = key === "ArrowLeft" ? from : to;
      else if (key === "ArrowLeft") at = Math.max(0, at - 1);
      else if (key === "ArrowRight") at = Math.min(text.length, at + 1);
      else if (key === "Home") at = line;
      else if (key === "End") at = end(at);
      else if (key === "ArrowUp") at = line === 0 ? 0 : Math.min(text.lastIndexOf("\n", line - 2) + 1 + (at - line), line - 1);
      else if (key === "ArrowDown") at = end(at) === text.length ? text.length : Math.min(end(at) + 1 + (at - line), end(end(at) + 1));
      if (extend) el.setSelectionRange(Math.min(anchor, at), Math.max(anchor, at), at < anchor ? "backward" : "forward");
      else el.setSelectionRange(at, at);
      return;
    }
    const [way, by] = {
      ArrowLeft: ["left", "character"], ArrowRight: ["right", "character"], ArrowUp: ["backward", "line"],
      ArrowDown: ["forward", "line"], Home: ["backward", "lineboundary"], End: ["forward", "lineboundary"],
    }[key];
    doc.defaultView.getSelection()?.modify(extend ? "extend" : "move", way, by);
  }

  /**
   * Does what the browser does with a key that the page left alone. WebKit does some of it itself
   * after a keypress: Enter sends forms and presses buttons, and Space scrolls.
   */
  function act(el, { key, text, modifiers = 0, commands = [] }) {
    const doc = el.ownerDocument;
    const name = tag(el);
    const field = isTextField(el);
    const writable = (field && !el.readOnly) || el.isContentEditable;
    const [shift, held] = [(modifiers & 8) !== 0, (modifiers & 7) !== 0];
    if (commands.length > 0) {
      for (const command of commands) {
        if (command === "selectAll" && field) el.select();
        else doc.execCommand(command);
      }
      return;
    }
    if (held) return;
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[key];
    if (key === "Tab") return void nextStop(el, shift);
    if (key === "Escape") {
      const open = openModal();
      if (open?.dispatchEvent(new Event("cancel", { cancelable: true }))) open.close();
      return;
    }
    if (key === "Enter") {
      if (name === "textarea" && writable) insert("\n");
      else if (el.isContentEditable) doc.execCommand(shift ? "insertLineBreak" : "insertParagraph");
      else if (/^(a|area)$/.test(name)) el.click();
      return;
    }
    if (key === " " && !writable) {
      if (/^(button|summary)$/.test(name) || /^(checkbox|radio|button|submit|reset|file|color)$/.test(typeOf(el))) el.click();
      return;
    }
    if (writable && (key === "Backspace" || key === "Delete")) {
      doc.execCommand(key === "Backspace" ? "delete" : "forwardDelete");
      return;
    }
    if (by && typeOf(el) === "radio") {
      const group = Array.from((el.form ?? doc).querySelectorAll('input[type="radio"]')).filter((r) => r.name === el.name && !r.disabled);
      // Down and right go on in the list, up and left go back
      const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
      const next = group[(group.indexOf(el) + step + group.length) % group.length];
      focus(next);
      next.click();
      return;
    }
    if (by && (typeOf(el) === "range" || (typeOf(el) === "number" && /Up|Down/.test(key)))) {
      const before = el.value;
      if (by > 0) el.stepUp();
      else el.stepDown();
      if (el.value !== before) changed(el);
      return;
    }
    if (by && name === "select") {
      const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
      let at = el.selectedIndex + step;
      while (el.options[at]?.disabled) at += step;
      if (el.options[at]) {
        el.selectedIndex = at;
        changed(el);
      }
      return;
    }
    if ((field || el.isContentEditable) && (by || key === "Home" || key === "End")) return void moveCaret(el, key, shift);
    if (text && writable) return void insert(text);
    const page = 0.9 * innerHeight;
    const far = document.documentElement.scrollHeight + 1e6;
    const go = {
      ArrowUp: [0, -40], ArrowDown: [0, 40], ArrowLeft: [-40, 0], ArrowRight: [40, 0],
      PageUp: [0, -page], PageDown: [0, page], Home: [0, -far], End: [0, far],
    }[key];
    if (go) scroll(el, ...go);
  }

  function keyEvent(event) {
    const { type, key, code, modifiers = 0, windowsVirtualKeyCode: number = 0, text } = event;
    const el = active();
    const send = (kind, value) =>
      el.dispatchEvent(
        new KeyboardEvent(kind, {
          key, code, bubbles: true, cancelable: true, composed: true, view: el.ownerDocument.defaultView,
          altKey: (modifiers & 1) !== 0, ctrlKey: (modifiers & 2) !== 0, metaKey: (modifiers & 4) !== 0, shiftKey: (modifiers & 8) !== 0,
          keyCode: value, which: value, charCode: kind === "keypress" ? value : 0,
        })
      );
    if (type === "keyUp") return void send("keyup", number);
    if (!send("keydown", number)) return;
    const press = () => send("keypress", text.charCodeAt(0));
    const own = isDropdown(el) || (key === " " && (isTextField(el) || el.isContentEditable));
    if (text && !(own ? alone(el, "keypress", press) : press())) return;
    act(el, event);
  }

  // ---- Pointing at an element ------------------------------------------------------------

  let pointing = null;

  function stopPointing() {
    pointing?.remove();
    pointing = null;
  }

  function startPointing(config) {
    stopPointing();
    const color = (c, fallback) => (c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})` : fallback);
    const host = document.createElement("div");
    // Above the page, and taking every event, so that nothing in it is used by accident
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair;";
    const root = host.attachShadow({ mode: "closed" });
    const frame = document.createElement("div");
    frame.style.cssText = `position: fixed; display: none; box-sizing: border-box; pointer-events: none; background: ${color(config.contentColor, "rgba(232,111,74,.25)")}; border: 1px solid ${color(config.borderColor, "rgb(232,111,74)")}; border-radius: 2px;`;
    const label = document.createElement("div");
    label.style.cssText = "position: fixed; display: none; pointer-events: none; padding: 3px 7px; border-radius: 5px; background: #212120; color: #fff; font: 11px/1.4 -apple-system, system-ui, sans-serif; white-space: nowrap;";
    root.append(frame, label);
    const under = (event) => {
      host.style.pointerEvents = "none";
      const { el } = hit(event.clientX, event.clientY);
      host.style.pointerEvents = "auto";
      return el;
    };
    const stop = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    host.addEventListener("mousemove", (event) => {
      stop(event);
      const el = under(event);
      const box = el.getBoundingClientRect();
      const at = origin(el.ownerDocument);
      const [left, top] = [box.left + at.x, box.top + at.y];
      Object.assign(frame.style, { display: "block", left: `${left}px`, top: `${top}px`, width: `${box.width}px`, height: `${box.height}px` });
      const first = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
      label.textContent = `${tag(el)}${el.id ? `#${el.id}` : first ? `.${first}` : ""}  ${Math.round(box.width)} × ${Math.round(box.height)}`;
      label.style.display = "block";
      label.style.left = `${Math.max(4, Math.min(left, innerWidth - label.offsetWidth - 4))}px`;
      label.style.top = `${top > 28 ? top - 26 : Math.min(top + box.height + 5, innerHeight - 26)}px`;
    });
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "contextmenu"]) host.addEventListener(type, stop);
    host.addEventListener("click", (event) => {
      stop(event);
      const el = under(event);
      stopPointing();
      post("Overlay.inspectNodeRequested", { backendNodeId: idOf(el) });
    });
    const cancel = (event) => {
      if (event.key !== "Escape") return;
      stop(event);
      stopPointing();
      post("Overlay.inspectModeCanceled");
    };
    addEventListener("keydown", cancel, true);
    // Outside of an open dialog nothing gets any events
    (openModal() ?? document.documentElement).append(host);
    if (host.showPopover) {
      host.popover = "manual";
      host.showPopover();
    }
    pointing = {
      remove: () => {
        host.remove();
        removeEventListener("keydown", cancel, true);
      },
    };
  }

  // ---- What the app asks -----------------------------------------------------------------

  /** Lets the page draw what was changed. One that is out of sight does not draw. */
  const drawn = () => Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), wait(200)]);

  const METHODS = {
    "Accessibility.getFullAXTree": ({ frameId }) => {
      if (!frameId) return { nodes: accessibilityTree(document) };
      const inside = documentIn(nodeOf(String(frameId).slice(6)));
      if (!inside) throw new Error("Frame with the given frameId is not found.");
      return { nodes: accessibilityTree(inside) };
    },
    "DOM.describeNode": ({ backendNodeId }) => {
      const el = nodeOf(backendNodeId);
      const node = { backendNodeId, nodeName: el.nodeName };
      if (el.nodeType !== 1 || !isFrame(el)) return { node };
      if (!documentIn(el)) throw new Error("This frame belongs to another site.");
      return { node: { ...node, frameId: `frame-${backendNodeId}` } };
    },
    "DOM.resolveNode": ({ backendNodeId }) => {
      nodeOf(backendNodeId);
      return { object: { objectId: String(backendNodeId) } };
    },
    "DOM.scrollIntoViewIfNeeded": ({ backendNodeId }) => reveal(nodeOf(backendNodeId)),
    "DOM.getContentQuads": ({ backendNodeId }) => {
      const found = quads(nodeOf(backendNodeId));
      if (found.length === 0) throw new Error("Could not compute content quads.");
      return { quads: found };
    },
    "DOM.getBoxModel": ({ backendNodeId }) => {
      const node = nodeOf(backendNodeId);
      const found = quads(node);
      if (found.length === 0) throw new Error("Could not compute box model.");
      const xs = found.flatMap((q) => [q[0], q[2]]);
      const ys = found.flatMap((q) => [q[1], q[5]]);
      const [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      return { model: { border: [l, t, r, t, r, b, l, b], width: r - l, height: b - t } };
    },
    "DOM.focus": ({ backendNodeId }) => {
      if (!focus(elementOf(nodeOf(backendNodeId)))) throw new Error("Element is not focusable");
    },
    "Page.getLayoutMetrics": metrics,
    "Input.dispatchMouseEvent": mouseEvent,
    "Input.dispatchKeyEvent": keyEvent,
    "Input.insertText": ({ text }) => insert(text),
    "Overlay.setInspectMode": ({ mode, highlightConfig }) => (mode === "none" ? stopPointing() : startPointing(highlightConfig ?? {})),
    "Overlay.hideHighlight": stopPointing,
    "Overlay.disable": stopPointing,
    "Sangi.drawn": drawn,
    "Sangi.ratio": () => ({ ratio: devicePixelRatio }),
  };

  const api = {
    async call(method, params) {
      const run = METHODS[method];
      if (!run) throw new Error(`'${method}' wasn't found`);
      return (await run(params ?? {})) ?? {};
    },
    /** Runs a function on a node, as Runtime.callFunctionOn does. */
    async on(objectId, values, run) {
      try {
        return { result: { value: await run.apply(nodeOf(objectId), values) } };
      } catch (err) {
        return { exceptionDetails: { text: String(err) } };
      }
    },
    /** Marks a node for the page's own world, which cannot be handed one. */
    mark(objectId, attribute, on) {
      const el = elementOf(nodeOf(objectId));
      if (on) el.setAttribute(attribute, "");
      else el.removeAttribute(attribute);
    },
  };
  Object.defineProperty(globalThis, "__sangi", { value: Object.freeze(api) });

  // ---- What the app is told --------------------------------------------------------------

  let icon = null;
  function tellIcon() {
    const links = Array.from(document.querySelectorAll('link[rel~="icon" i], link[rel="shortcut icon" i]'));
    const best = links.find((l) => /32x32|any/.test(l.getAttribute("sizes") ?? "")) ?? links[0];
    const url = best?.href || (/^https?:$/.test(location.protocol) ? `${location.origin}/favicon.ico` : "");
    if (url === icon) return;
    icon = url;
    post("Sangi.icon", { url });
  }
  function ready() {
    post("Page.domContentEventFired");
    tellIcon();
    if (document.head) new MutationObserver(tellIcon).observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "rel"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else ready();
  // Back in a page that WebKit had kept, which the app knows nothing of any more
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    icon = null;
    tellIcon();
  });
})();
