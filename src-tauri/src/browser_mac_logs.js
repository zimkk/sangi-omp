// Runs in the pages of the browser on a Mac before anything of theirs, and passes on what they
// write to the console and which requests they make, in the words of the DevTools protocol.
(() => {
  const port = window.webkit?.messageHandlers?.sangiLogs;
  if (!port) return;
  const send = port.postMessage.bind(port);
  const toText = JSON.stringify;
  const tell = (method, params) => {
    try {
      send(toText({ method, params }));
    } catch {
      // The page is going away
    }
  };
  const short = (text, most = 2000) => (text.length > most ? `${text.slice(0, most)}…` : text);

  // An agent's mouse is not one that WebKit lets pages capture, see browser_mac_page.js
  for (const [method, type] of [["setPointerCapture", "sangi:capture"], ["releasePointerCapture", "sangi:release"]]) {
    Element.prototype[method] = new Proxy(Element.prototype[method], {
      apply(target, self, args) {
        const answer = Reflect.apply(target, self, args);
        self.dispatchEvent(new Event(type, { composed: true }));
        return answer;
      },
    });
  }

  // ---- Console ---------------------------------------------------------------------------

  const brief = (value) => {
    if (typeof value === "string") return short(value, 100);
    if (typeof value === "function") return "ƒ";
    if (value === null || typeof value !== "object") return String(value);
    return Array.isArray(value) ? `Array(${value.length})` : (value.constructor?.name ?? "Object");
  };
  const described = (value) => {
    const type = typeof value;
    try {
      if (value === null || type === "string" || type === "boolean" || (type === "number" && Number.isFinite(value))) {
        return { type, value: type === "string" ? short(value) : value };
      }
      if (type === "undefined") return { type };
      if (type !== "object") return { type, description: short(String(value)) };
      if (value instanceof Error) {
        return { type, description: short(`${value.name}: ${value.message}${value.stack ? `\n${value.stack}` : ""}`) };
      }
      if (value instanceof Element) return { type, description: short(value.outerHTML, 300) };
      const properties = Object.entries(value).slice(0, 8).map(([name, v]) => ({ name, value: brief(v) }));
      return { type, description: brief(value), preview: { properties } };
    } catch {
      return { type, description: "Object" };
    }
  };
  /** Where in the page's own code this was called. */
  const caller = () => {
    const lines = (new Error().stack ?? "").split("\n").slice(2);
    for (const line of lines) {
      const found = /(?:@|^)((?:https?|file):.*?):(\d+)(?::\d+)?$/.exec(line);
      if (found) return { callFrames: [{ url: found[1], lineNumber: Number(found[2]) - 1 }] };
    }
    return undefined;
  };
  const LEVELS = { log: "log", info: "info", warn: "warning", error: "error", debug: "debug", dir: "dir", table: "table", trace: "trace" };
  for (const [name, type] of Object.entries(LEVELS)) {
    const own = console[name];
    if (typeof own !== "function") continue;
    console[name] = new Proxy(own, {
      apply(target, self, args) {
        tell("Runtime.consoleAPICalled", { type, args: args.slice(0, 20).map(described), stackTrace: caller() });
        return Reflect.apply(target, self, args);
      },
    });
  }
  const assert = console.assert;
  console.assert = new Proxy(assert, {
    apply(target, self, args) {
      if (!args[0]) {
        const rest = args.length > 1 ? args.slice(1) : ["Assertion failed"];
        tell("Runtime.consoleAPICalled", { type: "assert", args: rest.map(described), stackTrace: caller() });
      }
      return Reflect.apply(target, self, args);
    },
  });

  const thrown = (reason, url) =>
    tell("Runtime.exceptionThrown", {
      exceptionDetails: { text: "Uncaught", url, exception: { description: `Uncaught ${described(reason).description ?? String(reason)}` } },
    });

  // ---- Requests --------------------------------------------------------------------------

  let last = 0;
  const absolute = (url) => {
    try {
      return new URL(url, document.baseURI).href;
    } catch {
      return String(url);
    }
  };
  const begin = (type, method, url) => {
    const requestId = `${Date.now().toString(36)}.${++last}`;
    tell("Network.requestWillBeSent", { requestId, type, request: { method, url: short(absolute(url)) } });
    return requestId;
  };
  const LONGEST_BODY = 200_000;
  const isText = (type) => /json|text|javascript|xml|x-www-form/i.test(type ?? "");

  if (typeof window.fetch === "function") {
    window.fetch = new Proxy(window.fetch, {
      apply(target, self, args) {
        const [what, options] = args;
        const asked = what instanceof Request ? what : null;
        const method = String(options?.method ?? asked?.method ?? "GET").toUpperCase();
        const requestId = begin("Fetch", method, asked?.url ?? what);
        const answer = Reflect.apply(target, self, args);
        answer.then(
          (response) => {
            tell("Network.responseReceived", { requestId, response: { status: response.status } });
            const size = Number(response.headers.get("content-length") ?? 0);
            const type = response.headers.get("content-type");
            // One that never ends is read by the page alone
            if (response.bodyUsed || size > LONGEST_BODY || !isText(type) || /event-stream/.test(type)) return;
            response.clone().text().then((body) => {
              if (body.length <= LONGEST_BODY) tell("Sangi.body", { requestId, body });
            }, () => {});
          },
          (err) => tell("Network.loadingFailed", { requestId, errorText: String(err?.message ?? err) })
        );
        return answer;
      },
    });
  }

  const asked = new WeakMap();
  const { open, send: sendRequest } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = new Proxy(open, {
    apply(target, self, args) {
      asked.set(self, { method: String(args[0]).toUpperCase(), url: args[1] });
      return Reflect.apply(target, self, args);
    },
  });
  XMLHttpRequest.prototype.send = new Proxy(sendRequest, {
    apply(target, self, args) {
      const about = asked.get(self);
      if (about) {
        const requestId = begin("XHR", about.method, about.url);
        self.addEventListener("loadend", () => {
          if (!self.status) return tell("Network.loadingFailed", { requestId, errorText: "failed" });
          tell("Network.responseReceived", { requestId, response: { status: self.status } });
          if (self.responseType !== "" && self.responseType !== "text" && self.responseType !== "json") return;
          const body = self.responseType === "json" ? toText(self.response) : self.responseText;
          if (body && body.length <= LONGEST_BODY) tell("Sangi.body", { requestId, body });
        }, { once: true });
      }
      return Reflect.apply(target, self, args);
    },
  });

  const KINDS = { script: "Script", link: "Stylesheet", css: "Stylesheet", img: "Image", image: "Image", video: "Media", audio: "Media", iframe: "Document" };
  addEventListener("error", (event) => {
    const el = event.target;
    if (el instanceof Element) {
      const url = el.currentSrc || el.src || el.href;
      if (!url) return;
      const requestId = begin(KINDS[el.localName] ?? "Other", "GET", url);
      tell("Network.loadingFailed", { requestId, errorText: "failed to load" });
    } else thrown(event.error ?? event.message, event.filename);
  }, true);
  addEventListener("unhandledrejection", (event) => thrown(event.reason, location.href));

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.initiatorType === "fetch" || entry.initiatorType === "xmlhttprequest") continue;
        const requestId = begin(KINDS[entry.initiatorType] ?? "Other", "GET", entry.name);
        tell("Network.responseReceived", { requestId, response: { status: entry.responseStatus || 200 } });
      }
    }).observe({ type: "resource", buffered: true });
  } catch {
    // Older engines only tell about fetch
  }
})();
