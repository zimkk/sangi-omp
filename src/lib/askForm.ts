/**
 * omp's `ask` tool sends its questions as HTML written by the model. This turns that HTML
 * into something safe to show, and the filled-in form into the answer omp accepts.
 */

const DROPPED_TAGS = new Set([
  "script", "style", "template", "iframe", "frame", "object", "embed", "link", "meta", "base",
  "svg", "math", "img", "video", "audio", "canvas", "button", "noscript",
]);

const ALLOWED_TAGS = new Set([
  "div", "span", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i",
  "u", "s", "small", "code", "pre", "kbd", "blockquote", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "fieldset", "legend", "label", "input",
  "select", "optgroup", "option", "textarea",
]);

const ALLOWED_ATTRS = new Set([
  "type", "name", "value", "checked", "disabled", "required", "placeholder", "min", "max", "step",
  "minlength", "maxlength", "pattern", "rows", "multiple", "selected", "label", "title",
  "aria-label", "colspan", "rowspan",
]);

const INPUT_TYPES = new Set([
  "text", "radio", "checkbox", "hidden", "number", "range", "email", "url", "tel", "search",
  "date", "time", "datetime-local", "month", "week", "color",
]);

/** Marks the "Other…" text box added to a group of choices, and a yes/no card's radios. */
const OTHER_ATTR = "data-ask-other";
const YES_NO_ATTR = "data-ask-yes-no";

function cleanNode(node: Node, out: Node, doc: Document): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out.appendChild(doc.createTextNode(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.localName;
    if (DROPPED_TAGS.has(tag)) continue;

    if (tag === "card") {
      out.appendChild(yesNoCard(el, doc));
      continue;
    }
    const href = tag === "a" ? (el.getAttribute("href") ?? "") : "";
    if (/^https?:\/\//i.test(href)) {
      const link = doc.createElement("a");
      link.setAttribute("href", href);
      link.setAttribute("title", href);
      cleanNode(el, link, doc);
      out.appendChild(link);
      continue;
    }
    // Unknown wrappers, `<form>` and other links among them, go; what they hold stays
    if (!ALLOWED_TAGS.has(tag)) {
      cleanNode(el, out, doc);
      continue;
    }
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (tag === "input" && ["submit", "button", "reset", "image", "file"].includes(type)) continue;

    const copy = doc.createElement(tag);
    for (const attr of Array.from(el.attributes)) {
      if (ALLOWED_ATTRS.has(attr.name)) copy.setAttribute(attr.name, attr.value);
      // Prefixed, so a form cannot take over an ID the app uses
      else if (attr.name === "id" || attr.name === "for") {
        copy.setAttribute(attr.name, `ask-${attr.value}`);
      }
    }
    if (tag === "input") copy.setAttribute("type", INPUT_TYPES.has(type) ? type : "text");
    cleanNode(el, copy, doc);
    out.appendChild(copy);
  }
}

/** `<card name="x">` in a `<booldeck>` is a yes/no question. */
function yesNoCard(card: Element, doc: Document): Element {
  const box = doc.createElement("fieldset");
  cleanNode(card, box, doc);
  const deck = card.closest("booldeck");
  const name = card.getAttribute("name") ?? "";
  for (const answer of ["yes", "no"]) {
    const label = doc.createElement("label");
    const input = doc.createElement("input");
    input.setAttribute("type", "radio");
    input.setAttribute("name", name);
    input.setAttribute("value", String(answer === "yes"));
    input.setAttribute(YES_NO_ATTR, "");
    const text = deck?.getAttribute(answer) || (answer === "yes" ? "Yes" : "No");
    label.append(input, doc.createTextNode(` ${text}`));
    box.appendChild(label);
  }
  return box;
}

/** Like omp's own form, offers a free-text answer next to two or more choices. */
function addOtherFields(root: Element, doc: Document): void {
  const groups = new Map<string, Element[]>();
  for (const el of Array.from(root.querySelectorAll("input[type=radio],input[type=checkbox]"))) {
    const name = el.getAttribute("name");
    if (!name || el.hasAttribute(YES_NO_ATTR)) continue;
    groups.set(name, [...(groups.get(name) ?? []), el]);
  }
  for (const [name, options] of groups) {
    const labels = options.map((o) => o.closest("label"));
    if (options.length < 2 || labels.some((l) => /^\s*other\b/i.test(l?.textContent ?? ""))) continue;
    const input = doc.createElement("input");
    input.setAttribute("type", "text");
    input.setAttribute("placeholder", "Other…");
    input.setAttribute("aria-label", `Other answer for ${name}`);
    input.setAttribute(OTHER_ATTR, name);
    (labels[labels.length - 1] ?? options[options.length - 1]).after(input);
  }
}

export function prepareAskHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const root = parsed.createElement("div");
  cleanNode(parsed.body, root, parsed);
  addOtherFields(root, parsed);
  return root.innerHTML;
}

export interface FormControl {
  name: string;
  /** The input's `type`, or "select-one", "select-multiple", "textarea". */
  type: string;
  value: string;
  checked?: boolean;
  /** Values picked in a multiple select, and how many options it has. */
  selectedValues?: string[];
  optionCount?: number;
  yesNo?: boolean;
}

/**
 * The `data` omp expects: one string per field, an array only for fields that offer several
 * answers at once (a lone checkbox does not), true or false for yes/no cards. Fields left
 * unanswered are omitted.
 */
export function buildAskAnswer(
  controls: FormControl[],
  other: Record<string, string> = {}
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  const byName = new Map<string, FormControl[]>();
  for (const c of controls) {
    if (c.name) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
  }
  for (const [name, group] of byName) {
    const [first] = group;
    const extra = other[name]?.trim();
    if (first.type === "checkbox") {
      const picked = group.filter((c) => c.checked).map((c) => c.value);
      if (group.length > 1) data[name] = extra ? [...picked, extra] : picked;
      else if (picked.length > 0) data[name] = picked[0];
    } else if (first.type === "radio") {
      const picked = group.find((c) => c.checked);
      if (extra) data[name] = extra;
      else if (picked) data[name] = first.yesNo ? picked.value === "true" : picked.value;
    } else if (first.type === "select-multiple") {
      const picked = first.selectedValues ?? [];
      if ((first.optionCount ?? 0) > 1) data[name] = picked;
      else if (picked.length > 0) data[name] = picked[0];
    } else {
      data[name] = first.value;
    }
  }
  return data;
}

export function readAskForm(form: HTMLFormElement): Record<string, unknown> {
  const controls: FormControl[] = [];
  const other: Record<string, string> = {};
  for (const el of Array.from(form.elements)) {
    const forName = el.getAttribute(OTHER_ATTR);
    if (forName !== null) {
      other[forName] = (el as HTMLInputElement).value;
      continue;
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
      continue;
    }
    controls.push({
      name: el.name,
      type: el.type,
      value: el.value,
      checked: el instanceof HTMLInputElement ? el.checked && !el.disabled : undefined,
      selectedValues:
        el instanceof HTMLSelectElement
          ? Array.from(el.selectedOptions).map((o) => o.value)
          : undefined,
      optionCount: el instanceof HTMLSelectElement ? el.options.length : undefined,
      yesNo: el.hasAttribute(YES_NO_ATTR),
    });
  }
  return buildAskAnswer(controls, other);
}
