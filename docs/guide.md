# Your first project in Sangi

[Overview](../README.md) · [Permissions and data](../SECURITY.md)

## Install on a Mac

Sangi needs macOS 13.3 or newer.

1. Download the DMG from the [releases page](https://github.com/zimkk/sangi-omp/releases/latest). Choose `aarch64` for a Mac with Apple Silicon and `x64` for one with an Intel processor. **Apple menu → About This Mac** shows which you have.
2. Open the DMG and drag Sangi to your **Applications** folder. It appears there as `Sangi-omp`. Open it from that folder, not from the DMG or from Downloads, or it cannot update itself.
3. Open Sangi. macOS says that it cannot check who made the app and does not open it. Close that message.
4. Open **System Settings → Privacy & Security**, scroll down to the line about Sangi and choose **Open Anyway**. Confirm with your password. You need to do this once for each copy that you download.

On macOS 15 and newer, opening the app with a Control-click no longer avoids this step.

If macOS says that the app is damaged, or offers no **Open Anyway**, open Terminal, run this command and open Sangi again. It removes the mark that macOS puts on downloaded files, so use it only for a copy from the releases page.

~~~sh
xattr -dr com.apple.quarantine /Applications/Sangi-omp.app
~~~

The install script does all of this for you. It also works on an account without administrator rights, where it uses the Applications folder in your home folder.

~~~sh
curl -fsSL https://raw.githubusercontent.com/zimkk/sangi-omp/main/scripts/install.sh | sh
~~~

macOS asks for permission the first time Sangi opens a project in Documents, on the Desktop or on an external drive, and when an agent wants to control another app. Agents that control the computer also need **Screen Recording** and **Accessibility** for Sangi, under **Privacy & Security**. macOS can ask for these permissions again after every update, because it treats each build as a new app until Sangi is signed by a registered developer.

## Set up a session

1. Enter a display name or skip personalization. Open the profile menu at the lower left to change it later.
2. Choose a project folder when Sangi asks for one. You can open others later.
3. Open **Settings → Accounts & Models**. **Connected** lists what you can use now, and **Found on this computer** what needs one more step. For anything else, search the list and choose **Connect**. Depending on the provider you paste a key, sign in on its page, or enter the address of a server. Start a local model server first, then choose **Scan again**.
4. Start a new chat and choose a model. Keep **Ask** selected for your first session.
5. Try a question you can check against the repository.

> Find where the app starts, list the files involved, and explain how to run its tests. Leave the files unchanged.

### Sign in to a provider

When a provider has a sign-in page, Sangi asks where to open it.

- **A browser on your computer** is the best choice when you are signed in there already.
- **Sangi's browser** opens the page inside Sangi, on Windows and macOS. It keeps nothing afterwards, and agents cannot see it. Google may refuse to sign you in there. If it does, choose the button at the top to go on in your own browser.
- **Copy the link** is for another browser or profile on the same computer.

If the page shows an address or a code at the end and Sangi does not go on by itself, paste it into Sangi. Change your choice under **Settings → Accounts & Models → Sign in with**.

## Reopen a chat

Select a saved conversation under its project. Sangi remembers its model, reasoning effort and permission mode on this device, including **Bypass**. To change what the chat uses next time, pick new settings in the composer. New chats use your defaults. For older chats, select any preferences the earlier version did not save once after upgrading.

## Connect an MCP client

Open **Settings → Project → MCP Integrations**, start with **Read only** and select your client. Follow the [MCP setup guide](mcp.md) to register the server, verify access and manage event subscriptions.

## Delegate a review

Open **Orchestrations** and choose **New orchestration**. Say what should get done, then choose how to set it up:

- **Plan it in chat.** Sangi asks what it needs to know and draws the steps beside the chat. Change them by hand or by asking, then press **Run**.
- **Build it yourself.** Add the steps, choose an agent for each and connect those that depend on each other. You can begin with a template.
- **Start right away.** Sangi splits the work, picks the agents and begins. Choose several models to compare their results.

The **board** shows all sessions by status. The **flow** shows one session as a picture, live. While you watch it, the **Agents** tab of the side panel lists only its agents. In the sidebar, the small arrow at a session opens the list of its agents.

`Alt`+`←` and `Alt`+`→` (`⌘[` and `⌘]` on a Mac) go back and forward between the screens you have been to.

For a parallel review you can also ask in chat.

> Use two agents in parallel. Ask one to review project navigation and the other to check keyboard shortcuts. Have each cite the files it inspected. Summarize the results without editing files.

Review the delegation request. Once authorized, child agents may run tools without another prompt. For edits to the same file, assign one writer or use separate Git worktrees.

Blue cubes indicate work in progress, amber indicates waiting, green indicates completion, red indicates failure and gray indicates a stopped agent. Hover for the status or open an agent for details. Use **+N more** for the rest of the team.

## Check the changes

Open **Changes** to inspect the diff. Run the project's test command in the terminal. Hiding the terminal leaves its processes running. Closing the shell ends them. On Windows and macOS, open a local development URL in the built-in browser and check the changed page.

### Open links

Click a web address in a chat, in the output of a tool or in the terminal. Sangi asks where to open it: in a browser on your computer or, on Windows and macOS, in its own beside the chat. Tick **Always open links there** to stop asking. Change it under **Settings → General → Open links with**. A right click on a link in a chat always brings the choice back.

In a terminal program that uses the mouse itself, hold Ctrl, or ⌘ on a Mac, while you click.

## Close the window or restart

When agents or project shells are running, closing the desktop leaves them in a local background process. Reopen Sangi under the same OS account to return to that workspace. Use **Profile → Restart Sangi** to restart the desktop directly. A compatible desktop update can reconnect the same way.

- Reopen the app to answer questions and tool approvals. A session already using Bypass can continue approving OMP tools while the window is closed. Browser actions and provider login windows require the desktop.
- To end a specific shell, close its tab. To end the whole workspace, choose **Profile → Stop all and quit** and confirm. Closing a window alone can leave chargeable model work and servers running.
- This works within one login session. A reboot, sign-out, forced worker shutdown or incompatible update can interrupt live work. Saved conversations remain separate from live processes.

The first upgrade from an older build such as 1.0.0 cannot adopt its running processes. Finish that work before upgrading.

## Useful shortcuts

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Command palette | Ctrl+K | ⌘K |
| Accounts & Models | Ctrl+M | In **Settings**, ⌘, |
| Toggle sidebar | Ctrl+B | ⌘B |
| Toggle inspector | Ctrl+I | ⌘I |
| Toggle terminal | Ctrl+J | ⌘J |
| Browser | Ctrl+Shift+B on Windows | ⇧⌘B |
| Settings | Ctrl+, | ⌘, |
| Open a link without being asked | Ctrl+click | ⌘+click |
| Clear the terminal | Ctrl+L in most shells | ⌘K while typing in it |
| Select text in a terminal program that uses the mouse | Shift+drag | Option+drag |

On a Mac, turn on **Settings → Terminal → Option as Meta** to use shell shortcuts such as Option+B. Option then types no accents or symbols there.

## Troubleshooting

- **Signed in, but without models** — The engine has your account, but the provider gave it no models. Check that your plan includes them, then choose **Scan again** in Accounts & Models. You do not need to sign in again.
- **No models** — Check the selected provider in Accounts & Models. Confirm that a local server is running and its model is loaded.
- **Missing history** — Check the selected project and clear sidebar search. Expand older sessions with **Show more**.
- **Different behavior from the OMP CLI** — Sangi disables automatic OMP extension loading. Project instructions, skills and configured MCP servers are separate. Check the session's permission mode before retrying.
- **Git is not installed** — On a Mac, run `xcode-select --install` in Terminal and wait until it is done. Then choose **Try again** in Changes.
- **Sangi could not show its window** — The web view of your system is too old. On a Mac, update to macOS 13.3 or newer.
- **Updates** — Use **Settings → Updates** to check Sangi and OMP separately. For Debian and RPM installations, use the matching package from the release page. On a Mac, Sangi updates the copy you opened, so move it out of the DMG or Downloads first. If macOS stops the update, allow Sangi under **System Settings → Privacy & Security → App Management**.
