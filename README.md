# CodeDock

A fast, minimal desktop and web workspace for running AI coding agents side by side — inspired by K2 Code (which is built on the T3 Code architecture).

## Features

- **Bring your own coding-agent CLI** — Auto-detects installed CLIs (`claude`, `codex`, `cursor-agent`, `opencode`, `agy`, `kiro`, `pi`, `gemini`) plus a built-in **Local Shell** runner that works immediately with no external setup.
- **Projects & parallel threads** — Manage multiple project folders and run agents side by side with optional **Git worktree** isolation per thread.
- **Diff review, checkpoints & commits** — View live `git status` and unified diffs, revert individual files, capture hidden Git ref checkpoints after each turn (restore anytime), and commit directly from the panel.
- **Built-in workbench tools** — File explorer & code viewer, interactive streaming terminal, and browser preview panel.
- **Voice input** — Dictate prompts straight into the composer using the Web Speech API.
- **Remote-ready** — Single-origin HTTP + WebSocket server with optional token-authenticated LAN access.
- **Desktop ready** — Includes an Electron main process (`electron/main.cjs`) and Windows NSIS packaging config via `electron-builder`.

## Quick Start (Web / Local Server)

```bash
npm install
npm run build
npm start
```

Then open **http://127.0.0.1:4317**.

For live development (Vite HMR + local server):

```bash
npm run dev
```

## Optional: Run as a Desktop App / Build a Windows `.exe`

```bash
npm install -D electron electron-builder
npm run build
npm run desktop      # launch Electron desktop window
npm run dist:win     # build CodeDock-x64.exe installer into release/
```

## Remote Access (LAN / Phone)

1. Open **Settings → Remote access** and enable **Allow token-authenticated LAN connections**.
2. Start the server bound to all interfaces:
   - PowerShell: `$env:HOST="0.0.0.0"; npm start`
   - macOS/Linux: `HOST=0.0.0.0 npm start`
3. Open the shown LAN URL with `?token=...` on your phone or second computer.
