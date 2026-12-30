import { describe, expect, it } from "bun:test";
import { linkMarkup } from "../lib/codeLinks";

describe("links in code", () => {
  it("links addresses, also those that highlighting cuts", () => {
    expect(linkMarkup("Local: http://localhost:5173/ ok", "Local: http://localhost:5173/ ok")).toBe(
      'Local: <a href="http://localhost:5173/">http://localhost:5173/</a> ok'
    );
    expect(linkMarkup('<span class="k">x</span> https:<span class="c">//a.com/?b=1&amp;c</span>', "x https://a.com/?b=1&c")).toBe(
      '<span class="k">x</span> <a href="https://a.com/?b=1&amp;c">https:</a><span class="c"><a href="https://a.com/?b=1&amp;c">//a.com/?b=1</a><a href="https://a.com/?b=1&amp;c">&amp;</a><a href="https://a.com/?b=1&amp;c">c</a></span>'
    );
  });
  it("leaves the rest alone", () => {
    expect(linkMarkup("a &lt; <b>c</b>", "a < c")).toBe("a &lt; <b>c</b>");
    const two = linkMarkup("&quot;http://a.com&quot; http://b.com", '"http://a.com" http://b.com');
    expect(two).toBe('&quot;<a href="http://a.com">http://a.com</a>&quot; <a href="http://b.com">http://b.com</a>');
  });
});
