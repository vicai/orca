# Verification for stablyai/orca#71019

Evidence for [stablyai/orca#71019](https://github.com/stablyai/orca/pull/71019), which fixes [#71018](https://github.com/stablyai/orca/issues/71018). Nothing on this branch is part of the PR.

## `before.png` and `after.png`: the built app

Orca was built twice with `electron-vite build --mode e2e`: from `main` at 979c7d8f, and from the PR branch at c3692b5d, which differ only in `native-chat-clipboard-event.ts`. Each build ran on Linux in the E2E fixture's isolated profile. Playwright drove it under Xvfb, using Electron 45.4.1 from nixpkgs because Orca's npm Electron (45.6.1) can't load on that machine.

[`finder-paste-proof.spec.ts`](finder-paste-proof.spec.ts) does the following:

1. Opens a bot's Home Chat, run by Orca's stub Claude.
2. Writes a 960×600 PNG named `Screenshot 2026-12-15 at 10.00.00 AM.png`.
3. Focuses the composer and dispatches a paste event shaped like the one Chromium builds for a Finder ⌘C: Finder's label (the name without `.png`) as `text/plain`, then the file itself, backed by its path.

| Build | Composer text after the paste | Image chips |
| --- | --- | --- |
| `main` | `Screenshot 2026-12-15 at 10.00.00 AM` `Image #1` | 1 |
| PR | `Image #1` | 1 |

The DOM readings are in [`before-facts.json`](before-facts.json) and [`after-facts.json`](after-facts.json). On `main`, the name is typed and the picture is attached through the clipboard-image path. With the fix, the copied file is attached through the copied-file intake.

Linux has no Finder, so this runs the composer's non-macOS paste branch, where a recognized copy goes to `attachCopiedFiles`.

To rerun it:

1. Copy the spec into `tests/e2e/`.
2. Build: `VITE_EXPOSE_STORE=true pnpm exec electron-vite build --mode e2e`.
3. Run: `ORCA_BACKGROUND_LAUNCH=1 SKIP_BUILD=1 PROOF_LABEL=after PROOF_OUT_DIR=/tmp/proof npx playwright test tests/e2e/finder-paste-proof.spec.ts --config tests/playwright.config.ts --project electron-headless`

## `finder-paste-composer.test.tsx`: the macOS branch

This test runs the composer's paste hook (`useNativeChatComposerPaste`) with a macOS user agent. It gets the paste event for a Finder copy, and a stubbed main-process clipboard read that reports Finder's label and the copied path. A Finder copy whose extension is shown is the control case: it passes on both builds.

- On `main`, the case with a hidden extension types the name: `insertTypedText` receives `"Screenshot 2026-12-15 at 10.00.00 AM"` ([`logs/main-tests.log`](logs/main-tests.log)).
- On the PR branch, both cases send the copied file to the file intake and type nothing ([`logs/branch-tests.log`](logs/branch-tests.log)).

## `logs/`

- `main-tests.log` and `branch-tests.log`: the PR's unit test and the hook-level test, on each build.
- `check-changed.log`: `pnpm check:changed --force` on the PR branch (26 checks pass).
