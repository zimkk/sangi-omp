import { describe, expect, test } from "bun:test";
import {
  keyProblem,
  matchesProvider,
  PROVIDERS,
  providerName,
  providerRows,
} from "../lib/providers";
import type { ProviderScan } from "../types/omp";

const scan = (found: Partial<ProviderScan> = {}): ProviderScan => ({
  engineFound: true,
  error: null,
  offered: PROVIDERS.flatMap((p) => p.methods.map((m) => ({ id: m.id, name: p.name }))),
  models: [],
  variables: [],
  programs: [],
  signedIn: [],
  openCode: [],
  servers: [],
  added: [],
  switchedOff: [],
  ...found,
});
const row = (found: Partial<ProviderScan>, id: string, signIns = [] as Array<{ id: string; authenticated: boolean }>) =>
  providerRows(scan(found), signIns).find((p) => p.id === id);

describe("the list of providers", () => {
  test("has every provider once, with a name and a way to connect it", () => {
    expect(PROVIDERS.length).toBeGreaterThan(100);
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    expect(new Set(PROVIDERS.map((p) => p.name)).size).toBe(PROVIDERS.length);
    for (const provider of PROVIDERS) {
      expect(provider.methods.length).toBeGreaterThan(0);
      for (const method of provider.methods) {
        if (method.url) expect(method.url).toStartWith("https://");
        if (method.kind === "cloud") expect(method.help).toBeTruthy();
        expect(/oauth|omp/i.test(method.label)).toBe(false);
      }
    }
  });

  test("never offers the sign-in that Google allows only in its own program", () => {
    expect(PROVIDERS.some((p) => p.id === "antigravity-cli")).toBe(false);
    const offered = [{ id: "antigravity-cli", name: "Antigravity" }];
    expect(row({ offered }, "antigravity-cli")).toBeUndefined();
  });

  test("names providers, and leaves names it does not know", () => {
    expect(providerName("zai")).toBe("Z.AI (GLM)");
    expect(providerName("opencode-go")).toBe("OpenCode Go");
    expect(providerName("my-server")).toBe("my-server");
  });
});

describe("what a scan says about a provider", () => {
  test("it is connected once the engine has models of it", () => {
    const zai = row({ models: [{ provider: "zai", count: 2, selector: "zai/glm-5" }] }, "zai");
    expect(zai).toMatchObject({ state: "connected", models: 2, selector: "zai/glm-5", note: "2 models" });
    expect(row({ models: [{ provider: "groq", count: 1, selector: "groq/a" }], variables: ["GROQ_API_KEY"] }, "groq")?.note).toBe(
      "1 model · Uses GROQ_API_KEY from this computer"
    );
  });

  test("OpenCode's own names are understood", () => {
    const found = { openCode: ["zai-coding-plan", "opencode", "togetherai", "groq"] };
    for (const id of ["zai", "opencode-zen", "together", "groq"]) {
      expect(row(found, id)?.state).toBe("found");
    }
    expect(row(found, "opencode-go")?.state).toBe("available");
    for (const id of ["opencode-zen", "opencode-go"]) {
      expect(row({ programs: ["opencode"] }, id)?.note).toBe("OpenCode is installed on this computer");
    }
  });

  test("programs, sign-ins and local servers are found", () => {
    expect(row({ signedIn: ["openai-codex"] }, "openai-codex")?.note).toBe("Codex on this computer is signed in to it");
    expect(row({ signedIn: ["openai-codex"] }, "openai")?.state).toBe("available");
    expect(row({ programs: ["ollama"] }, "ollama")?.note).toContain("its server is not running");
    const servers = [{ id: "vllm", address: "127.0.0.1:8000", models: 1 }, { id: "ollama", address: "127.0.0.1:11434", models: 0 }];
    expect(row({ servers }, "vllm")).toMatchObject({ state: "found", note: "Running at 127.0.0.1:8000" });
    expect(row({ servers }, "ollama")?.note).toContain("without models yet");
  });

  test("those that only search the web count as connected without models", () => {
    expect(row({}, "tavily")).toMatchObject({ state: "available", note: "For searching the web" });
    expect(row({ variables: ["TAVILY_API_KEY"] }, "tavily")?.state).toBe("connected");
    expect(row({}, "kagi", [{ id: "kagi", authenticated: true }])?.state).toBe("connected");
    expect(row({}, "exa", [{ id: "exa", authenticated: false }])?.state).toBe("available");
  });

  test("a sign-in without models is not taken for a missing one", () => {
    const signedIn = [{ id: "anthropic", authenticated: true }];
    expect(row({}, "anthropic", signedIn)).toMatchObject({ state: "connected", models: 0 });
    expect(row({}, "anthropic", signedIn)?.note).toContain("without models");
    expect(row({ switchedOff: ["anthropic"] }, "anthropic", signedIn)).toMatchObject({ state: "found", off: true });
  });

  test("connected ones come first, then those found here", () => {
    const states = providerRows(
      scan({ models: [{ provider: "verda", count: 1, selector: "verda/x" }], variables: ["GROQ_API_KEY"] })
    ).map((p) => p.state);
    expect(states.slice(0, 3)).toEqual(["connected", "found", "available"]);
  });

  test("an engine of another version adds what it knows and drops what it does not", () => {
    const offered = [{ id: "brand-new", name: "Brand New" }, { id: "zai", name: "Z.AI" }];
    const rows = providerRows(scan({ offered, models: [{ provider: "mine", count: 1, selector: "mine/a" }], added: ["mine"] }));
    expect(rows.find((p) => p.id === "brand-new")?.methods[0]).toMatchObject({ id: "brand-new", kind: "signin" });
    expect(rows.find((p) => p.id === "zai")?.methods.map((m) => m.id)).toEqual(["zai"]);
    expect(rows.some((p) => p.id === "deepseek")).toBe(false);
    expect(rows.some((p) => p.id === "groq")).toBe(true);
    expect(rows.find((p) => p.id === "mine")).toMatchObject({ state: "connected", added: true, note: "1 model · A server you added" });
  });

  test("all are listed before the first scan and without an engine", () => {
    expect(providerRows(null)).toHaveLength(PROVIDERS.length);
    expect(providerRows(scan({ offered: [], engineFound: false }))).toHaveLength(PROVIDERS.length);
  });
});

describe("searching and connecting", () => {
  const search = (query: string) => PROVIDERS.filter((p) => matchesProvider(p, query)).map((p) => p.id);

  test("finds a provider by its name, its models, or its variable", () => {
    expect(search("opencode")).toEqual(["opencode-zen", "opencode-go"]);
    expect(search("z.ai")).toContain("zai");
    expect(search("glm")).toContain("zai");
    expect(search("chatgpt")).toEqual(["openai-codex"]);
    expect(search("groq_api")).toEqual(["groq"]);
    expect(search("plan zhipu")).toEqual(["zhipu-coding-plan"]);
    expect(search(" ")).toHaveLength(PROVIDERS.length);
  });

  test("refuses what the engine would run or cut", () => {
    for (const bad of ["!whoami", "sk one", "sk\none"]) expect(keyProblem(bad)).toBeTruthy();
    expect(keyProblem("  sk-one ")).toBeNull();
  });
});
