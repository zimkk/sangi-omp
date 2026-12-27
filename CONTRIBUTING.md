# Contributing to Sangi

Start with the [repository map](docs/architecture.md). For a behavior change, describe the workflow, what happened and what you expected. Report sensitive issues through the [security policy](SECURITY.md).

## Set up a checkout

Use the Bun version specified in [package.json](package.json), stable Rust and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Keep the Bun and Cargo lockfiles in sync with dependency changes.

~~~sh
git clone https://github.com/zimkk/sangi-omp.git
cd sangi-omp
bun install --frozen-lockfile
bun run tauri:dev
~~~

A development window can share OMP history and project files with a regular installation. Use a disposable project and avoid opening the same session in two clients. Starting the desktop app can trigger OMP setup if the engine is missing.

## Verify a change

~~~sh
bun test
bun run build
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --lib --manifest-path src-tauri/Cargo.toml
~~~

The production build checks TypeScript, bundles the frontend and inspects packaging inputs. The Rust suite includes an OMP round trip when the engine is installed. To run without that live test, append `-- --skip live_omp_rpc_ui_end_to_end_roundtrip` to the last command. Identify skipped checks in your pull request.

## Before review

- Add a regression test for changed behavior. Keep OMP as the session and delegation engine.
- For UI changes, check keyboard focus, both themes and a 960 × 640 window. Use sample data in screenshots.
- For native changes, describe which operating systems you tested and how resources are cleaned up on cancellation or exit.
- Keep local configuration, recordings, credentials, installers and build output outside the patch.
- Follow the [code of conduct](CODE_OF_CONDUCT.md). See the [release checklist](docs/releasing.md) for packaging changes.
