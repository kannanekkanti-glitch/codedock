# CodeDock

A fast, minimal desktop, web, and mobile workspace for running AI coding agents side by side — inspired by K2 Code / T3 Code.

## Download (`v0.2.0`)

| Platform | Download |
| --- | --- |
| **Windows 10/11 (x64)** | [CodeDock-0.2.0-win-x64.exe](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/CodeDock-0.2.0-win-x64.exe) |
| **macOS (Apple Silicon, arm64)** | [CodeDock-0.2.0-mac-arm64.dmg](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/CodeDock-0.2.0-mac-arm64.dmg) |
| **macOS (Intel, x64)** | [CodeDock-0.2.0-mac-x64.dmg](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/CodeDock-0.2.0-mac-x64.dmg) |
| **Linux (x64, AppImage)** | [CodeDock-0.2.0-linux-x86_64.AppImage](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/CodeDock-0.2.0-linux-x86_64.AppImage) |
| **Linux (x64, Debian/Ubuntu)** | [CodeDock-0.2.0-linux-amd64.deb](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/CodeDock-0.2.0-linux-amd64.deb) |
| **Android (APK)** | [app-debug.apk](https://github.com/kannanekkanti-glitch/codedock/releases/download/v0.2.0/app-debug.apk) |
| **Android / Web (PWA)** | Open [codedock-alpha.vercel.app](https://codedock-alpha.vercel.app) in Chrome and tap **Install app** / **Add to Home screen** |

All releases: [github.com/kannanekkanti-glitch/codedock/releases](https://github.com/kannanekkanti-glitch/codedock/releases/tag/v0.2.0)

> **Unsigned beta note:** On macOS right-click **CodeDock → Open** on first launch. On Windows SmartScreen click **More info → Run anyway**. On Android allow installing from unknown sources when opening `app-debug.apk`.

## Features

- **Required CodeDock Account Login** — Sign up / sign in gate protects all workspace API routes and WebSocket streams using salted `scrypt` password hashing + `HttpOnly` session cookies (and browser-local SHA-256 accounts on the Vercel Cloud Preview).
- **Bring your own coding-agent CLI** — Auto-detects installed CLIs (`claude`, `gemini`, `codex`, `agy`, `cursor-agent`, `opencode`, `kiro`, `pi`) plus a built-in **Local Shell** runner.
- **Projects & parallel threads** — Manage multiple folders and run agents side by side with optional **Git worktree** isolation per thread.
- **Diff review, checkpoints & commits** — Live `git status` and unified diffs, file revert, hidden Git ref checkpoints, and one-click commits.
- **Built-in tools** — File explorer & code viewer, interactive streaming terminal, browser preview, and voice input.

## Architecture (`v0.2.0`)

- **Storage (`server/db.ts`):** Built-in Node.js **SQLite** (`node:sqlite`, WAL mode) with relational tables for `users`, `sessions`, `projects`, `threads`, `messages`, `checkpoints`, `approvals`, `workflows`, `workflow_steps`, and idempotent `command_receipts`. Includes **automatic crash recovery** on startup (settles stuck `running` threads, streaming messages, pending approvals, and interrupted workflow steps).
- **Common Provider Interface (`server/providers/`):** Shared `ProviderAdapter` contract declaring honest capabilities (`streaming`, `resume`, `cancel`, `approvals`, `acpJsonRpc`, `rollbackConversation`, `toolCalls`). Includes passive CLI detection, Claude Code `stream-json` parsing + `--resume`, classified errors (`usage_limit` / `auth_required` / `process_error`), and a strict **generic JSON-RPC 2.0 / ACP stdio adapter** (`CODEDOCK_ACP_CMD`).
- **Safety & Approvals (`server/safety.ts`):** Destructive commands (`rm -rf`, `git reset --hard`, `git push --force`, `Remove-Item -Recurse`, `sudo`, etc.) pause execution until explicitly approved (**Allow once / Deny**). Checkpoint rollback refuses to silently touch files when a provider lacks native conversation rollback.
- **Durable Multi-Agent Workflows (`server/workflows.ts`):** **Plan → Code → Test → User Approval** pipeline persisted step-by-step in SQLite with real **Retry**, **Cancel**, and **Approve / Reject** controls.
- **Hardened Electron Shell (`electron/`):** Isolated renderer (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), navigation guard, and narrow IPC (`getVersion`, `selectProjectFolder`, `openExternal`).
- **Tests:** Run `npm test` to execute the Node test suite (`tests/core.test.ts`).

## Build from Source

```bash
npm install
npm run build
npm test
npm start          # http://127.0.0.1:4317
```

Platform build scripts: `npm run dist:win` · `npm run dist:mac` · `npm run dist:linux` · `npm run android:build`
