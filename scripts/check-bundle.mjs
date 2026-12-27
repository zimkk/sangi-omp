import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Run after Vite and before Tauri packages the frontend on every release platform.
const blocked = /poseidon[-_ ]recorder|recorder[-_]trace\.ts|recorder[-_]nosubagents|recorder_wire|companions[\\/]omp-trace/i;
function check(path) {
  const info = lstatSync(path);
  if (info.isSymbolicLink() || blocked.test(path) || /(^|[\\/])\.omp([\\/]|$)/i.test(path))
    throw new Error("Unexpected bundle input: " + path);
  if (info.isDirectory()) {
    for (const entry of readdirSync(path)) check(join(path, entry));
  } else if (blocked.test(readFileSync(path, "latin1"))) {
    throw new Error("Recorder content in bundle input: " + path);
  }
}

for (const name of readdirSync("src-tauri").filter(name => /^tauri.*\.conf\.json$/.test(name))) {
  const file = join("src-tauri", name);
  check(file);
  const { bundle, build } = JSON.parse(readFileSync(file, "utf8"));
  if (bundle?.resources || bundle?.externalBin || (build?.frontendDist && build.frontendDist !== "../dist"))
    throw new Error("Unreviewed Tauri bundle sources in " + file);
}
for (const path of ["src-tauri/src", "src-tauri/build.rs", "src-tauri/windows", process.argv[2] ?? "dist"])
  check(path);
console.log("Bundle input checks passed");
