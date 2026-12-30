# Releasing Sangi

Use a clean checkout and a disposable desktop profile for packaging tests. Keep the installed app and active OMP sessions out of release testing.

## Prepare a candidate

1. Base the candidate on the previous release. Review the Git diff, including new files and screenshots. Exclude local settings, provider data, raw session logs and generated builds.
2. Set the same semantic version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the Sangi entry in `src-tauri/Cargo.lock`. Keep the application identifier and Windows upgrade code stable.
3. Add a matching changelog entry. Run `bun scripts/check-release.mjs v1.0.0-rc.1` with the proposed tag and complete the [contributor checks](../CONTRIBUTING.md).
4. Review [release notes](release-notes.md). Distinguish prerelease limitations from changes already available in stable downloads.

## Check the desktop builds

Run `./scripts/test-windows-update.ps1` on Windows. It checks the application identifier, MSI upgrade code and NSIS hook location against 0.6.0. It substitutes release metadata, downloads and process launches to exercise installer selection offline. Test the actual packages separately on a disposable system.

| Area | Pass condition |
| --- | --- |
| Fresh profile | OMP setup, provider login, optional profile, model selection and first message work. No unexpected extension appears. |
| Upgrade | Upgrade the last stable release with the same package type. Projects, settings and old conversations survive. Only one copy of the app remains. |
| Windows | Test dragging empty title space with a physical mouse, double-click, restore, minimize, snap, close and reopen. Check both normal and high DPI. |
| macOS | Run the [Mac check](../.github/workflows/mac-check.yml) on the branch and look at its screenshots. On a Mac, download the DMG with a browser and follow the [Mac steps](guide.md#install-on-a-mac). Quit from the menu, the Dock and by logging out, and check that the workspace returns. |
| Workspace | Search history, switch projects, resume a session and check drafts at minimum window size. |
| Delegation | Run independent tasks in parallel, inspect the results, cancel a second run and verify cleanup. Test both approval and refusal. |
| Tools | Run a local server, hide and reopen the terminal, exercise the built-in browser on Windows and macOS, then close the shell and confirm the server stops. |
| Distribution | Exercise Windows setup and MSI separately, both Mac architectures, and Linux packages. Verify package names, CPU, hashes, launch and uninstall. |

## Stage and publish

A version tag on the remote triggers the [release workflow](../.github/workflows/release.yml). It checks version metadata, tests the code, builds platform packages and attaches SHA256SUMS to a draft. A hyphenated version marks a prerelease. A pushed tag is publicly visible even if the associated release is a draft.

Review the draft and compare downloaded files against the recorded digests. Keep incomplete builds in draft. Checksums do not establish publisher identity. Record signing status, outstanding issues and the tested operating systems in the release notes.

For stable promotion, update the version files, date the stable changelog entry, refresh the README caption, remove candidate-only notes and rebuild from the reviewed stable commit. Verify the final packages independently. Publish manually after approval. Confirm the latest release link points to the intended stable version and check the in-app update path from an older disposable installation.

If a build fails, preserve logs and fix it under a new candidate version. Never move an existing public tag.
