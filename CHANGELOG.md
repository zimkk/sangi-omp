# Changelog

All notable changes to **Sangi** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.1] - 2027-01-02

### Fixed

- Long chats with screenshots now reopen in pages. Sangi shares duplicate history requests and only reloads affected chats after an interruption. This prevents repeated full-history transfers from overflowing the OMP output queue.
- Reconnecting a workspace restores large saved tool screenshots from OMP while keeping live output, drafts and pending requests in the workspace.

## [1.3.0] - 2026-12-30

### Added

- **One clear way to start an orchestration.** **New orchestration** asks what should get done and how you want to set it up: plan it in a chat with Sangi, build the steps yourself, or let Sangi start right away.
- **Plan in chat.** Talk to Sangi beside the picture of your plan. It draws the steps, you change them by hand or by asking, and nothing runs before you press **Run**.
- **Back and Forward** take you through the chats, reviews, flows and the board you have been to. Use the buttons at the top, `Alt`+`←` and `Alt`+`→` (`⌘[` and `⌘]` on a Mac), or the side buttons of your mouse.
- **Sessions open up to show their agents.** A small arrow in the sidebar lists the agents of a session, and a click opens the chat of one.
- **Undo and redo in the flow designer**, for every change to a plan. Connections have a direction and can be removed with a click, and **Tidy up** puts the steps back in order.
- **More to do from a flow**: see how many steps are done, answer questions, stop the work, try a failed step again, or edit the plan and run it again.
- **More to do from the board**: stop or reconnect a session, open its flow, and close it once its work is merged. When one of several attempts is merged, you can discard the others together.
- **111 providers in Accounts & Models**, such as OpenCode Zen and Go, Z.AI, Groq, DeepSeek, OpenRouter, Amazon Bedrock and local servers. Search the list, then paste a key, sign in in the browser, or enter the address of a server. Sangi checks the key where the provider allows it before it is saved.
- **Choose where you sign in.** When a provider needs a browser, Sangi asks which one: a browser on your computer, Sangi's own, or a link to copy. It remembers your choice, and you can change it under **Settings → Accounts & Models → Sign in with**. The terminal that used to open for this is gone. Sangi shows each step, asks its questions in proper fields, and lets you open the page again or go on in another browser.
- **Every link lets you choose where it opens.** Click a web address in a chat, in the output of a tool or in the terminal, and pick Sangi's browser, one on your computer, or copy it. Tick **Always open links there** to skip the question, and change it under **Settings → General → Open links with**. `Ctrl`+click (`⌘` on a Mac) still opens a link right away. Addresses in code and tool output, which were plain text before, are links too.
- **An About page** in Settings, with what Sangi is, who makes it, and answers to common questions.
- **Scan again** finds what you can already use: accounts of the engine, keys in your environment, OpenCode, Codex and Claude on this computer, and model servers that are running. Providers that are switched off in the engine's settings can be turned on again.
- **The built-in browser on macOS**: open sites and local servers beside the conversation, and let agents use them, as on Windows. `⇧⌘B` shows and hides it.
- **A menu bar for Sangi on macOS**, with Settings, New Session, Open Project, Close Tab, Command Palette and a link to the guide. `⌘M` minimizes the window, as in other apps. Accounts & Models is in Settings.
- **Terminal on macOS**: `⌘K` clears it and `⌘W` closes its shell instead of the conversation. Hold Option and drag to select text in programs that use the mouse. **Settings → Terminal → Option as Meta** sends Option to the shell.
- At the first start Sangi asks for a project folder instead of starting in your home folder, where macOS asked for permission for one folder after another.
- [Steps to install on a Mac](docs/guide.md#install-on-a-mac), with what to do when macOS blocks the first launch.

### Changed

- **The Agents tab shows what you are looking at.** In a flow, a review or a chat it lists only the agents of that session, apart by what is working, up next and finished. Your team has a tab of its own.
- Status cubes move with the work: they hop while an agent works, breathe while something waits, and settle once when it is done.
- A plan runs from top to bottom where the window is narrow, so its steps stay readable beside a chat or a side panel.
- The board and the flow come back as you left them: the project you chose, how far you scrolled, the step you selected, and what you were writing. Chats return to the place where you were reading.
- Plans are saved for each project, also when you work in a separate copy of it.
- `Esc` closes one thing at a time on the board and in the flow, and `Ctrl`+`W` there no longer closes a chat that is out of sight.
- **Light mode is dimmer.** Its near-white areas are now a soft paper tone, with clearer borders and stronger text, so panels stand apart. In a light terminal, text that programs print in white or pale colours stays readable.
- Menus are drawn over the whole window, so the terminal and side panels no longer cut them off. **Open folder…** stays in view however many projects the list has.
- In a narrow or enlarged window the sidebar makes room for a side panel, and comes back when the panel closes.
- Sangi for Mac needs macOS 13.3 or newer. On older versions it opened an empty window. Now macOS says so, and so does the install script.
- The Mac app carries a complete signature, so macOS should offer **Open Anyway** instead of calling a downloaded copy damaged. It is still not signed by a registered developer: macOS can ask for permissions again after an update.
- In the flow editor, two fingers on a trackpad move the canvas and a pinch zooms. A mouse wheel zooms as before. On a Mac, hold `⌘` while turning it.
- On a Mac, a key you hold repeats instead of offering accents. Quotes, dashes and spelling stay as you type them, so that commands and configuration are not changed.

### Fixed

- Rows in the sidebar no longer touch when two of them are highlighted.
- A session that lost its connection shows as stopped, with a button to reconnect it, and its finished work can still be merged.
- Moving a step in the flow no longer opens it or makes other steps jump, and in a narrow window the picture is no longer cut off.
- **Stop** also ends an agent that was only just starting, and a stopped or failed run no longer shows as done.
- When files you have not committed keep a merge from starting, the review names them instead of showing what Git printed.
- A file without text, such as an image, no longer shows the changes of another file in a review.
- **Signing in to Claude no longer starts over again and again.** Sangi took a finished sign-in for a missing one when it could not read the engine's list of models, for example because an add-on printed something, or when the provider was switched off, and then offered the same sign-in once more. It now asks the engine which accounts it has, and says why an account has no models.
- Signing in uses the engine profile and variables from Settings, like sessions do. Before, an account could be saved where sessions did not look for it.
- A click beside Settings, or `Esc`, no longer ends a sign-in that is waiting for the browser.
- A server that was added to an empty `models.yml` no longer makes the engine ignore all servers in it.
- **What your shell sets now counts when Sangi is opened from the Dock or a menu**: API keys, proxies and the folders of nvm, volta and similar tools reach the engine, its agents, terminals and sign-ins. Agents get the versions of `node`, `python` and `ruby` that you chose. Sangi no longer installs a second engine beside one that only your shell knows about.
- Sangi follows your engine's folder settings (`XDG_*`, `PI_CONFIG_DIR`, `OMP_PROFILE`), so sessions and memory are found where the engine keeps them.
- Quitting with `⌘Q` or from the Dock keeps the workspace, as closing the window does. After a crash, work that was going on continues, and its tabs, drafts and queued prompts come back.
- Agents no longer stall on a Mac while the window is minimized or covered by others. A session in Bypass goes on when the window cannot answer.
- On macOS and Linux, stopping or restarting a session also ends what its agent started, such as development servers.
- On Windows, an agent that you stop no longer gets to start the next command of its script, and a terminal that you close right after opening it no longer leaves a hidden shell behind.
- A change of reasoning effort reaches the agents of a running session.
- The menus of the sidebar and **+N more** agents work on macOS. They closed before the click arrived.
- Enter, Tab and the arrow keys no longer send a message or pick a command while you compose Chinese, Japanese or Korean text.
- On a Mac, `Ctrl` with a letter edits text again, as in other apps, instead of closing tabs or opening panels. Only `⌘` starts Sangi's shortcuts.
- `⌘W` in the profile window closes that window, not Sangi. Escape no longer takes a Mac window out of full screen when it only closes a panel.
- A right click no longer offers to load the window again, which lost what was open in it.
- The buttons of a Mac window are in line with the tabs. Their space is used in full screen, and there is always room to drag the window.
- The terminal shows characters that arrive in two parts, such as emoji, and uses UTF-8 on macOS. Backspace removes a whole character.
- Changes handles file names with accents, spaces and symbols, such as those of Mac screenshots, and projects in a subfolder of a repository. Discarding a new folder asks first and then removes it.
- When Git is missing or fails, Changes says why. On a Mac, Sangi no longer opens Apple's dialog for the command line tools again and again.
- File search finds names with accents that were created in Finder.
- **Updates on macOS**: a failed update leaves the installed copy in place. Copies outside the shared Applications folder and accounts without administrator rights can update. An Apple Silicon Mac that had the Intel version gets the right one. An update no longer installs a second engine, and a finished one no longer reports a failure when the disk image is busy.
- When Sangi runs from the disk image or from a download, the update and the MCP setup ask you to move it to the Applications folder, instead of failing or giving clients a path that stops working.
- Commands and agents started from Sangi can ask for the microphone, the camera and control of other apps on a Mac. macOS refused them without asking.
- When the interface cannot load, the window says so instead of staying empty.

## [1.2.0] - 2026-12-28

- Add a project-level opt-in for MCP clients to change one session’s permission mode. Bypass requires a separate choice.
- Report permission changes through the event feed and expose the current mode in session status. See the [MCP guide](docs/mcp.md#change-a-sessions-permission-mode).

## [1.1.0] - 2026-12-28

- Add an opt-in [local MCP bridge](docs/mcp.md) for Codex, Claude Code, agy and generic stdio clients with project access controls, session and agent management, workflow dependencies, event subscriptions, artifacts and usage.
- Remember each saved chat's model, reasoning effort and permissions across restarts. New chats use the configured defaults.
- Keep active OMP sessions, orchestration state and project terminals in a background workspace when closing or restarting the desktop. Reopen Sangi to reconnect. Use **Profile → Stop all and quit** to end the work explicitly.
- Continuity starts with work launched by a compatible build. Finish work in older versions before making the first upgrade.

## [1.0.0] - 2026-12-27

### Workspace

- Choose a display name during setup and manage it from the profile menu.
- Find conversations by project, search older sessions and return to active runs from the sidebar.
- Use a single row for tabs and window controls on Windows. Collapse panels to give the conversation more room.

### Agents and tools

- Follow delegated tasks by agent name and status. Open the overflow menu to find agents on larger teams.
- Use the flow editor in a narrow pane and return to the canvas after editing a step.
- Open the Windows browser shortcut from the terminal while a local server keeps running.

### Compatibility

- Sangi starts new and resumed OMP sessions with extension discovery disabled. Workflows that depend on automatically loaded extensions will behave differently.
- Delegation runs through OMP. Previously saved external-agent conversations remain readable.

## [0.6.0] - 2026-12-27

### Changed
- **Terminals keep running**: hiding the terminal, or going to a session in another folder, no longer ends its shells. A dev server stays up, and output and tabs are there when you come back. Terminals belong to their folder. A dot on the terminal button shows that some still run out of sight, and its tooltip says where. A shell ends when you close its tab, restart it, delete its worktree, or quit Sangi.

### Fixed
- `Ctrl+J` also hides the terminal while you are typing in it, on Windows and Linux.
- On macOS and Linux, ending a terminal also ends what runs in it, such as a dev server. A sign-in only ends itself, not the browser it opened.
- Loading the window again ends the terminals from before, instead of leaving them running out of reach.
- On Windows, a shell that ends by itself says so in its tab.

## [0.5.0] - 2026-12-27

### Added
- **Links in the terminal**: hold `Ctrl` (`⌘` on a Mac) and click a web address to open it, also when it goes on over several lines. What runs on this computer, such as a dev server, opens in Sangi's own browser on Windows; everything else opens in your usual one. The sign-in window has links too.

### Fixed
- The one-line Windows installer no longer starts with an error message.
- On Windows, saving a project file refuses every path that leads out of the project.
- On Linux, the message for copies installed as a package also names the `.rpm`.
- README, security policy, and contributing guide describe what Sangi does now.

## [0.4.1] - 2026-12-27

### Fixed
- On Windows, Sangi no longer stays open without a window when another program closes it while it is minimised.

## [0.4.0] - 2026-12-26

### Added
- **Built-in browser** (Windows): a real browser in a pane beside the chat (`Ctrl+Shift+B` or the globe in the title bar), with tabs, page zoom, phone and tablet sizes, developer tools, and its own saved sign-ins. Links to projects on this computer open in it, and the start page lists what is running.
- **Agents that use the browser**: they open pages, read them, click, type, scroll, take screenshots, and read the console and network. They ask before they use a site, and you allow it for the session or for good. They do not ask for `localhost`, for the project's own files, or in `Bypass`. A bar shows when an agent is using a page, with **Take over**.
- **Point and ask**: pick anything on a page and its picture and details go with your message.
- **Activity line**: under the chat, what the agent is doing right now, for how long, and afterwards how long it worked. New motion for thinking, running tools, working tabs and agents, and replies as they are written. It is reduced when your system asks for less motion.

### Changed
- **Sangi-omp is now Sangi.** The update takes the place of the old copy and keeps your settings and sessions. On Windows, pin it to the taskbar again if you had it pinned. On macOS the app file is still named `Sangi-omp.app`.
- One update to think about: Sangi says when it needs an update and brings its engine along.

## [0.3.1] - 2026-12-26

### Fixed
- When omp quits while a session starts, the session shows omp's own reason. Accounts are only mentioned when none is connected.
- A model preset omp does not know or cannot read no longer keeps every session from starting. The session starts without it and says so.

## [0.3.0] - 2026-12-25

### Added
- **Folder, branch, and worktree under the prompt**: choose where a session works before you send. Switch, find, or create a branch, or tick **Worktree** to give the session its own copy, starting from any branch. The choice is remembered per project.
- **Project settings** (**Project** under the prompt, or Settings → Project): edit the instructions file omp reads in the project, or ask omp to write it.
- **Project memory**: turn it on for a project and omp gives its notes to every new session there, worktrees included. Add, edit, or forget notes yourself. Off by default, uses omp's own local memory, and does not summarise old sessions.
- **Project filter** for threads. Sessions in a worktree count as their project.
- **Board** (`⌘⇧O`): every session by status (Needs you, Working, Ready for review, Idle). Approve or answer requests right on it.
- **Compare models**: start one task on up to four models, each in its own git worktree, and see their changes and cost side by side.
- **Review and merge** for worktree sessions: read the diff, ask the agent for changes, merge into your branch, or discard. A merge with conflicts is undone and the files are listed.
- **Flow designer**: draw a plan as steps, give each to an agent from your team or to a model, choose who leads, and run it. The same picture then follows the agents live, and steps can be added while it runs.
- **Overlap warnings** when two sessions change the same file.
- **Alerts** when a session in the background finishes or needs an answer (Settings → General).
- **Limits**: a spending limit per session and how many subagents run at once (Settings → General).
- **Team**: set up the agents a session's lead can give work to, each with a name, a job, its own model from any provider you are signed in to, its own effort (or the lead's), and its own instructions. Any model can lead, and agents from different providers work at the same time. Starts with a coder, a QA manager, and a video checker. It is passed to omp for Sangi-omp sessions only; your omp config is not changed.
- **Agents in their provider's own program**: agents on Antigravity models (Gemini) run in Google's `agy`, and when omp cannot run an agent, the lead can start it in `codex` or `claude` instead. Their chat, messages, stop, and saved history work like those of omp's agents, and a label says where they run. They follow the session's permission mode, also when you make it stricter while they work. Those in `agy` and `codex` can ask you for approval. Needs the program installed and signed in.
- **A chat for every agent**: open an agent from the bar above the prompt, its card in the chat, the Agents view, or the flow, and follow it live. Write to it while it works, stop it, or stop everything at once. An agent that has finished gets your message through the lead.
- **Agents view** in the inspector: every open session with its status, and under each one its agents, with their model, current step, time, tokens, and cost. They are listed again when you resume a session.
- Agent cards say when an agent waits for its provider, why it failed, and when omp used another model than the one asked for.
- Starting agents asks you first in **Ask** and **Auto-edits**, and shows every agent, its model, and its whole task.
- **Attach videos**: agents look at frames from the video at the times that matter, and measure the sound.
- A notice when an omp extension has switched agents off, with a button to run without extensions (also in **Settings → Harness (omp)**).
- **Session folders**: group threads in the sidebar by dragging them or with **Move to folder**.
- **Extra folders per session**: a session can work in more than one folder (folder menu under the prompt → **Add another folder to this session**), and gets them back when you resume it.
- **Resizable sections**: drag the edge of the sidebar, inspector, or terminal. Double-click an edge to restore its default size, use the arrow keys when it has focus, or drag the sidebar far to the left to hide it. The chat always keeps enough room in a small window.
- **Interface zoom** from 80% to 150% with `Ctrl`/`⌘` and `+`, `-`, or `0`.
- **Settings → Appearance → Layout**: zoom, chat width (default, wide, or full), and a layout reset.
- Sizes, zoom, and whether the sidebar and inspector are open are remembered.

### Changed
- **Stopping the lead** gives messages it had not read yet back to the prompt, and keeps reports of its agents until your next message, instead of starting it again with them.
- **Calmer interface**: one text scale, neutral message bubbles, quieter borders and shadows, the prompt in the middle of an empty session, and the accent colour kept for what matters. Small text has more contrast in both themes, and the amber, jade, and cobalt accents are readable in light mode.
- **Antigravity** under Accounts & Models shows whether its models are ready for your agents. It no longer offers to connect the account to omp, which Google refuses, and the model picker and the error say so.
- Menus open where there is room, work with the arrow keys, and close with `Esc`. Keyboard focus is always visible, and reduced motion is respected.
- The title bar keeps the board, commands, terminal, and inspector. Export is in the command palette, settings are in the sidebar, and folders, branches, and worktrees are under the prompt.
- The watermark shows on the empty start screen only.
- Switching workspace opens a new tab when the current session has messages, instead of replacing it.

### Fixed
- On Windows, Sangi-omp no longer slows down or stops answering while a session works. The spinner in a tab kept the whole window busy.
- Replies from omp larger than 1 MB are read instead of refused.
- A session counts as working until all its agents have reported back, and while omp retries or compacts by itself.
- Clicking a thread in the sidebar no longer ends the session that is working in the tab: the thread opens in a new one, and a session that is already open is shown.
- When omp stops by itself, the session says so and offers **Reconnect**, instead of looking finished or starting. Retry opens the saved session that failed to open.
- `Shift+Tab` and `Esc` act on the lead only while its own chat has the focus.
- Attached images stay in the prompt when you look at another view.
- A worktree started from another branch shows only its own changes, and is not merged into a branch that lacks its base. A folder that is still in use no longer keeps a worktree from being removed.
- Deleting a saved session also deletes the chats of its agents.
- Images dropped onto the composer are attached on Windows.
- When a session cannot start, the reason is shown.
- A session whose folder was deleted says so instead of starting in another folder.
- Reloading the window no longer leaves the previous omp running.
- Warnings and refusals from omp are shown in the chat, and a refused prompt no longer leaves the session looking busy.

## [0.2.0] - 2026-12-25

### Added
- **Update notices for Sangi-omp and the `omp` CLI**: the app checks for both at startup and every six hours, and shows an "Update available" card with an **Update** button for each (a title-bar pill when the sidebar is closed). **Settings → Updates** shows both versions, checks on demand, and turns automatic checks off. `omp` is updated with its own `omp update`, so its release channel is respected, and idle sessions move to the new version by themselves.
- **New model picker**: recent models first, then every model grouped by provider, with multi-word search, arrow keys, context windows, and omp role tags. The star sets the model new sessions start on (also in **Settings → Accounts & Models**).
- Question cards support every field of omp's `ask` forms, including your own "Other" answer and yes/no cards.

### Changed
- **Permission modes now decide on omp's real approval requests.** `Ask` used to follow omp's own default, which runs every tool without asking. `Auto-edits` accepts file edits inside the workspace only, and plans are always yours to approve.
- `Plan` uses omp's native plan mode instead of instructions added to the prompt.
- Follow-ups and steering use omp's own queue, including attached images.
- `Rewind` branches the omp session at the chosen message, so the model forgets what came after it too.
- Shortcut labels show `Ctrl`, `Alt`, and `Shift` on Windows and Linux.

### Fixed
- Model and effort always show what omp actually switched to, and a failed switch says why.
- Reconnecting keeps the conversation, and a saved thread keeps its own model and effort.
- API errors and stopped turns are shown in the chat instead of ending silently.
- A message that could not be sent returns to the composer.
- The chat no longer jumps to the bottom while you read further up.
- Links in replies open in the browser instead of replacing the app.
- Shortcuts such as `Ctrl+W` and `Ctrl+K` reach the shell while the terminal has focus.
- Generated and edited thread titles appear in the sidebar, and CLIs that npm installed on Windows are detected.

## [0.1.1] - 2026-12-11

### Added
- **Automatic `omp` Prerequisite Checker & Installer**: On launch, Sangi-omp automatically checks whether a compatible Oh My Pi (`omp >= v19.0.0`) CLI is installed — skips immediately if present, or automatically downloads & installs `omp` via the official cross-platform installer (`https://omp.sh/install` / `install.ps1`) with live progress logs before booting your workspace.
- **One-Click `Install / Update omp`** button inside **Settings → Harness (`omp`)**.
- **One-Line Pre-Install Scripts** (`scripts/install.sh` for macOS/Linux, `scripts/install.ps1` for Windows) that verify/install compatible `omp` first before installing Sangi-omp.

## [0.1.0] - 2026-12-11

### Added
- **Native Rust + Tauri v2 Core**: Cross-platform desktop shell powered by Bun, React 19, TypeScript, Tailwind CSS v4, and Tokio.
- **Real `omp --mode rpc-ui` Engine**: Multi-tab parallel sessions with NDJSON framing, chunk reassembly, generation-guarded process lifecycle, native `set_session_name`, `--allow-home` handling, and live RPC inspector log.
- **Sangi-omp Brand Identity**: Custom 30° isometric 7-voxel emblem, Obsidian Dark & Alabaster Light themes, 5 live brand accents (`Ember`, `Amber`, `Jade`, `Cobalt`, `Mono`), and configurable animated voxel chat background watermark.
- **Auto-Detected Agents & Local LLMs**: One-click detection & OAuth login (`omp login`) for Claude (`anthropic`), OpenAI Codex (`openai-codex`), Google AI Ultra (`google-ai-ultra`), Antigravity CLI (`antigravity-cli`), GitHub Copilot (`github-copilot`), plus localhost probing and `~/.omp/agent/models.yml` editing for Ollama, LM Studio, llama.cpp, vLLM, and custom endpoints.
- **VS Code–Grade Git Source Control**: Staged/unstaged changes, per-file & batch staging/discard, unified & side-by-side split diffs, branch switcher/creator, pull/push/stash, commit log viewer, and parallel Git worktree sessions.
- **Integrated `sangi://shell` Terminal**: Cross-platform `portable-pty` + `xterm.js` multi-tab terminal with live in-place cursor/font/theme customization and **Send to Sangi**.
- **Claude Code & Antigravity Workflows**: Permission modes (`Ask`, `Plan`, `Auto-edits`, `Bypass`), per-turn checkpoints & rewind, image attachments, `@file` fuzzy mentions, `/` live slash commands, `!bash`, `⌥Enter` follow-up queue, Plan & Artifacts inspector, Global Command Palette (`⌘K`), and unified 6-tab Settings (`⌘,`) with MCP Servers, Skills (`SKILL.md`), `AGENTS.md`/`CLAUDE.md`, and Workflows.
- **Automated Test Suite**: 22 Rust backend unit + live `omp` roundtrip tests and 27 TypeScript frontend unit tests (212 assertions), including OAuth anti-spam state machine tests.
