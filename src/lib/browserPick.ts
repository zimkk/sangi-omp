import type { PickedElement } from "./browser";
import { captureClip } from "./browserTree";

type Cdp = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** How the element under the mouse is marked, in the colours of the app. */
export function highlight() {
  return {
    showInfo: true,
    contentColor: { r: 232, g: 111, b: 74, a: 0.25 },
    paddingColor: { r: 232, g: 111, b: 74, a: 0.12 },
    borderColor: { r: 232, g: 111, b: 74, a: 0.9 },
    marginColor: { r: 122, g: 184, b: 255, a: 0.18 },
  };
}

/** Runs in the page: describes the element in words that help to find it in the source. */
export const PICK = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement;
  const squeeze = (s, n) => { s = (s || "").replace(/\\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
  const role = el.getAttribute("role") || { A: "link", BUTTON: "button", IMG: "image", INPUT: "field", TEXTAREA: "field", SELECT: "dropdown", H1: "heading", H2: "heading", H3: "heading", H4: "heading", P: "paragraph", NAV: "navigation", FORM: "form", UL: "list", LI: "list item", SVG: "icon" }[el.tagName.toUpperCase()] || el.tagName.toLowerCase();
  const name = squeeze(el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || el.innerText || "", 40);
  const steps = [];
  for (let at = el; at && at.nodeType === 1 && steps.length < 6; at = at.parentElement) {
    if (at.id && at.getRootNode().querySelectorAll("#" + CSS.escape(at.id)).length === 1) { steps.unshift("#" + CSS.escape(at.id)); break; }
    const test = at.getAttribute("data-testid");
    if (test) { steps.unshift("[data-testid=" + JSON.stringify(test) + "]"); break; }
    let step = at.tagName.toLowerCase();
    const classes = Array.from(at.classList).filter((c) => !/[:\\[\\]\\/]/.test(c)).slice(0, 3);
    if (classes.length) step += "." + classes.map((c) => CSS.escape(c)).join(".");
    const alike = at.parentElement ? Array.from(at.parentElement.children).filter((s) => s.tagName === at.tagName) : [];
    if (alike.length > 1) step += ":nth-of-type(" + (alike.indexOf(at) + 1) + ")";
    steps.unshift(step);
  }
  const components = [];
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  for (let f = key && el[key]; f && components.length < 6; f = f.return) {
    const type = f.type && (f.type.render || f.type.type || f.type);
    const label = typeof type === "function" ? type.displayName || type.name : "";
    if (label && label.length > 2 && components[components.length - 1] !== label) components.push(label);
  }
  const secret = el.cloneNode(true);
  for (const f of [secret, ...secret.querySelectorAll("input")]) if (f.getAttribute && f.getAttribute("type") === "password") f.removeAttribute("value");
  const css = getComputedStyle(el), styles = {};
  for (const k of ["display", "position", "color", "background-color", "font-size", "font-weight", "font-family", "padding", "margin", "border", "border-radius", "gap"]) {
    const v = css.getPropertyValue(k);
    if (v && !/^(none|normal|static|0px|0px none .*|rgba\\(0, 0, 0, 0\\))$/.test(v)) styles[k] = v;
  }
  const box = el.getBoundingClientRect();
  return { label: name ? role + " “" + name + "”" : role, url: location.href, selector: steps.join(" > "), components, html: squeeze(secret.outerHTML, 1500), styles, width: box.width, height: box.height };
}`;

const MARGIN = 12;

/** What the user pointed at, and a picture of it with a little around it. */
export async function picked(
  cdp: Cdp,
  backendNodeId: number,
  describe: string
): Promise<{ element: PickedElement; image: string | null }> {
  const { object } = await cdp<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId });
  const { result } = await cdp<{ result: { value?: PickedElement } }>("Runtime.callFunctionOn", {
    objectId: object.objectId,
    functionDeclaration: describe,
    returnByValue: true,
  });
  if (!result.value) throw new Error("This element cannot be read.");
  await cdp("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }).catch(() => {});
  await cdp("Overlay.hideHighlight").catch(() => {});
  const image = await (async () => {
    const { model } = await cdp<{ model: { border: number[] } }>("DOM.getBoxModel", { backendNodeId });
    const { cssVisualViewport: v } = await cdp<{
      cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number; zoom?: number };
    }>("Page.getLayoutMetrics");
    const xs = model.border.filter((_, i) => i % 2 === 0);
    const ys = model.border.filter((_, i) => i % 2 === 1);
    const left = Math.max(0, Math.min(...xs) - MARGIN);
    const top = Math.max(0, Math.min(...ys) - MARGIN);
    const width = Math.min(v.clientWidth, Math.max(...xs) + MARGIN) - left;
    const height = Math.min(v.clientHeight, Math.max(...ys) + MARGIN) - top;
    if (width < 1 || height < 1) return null;
    const { data } = await cdp<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      clip: { ...captureClip({ x: v.pageX + left, y: v.pageY + top, width, height }, v), scale: 1 },
    });
    return data;
  })().catch(() => null);
  return { element: result.value, image };
}
