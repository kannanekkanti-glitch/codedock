import type { AppSnapshot, GitStatusSummary } from './types';

export const DEMO_SNAPSHOT: AppSnapshot = {
  version: '0.1.0',
  platform: 'cloud-preview',
  hostname: 'vercel-edge',
  lanUrls: [],
  projects: [
    {
      id: 'demo-proj-1',
      name: 'codedock-demo',
      path: '/workspace/codedock-demo',
      isGitRepo: true,
      defaultBranch: 'main',
      createdAt: new Date().toISOString(),
    },
  ],
  threads: [
    {
      id: 'demo-thread-1',
      projectId: 'demo-proj-1',
      title: 'Welcome to CodeDock (Cloud Preview)',
      providerId: 'claude',
      cwd: '/workspace/codedock-demo',
      useWorktree: false,
      status: 'idle',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      checkpoints: [
        {
          id: 'cp-demo-1',
          threadId: 'demo-thread-1',
          turnId: 'turn-demo-1',
          label: 'Initial project scaffold',
          createdAt: new Date().toISOString(),
          filesChanged: 2,
        },
      ],
    },
  ],
  messages: {
    'demo-thread-1': [
      {
        id: 'demo-msg-sys',
        threadId: 'demo-thread-1',
        role: 'system',
        content:
          'You are viewing CodeDock in Cloud Preview mode (hosted on Vercel). To execute real local CLIs (Claude Code, Gemini CLI, Codex, Antigravity), shell commands, and Git worktrees, run CodeDock locally (`npm start` at http://127.0.0.1:4317).',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'demo-msg-user',
        threadId: 'demo-thread-1',
        role: 'user',
        content: 'Inspect providers and summarize what CodeDock supports.',
        providerId: 'claude',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'demo-msg-asst',
        threadId: 'demo-thread-1',
        role: 'assistant',
        content:
          'CodeDock detects and orchestrates your local coding-agent CLIs side by side:\n\n' +
          '  ✓ Claude Code  (claude -p)\n' +
          '  ✓ Gemini CLI   (gemini -p)\n' +
          '  ✓ Codex        (codex exec)\n' +
          '  ✓ Antigravity  (agy run)\n' +
          '  ✓ Local Shell  (built-in)\n\n' +
          'Run `npm start` on your PC for full local execution, diffs, checkpoints, and terminal access.',
        providerId: 'claude',
        createdAt: new Date().toISOString(),
        exitCode: 0,
        durationMs: 1200,
      },
    ],
  },
  approvals: [],
  workflows: [],
  providers: [
    {
      id: 'local-shell',
      name: 'Local Shell',
      description: 'Built-in command runner in your local project directory.',
      command: 'powershell / sh',
      installed: true,
      builtIn: true,
    },
    {
      id: 'claude',
      name: 'Claude Code',
      description: 'Anthropic Claude Code CLI agent (`claude -p`).',
      command: 'claude',
      installed: true,
      path: 'local-machine',
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      description: 'Google Gemini CLI agent (`gemini -p`).',
      command: 'gemini',
      installed: true,
      path: 'local-machine',
    },
    {
      id: 'codex',
      name: 'Codex',
      description: 'OpenAI Codex CLI agent (`codex exec`).',
      command: 'codex',
      installed: true,
      path: 'local-machine',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      description: 'Antigravity CLI agent (`agy run`).',
      command: 'agy',
      installed: true,
      path: 'local-machine',
    },
    {
      id: 'cursor',
      name: 'Cursor Agent',
      description: 'Cursor headless coding CLI (`cursor-agent` or `agent`).',
      command: 'cursor-agent',
      installed: false,
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      description: 'OpenCode CLI agent (`opencode run`).',
      command: 'opencode',
      installed: false,
    },
  ],
  settings: {
    theme: 'dark',
    defaultProvider: 'claude',
    allowRemoteAccess: false,
    remoteHost: '127.0.0.1',
    remoteToken: 'demo-token',
    autoCheckpoints: true,
  },
};

export const DEMO_GIT_STATUS: GitStatusSummary = {
  isGitRepo: true,
  branch: 'main',
  ahead: 0,
  behind: 0,
  totalAdditions: 14,
  totalDeletions: 3,
  files: [
    { path: 'src/App.tsx', status: 'M', staged: false, additions: 10, deletions: 2 },
    { path: 'vercel.json', status: 'A', staged: false, additions: 4, deletions: 1 },
  ],
};

export const DEMO_DIFF = `diff --git a/src/App.tsx b/src/App.tsx
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -1,4 +1,6 @@
 import { useEffect, useState } from 'react';
+import { DEMO_SNAPSHOT } from './demo';
 
 export function App() {
-  // Local-only mode
+  // Supports local server + Vercel Cloud Preview
`;
