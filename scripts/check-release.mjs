import { readFileSync, existsSync } from "node:fs";

import { dirname, resolve } from "node:path";

const read = path => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const pkg = JSON.parse(read("package.json"));
const version = pkg.version;
const manifest = read("src-tauri/Cargo.toml");
const lock = read("src-tauri/Cargo.lock");
const versions = {
  Tauri: JSON.parse(read("src-tauri/tauri.conf.json")).version,
  Cargo: manifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1],
  lockfile: lock.match(/^name = "sangi-omp"\nversion = "([^"]+)"/m)?.[1],
};
for (const [name, value] of Object.entries(versions)) {
  if (value !== version) throw new Error(name + " version differs from package.json");
}
const tag = process.argv[2];
if (tag && tag !== "v" + version) throw new Error("Expected tag v" + version);
const changes = read("CHANGELOG.md").split(/^## /m);
const section = changes.find(part => part.startsWith("[" + version + "]"));
if (!section?.includes("\n- ")) throw new Error("Missing changelog entry for " + version);
if (tag && !version.includes("-") && !/^\[[^\]]+\] - \d{4}-\d{2}-\d{2}/.test(section))
  throw new Error("Date the stable changelog entry before tagging");
const docs = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "docs/architecture.md",
  "docs/guide.md", "docs/mcp.md", "docs/codex.md", "docs/releasing.md", "docs/release-notes.md"];
for (const file of docs) {
  for (const [, href] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?:|mailto:|#)/.test(href)) continue;
    const target = resolve(dirname(file), href.split("#")[0]);
    if (!existsSync(target)) throw new Error(file + " has a broken link to " + href);
  }
}
console.log("Release metadata and documentation links passed for " + version);
