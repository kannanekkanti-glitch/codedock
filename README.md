# CodeDock

A fast, minimal desktop, web, and mobile workspace for running AI coding agents side by side — inspired by K2 Code / T3 Code.

## Features

- **Required CodeDock Account Login** — Sign up / sign in gate protects all workspace API routes and WebSocket streams using salted `scrypt` password hashing + `HttpOnly` session cookies (and browser-local SHA-256 accounts on the Vercel Cloud Preview).
- **Bring your own coding-agent CLI** — Auto-detects installed CLIs (`claude`, `gemini`, `codex`, `agy`, `cursor-agent`, `opencode`, `kiro`, `pi`) plus a built-in **Local Shell** runner.
- **Projects & parallel threads** — Manage multiple folders and run agents side by side with optional **Git worktree** isolation per thread.
- **Diff review, checkpoints & commits** — Live `git status` and unified diffs, file revert, hidden Git ref checkpoints, and one-click commits.
- **Built-in tools** — File explorer & code viewer, interactive streaming terminal, browser preview, and voice input.
- **Cross-Platform Editions** — Windows (`.exe`), macOS (`.dmg` / `.zip`), Linux (`.AppImage` / `.deb`), and Android (Installable PWA + Capacitor `.apk`).

## Quick Start

```bash
npm install
npm run build
npm start
```

Open **http://127.0.0.1:4317**, create your CodeDock account, and start working.

## Build Platform Installers

| Platform | Output | Command |
| --- | --- | --- |
| **Windows x64** | `.exe` (NSIS installer) | `npm run dist:win` |
| **macOS** | `.dmg` / `.zip` (`arm64` & `x64`) | `npm run dist:mac` |
| **Linux x64** | `.AppImage` & `.deb` | `npm run dist:linux` |
| **Android** | Installable PWA or Capacitor `.apk` | `npm run android:build` |

> Automated multi-platform builds are configured in `.github/workflows/release.yml` — push a tag like `v0.1.0` or trigger the workflow manually from GitHub Actions to generate all 4 installers.

### Install on Android right away (PWA)
Open **https://codedock-alpha.vercel.app** in Chrome on Android and tap **Install app** / **Add to Home screen** to use CodeDock as a standalone app.
