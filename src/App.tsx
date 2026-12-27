import { useEffect, useState } from 'react';
import { FileCode2, GitCompareArrows, Globe, TerminalSquare, Workflow as WorkflowIcon } from 'lucide-react';
import { api, connectEvents, setSessionToken } from './api';
import { cloudAuth } from './cloudAuth';
import { DEMO_SNAPSHOT } from './demo';
import { AuthScreen } from './components/AuthScreen';
import { DownloadsModal, type BeforeInstallPromptEvent } from './components/DownloadsModal';
import { Sidebar } from './components/Sidebar';
import { ChatPanel } from './components/ChatPanel';
import { DiffPanel } from './components/DiffPanel';
import { FilesPanel } from './components/FilesPanel';
import { TerminalPanel, type TerminalChunk } from './components/TerminalPanel';
import { PreviewPanel } from './components/PreviewPanel';
import { WorkflowsPanel } from './components/WorkflowsPanel';
import { SettingsModal } from './components/SettingsModal';
import { NewThreadModal } from './components/NewThreadModal';
import type {
  AppSettings,
  AppSnapshot,
  AuthUser,
  ProviderId,
  ServerEvent,
  ThreadMessage,
} from './types';

type RightTab = 'diff' | 'files' | 'terminal' | 'preview' | 'workflows';

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasAccounts, setHasAccounts] = useState(false);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('diff');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [newThreadProjectId, setNewThreadProjectId] = useState<string | undefined | null>(null);
  const [diffRefresh, setDiffRefresh] = useState(0);
  const [termLogs, setTermLogs] = useState<Record<string, TerminalChunk[]>>({});
  const [termRunning, setTermRunning] = useState<Record<string, boolean>>({});
  const [demoMode, setDemoMode] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token');
    if (token) window.localStorage.setItem('codedock_token', token);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    const theme = snapshot?.settings.theme ?? 'dark';
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [snapshot?.settings.theme]);

  // Step 1: Check CodeDock authentication first (never expose workspace without login).
  useEffect(() => {
    api
      .authMe()
      .then((res) => {
        setDemoMode(false);
        setSessionToken(res.token);
        setUser(res.user);
      })
      .catch((err: Error & { status?: number; hasAccounts?: boolean }) => {
        if (err.status === 401) {
          setDemoMode(false);
          setHasAccounts(Boolean(err.hasAccounts));
          setUser(null);
        } else {
          // No local Node backend (e.g., hosted on Vercel): use browser-local CodeDock account.
          setDemoMode(true);
          setHasAccounts(cloudAuth.hasAccounts());
          const existing = cloudAuth.getSession();
          setUser(existing?.user ?? null);
        }
      })
      .finally(() => setAuthReady(true));
  }, []);

  // Step 2: Once signed in, connect WebSocket and load workspace snapshot.
  useEffect(() => {
    if (!user) {
      setSnapshot(null);
      setConnected(false);
      return;
    }

    if (demoMode) {
      setSnapshot(DEMO_SNAPSHOT);
      setActiveThreadId((prev) => prev ?? DEMO_SNAPSHOT.threads[0].id);
      return;
    }

    const applyEvent = (event: ServerEvent) => {
      if (event.type === 'snapshot') {
        setSnapshot(event.data);
        setActiveThreadId((prev) => prev ?? event.data.threads[0]?.id ?? null);
        return;
      }

      if (event.type === 'terminal:output') {
        setTermLogs((prev) => ({
          ...prev,
          [event.sessionId]: [
            ...(prev[event.sessionId] ?? []),
            { stream: event.stream, text: event.text },
          ].slice(-500),
        }));
        return;
      }

      if (event.type === 'terminal:exit') {
        setTermRunning((prev) => ({ ...prev, [event.sessionId]: false }));
        setDiffRefresh((n) => n + 1);
        return;
      }

      setSnapshot((prev) => {
        if (!prev) return prev;
        switch (event.type) {
          case 'project:updated': {
            const exists = prev.projects.some((p) => p.id === event.project.id);
            return {
              ...prev,
              projects: exists
                ? prev.projects.map((p) => (p.id === event.project.id ? event.project : p))
                : [event.project, ...prev.projects],
            };
          }
          case 'project:deleted':
            return {
              ...prev,
              projects: prev.projects.filter((p) => p.id !== event.projectId),
              threads: prev.threads.filter((t) => t.projectId !== event.projectId),
            };
          case 'thread:updated': {
            const exists = prev.threads.some((t) => t.id === event.thread.id);
            return {
              ...prev,
              threads: exists
                ? prev.threads.map((t) => (t.id === event.thread.id ? event.thread : t))
                : [event.thread, ...prev.threads],
            };
          }
          case 'thread:deleted': {
            const nextThreads = prev.threads.filter((t) => t.id !== event.threadId);
            setActiveThreadId((curr) => (curr === event.threadId ? nextThreads[0]?.id ?? null : curr));
            const nextMessages = { ...prev.messages };
            delete nextMessages[event.threadId];
            return { ...prev, threads: nextThreads, messages: nextMessages };
          }
          case 'message:added': {
            const list = prev.messages[event.message.threadId] ?? [];
            if (list.some((m) => m.id === event.message.id)) return prev;
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [event.message.threadId]: [...list, event.message],
              },
            };
          }
          case 'message:chunk': {
            const list = prev.messages[event.threadId] ?? [];
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [event.threadId]: list.map((m) =>
                  m.id === event.messageId ? { ...m, content: m.content + event.delta } : m,
                ),
              },
            };
          }
          case 'message:done': {
            const list = prev.messages[event.threadId] ?? [];
            setDiffRefresh((n) => n + 1);
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [event.threadId]: list.map((m) => (m.id === event.message.id ? event.message : m)),
              },
            };
          }
          case 'message:tool': {
            const list = prev.messages[event.threadId] ?? [];
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [event.threadId]: list.map((m) => {
                  if (m.id !== event.messageId) return m;
                  const existing = m.toolCalls ?? [];
                  const idx = existing.findIndex((tc) => tc.id === event.toolCall.id);
                  const nextTools =
                    idx >= 0
                      ? existing.map((tc, i) => (i === idx ? event.toolCall : tc))
                      : [...existing, event.toolCall];
                  return { ...m, toolCalls: nextTools };
                }),
              },
            };
          }
          case 'approval:updated': {
            const exists = prev.approvals.some((a) => a.id === event.approval.id);
            return {
              ...prev,
              approvals: exists
                ? prev.approvals.map((a) => (a.id === event.approval.id ? event.approval : a))
                : [event.approval, ...prev.approvals],
            };
          }
          case 'workflow:updated': {
            const exists = prev.workflows.some((w) => w.id === event.workflow.id);
            return {
              ...prev,
              workflows: exists
                ? prev.workflows.map((w) => (w.id === event.workflow.id ? event.workflow : w))
                : [event.workflow, ...prev.workflows],
            };
          }
          case 'settings:updated':
            return { ...prev, settings: event.settings };
          default:
            return prev;
        }
      });
    };

    const disconnect = connectEvents(applyEvent, setConnected);
    api
      .getSnapshot()
      .then((data) => {
        setSnapshot(data);
        setActiveThreadId((prev) => prev ?? data.threads[0]?.id ?? null);
      })
      .catch(() => {
        setUser(null);
      });

    return disconnect;
  }, [user, demoMode]);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const handleLogin = async (email: string, password: string) => {
    if (demoMode) {
      const session = await cloudAuth.login(email, password);
      setUser(session.user);
      return;
    }
    const res = await api.login(email, password);
    setSessionToken(res.token);
    setUser(res.user);
  };

  const handleSignup = async (name: string, email: string, password: string) => {
    if (demoMode) {
      const session = await cloudAuth.signup(name, email, password);
      setHasAccounts(true);
      setUser(session.user);
      return;
    }
    const res = await api.signup(name, email, password);
    setSessionToken(res.token);
    setHasAccounts(true);
    setUser(res.user);
  };

  const handleLogout = async () => {
    if (demoMode) {
      cloudAuth.logout();
    } else {
      await api.logout().catch(() => undefined);
      setSessionToken(null);
    }
    setUser(null);
    setSnapshot(null);
    setActiveThreadId(null);
  };

  if (!authReady) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950 text-xs text-zinc-400">
        Checking CodeDock session…
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen
          demoMode={demoMode}
          defaultMode={hasAccounts ? 'login' : 'signup'}
          onLogin={handleLogin}
          onSignup={handleSignup}
          onOpenDownloads={() => setDownloadsOpen(true)}
        />
        {downloadsOpen && (
          <DownloadsModal
            onClose={() => setDownloadsOpen(false)}
            installPrompt={installPrompt}
            onInstallPwa={handleInstallPwa}
          />
        )}
      </>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950 text-xs text-zinc-400">
        Loading workspace…
      </div>
    );
  }

  const activeThread = snapshot.threads.find((t) => t.id === activeThreadId) ?? null;
  const activeProject = activeThread
    ? snapshot.projects.find((p) => p.id === activeThread.projectId)
    : snapshot.projects[0];
  const activeMessages: ThreadMessage[] = activeThread
    ? snapshot.messages[activeThread.id] ?? []
    : [];
  const activeCwd = activeThread?.cwd ?? activeProject?.path ?? '';
  const termSessionId = activeThread?.id ?? 'global';

  const handleUpdateSettings = async (patch: Partial<AppSettings> & { regenerateToken?: boolean }) => {
    if (demoMode) {
      setSnapshot((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev));
      return;
    }
    const res = await api.updateSettings(patch);
    setSnapshot((prev) => (prev ? { ...prev, settings: res.settings } : prev));
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Sidebar
        projects={snapshot.projects}
        threads={snapshot.threads}
        providers={snapshot.providers}
        activeThreadId={activeThreadId}
        connected={connected}
        demoMode={demoMode}
        user={user}
        onSelectThread={setActiveThreadId}
        onOpenNewThread={(pid) => setNewThreadProjectId(pid ?? snapshot.projects[0]?.id ?? '')}
        onAddProject={async (folderPath) => {
          if (demoMode) return;
          const res = await api.addProject(folderPath);
          setSnapshot((prev) => {
            if (!prev) return prev;
            const exists = prev.projects.some((p) => p.id === res.project.id);
            return {
              ...prev,
              projects: exists ? prev.projects : [res.project, ...prev.projects],
            };
          });
        }}
        onDeleteProject={(id) => {
          if (!demoMode) void api.deleteProject(id);
        }}
        onDeleteThread={(id) => {
          if (!demoMode) void api.deleteThread(id);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenDownloads={() => setDownloadsOpen(true)}
        onLogout={() => void handleLogout()}
      />

      <ChatPanel
        thread={activeThread}
        messages={activeMessages}
        approvals={snapshot.approvals}
        providers={snapshot.providers}
        projectName={activeProject?.name}
        rightPanelOpen={rightPanelOpen}
        onToggleRightPanel={() => setRightPanelOpen((v) => !v)}
        onSend={async (prompt, providerId) => {
          if (!activeThread) return;
          if (demoMode) {
            const now = new Date().toISOString();
            const userMsg: ThreadMessage = {
              id: `u-${Date.now()}`,
              threadId: activeThread.id,
              role: 'user',
              content: prompt,
              providerId,
              createdAt: now,
            };
            const botMsg: ThreadMessage = {
              id: `a-${Date.now() + 1}`,
              threadId: activeThread.id,
              role: 'assistant',
              content: `[Cloud Preview] Received prompt for ${providerId}:\n> ${prompt}\n\nSigned in as ${user.email}. Run CodeDock locally (\`npm start\`) to execute real local CLIs (Claude Code, Gemini CLI, Codex, Antigravity).`,
              providerId,
              createdAt: now,
              exitCode: 0,
              durationMs: 120,
            };
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    messages: {
                      ...prev.messages,
                      [activeThread.id]: [...(prev.messages[activeThread.id] ?? []), userMsg, botMsg],
                    },
                  }
                : prev,
            );
            return;
          }
          await api.sendPrompt(activeThread.id, prompt, providerId);
        }}
        onStop={async () => {
          if (!activeThread || demoMode) return;
          await api.stopThread(activeThread.id);
        }}
        onChangeProvider={(providerId: ProviderId) => {
          if (!activeThread) return;
          if (demoMode) {
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    threads: prev.threads.map((t) =>
                      t.id === activeThread.id ? { ...t, providerId } : t,
                    ),
                  }
                : prev,
            );
            return;
          }
          void api.updateThread(activeThread.id, { providerId });
        }}
        onRestoreCheckpoint={async (cpId, filesOnly) => {
          if (!activeThread || demoMode) return;
          await api.restoreCheckpoint(activeThread.id, cpId, filesOnly);
          setDiffRefresh((n) => n + 1);
        }}
        onDecideApproval={async (approvalId, approved) => {
          if (demoMode) return;
          await api.decideApproval(approvalId, approved);
        }}
      />

      {rightPanelOpen && (
        <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-zinc-200 bg-white dark:border-zinc-800/80 dark:bg-zinc-950">
          <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-zinc-200 px-1.5 dark:border-zinc-800/80">
            {(
              [
                { id: 'diff', label: 'Diff', icon: GitCompareArrows },
                { id: 'files', label: 'Files', icon: FileCode2 },
                { id: 'terminal', label: 'Shell', icon: TerminalSquare },
                { id: 'preview', label: 'Web', icon: Globe },
                { id: 'workflows', label: 'Flows', icon: WorkflowIcon },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = rightTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setRightTab(tab.id)}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-zinc-200/80 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="min-h-0 flex-1">
            {rightTab === 'diff' && (
              <DiffPanel cwd={activeCwd} refreshSignal={diffRefresh} demoMode={demoMode} />
            )}
            {rightTab === 'files' && <FilesPanel cwd={activeCwd} />}
            {rightTab === 'terminal' && (
              <TerminalPanel
                sessionId={termSessionId}
                cwd={activeCwd}
                chunks={termLogs[termSessionId] ?? []}
                running={Boolean(termRunning[termSessionId])}
                onClear={() => setTermLogs((prev) => ({ ...prev, [termSessionId]: [] }))}
                onStarted={() => setTermRunning((prev) => ({ ...prev, [termSessionId]: true }))}
              />
            )}
            {rightTab === 'preview' && <PreviewPanel />}
            {rightTab === 'workflows' && (
              <WorkflowsPanel
                projectId={activeProject?.id ?? ''}
                cwd={activeCwd}
                providers={snapshot.providers}
                workflows={snapshot.workflows}
                demoMode={demoMode}
                onCreate={async (payload) => {
                  await api.createWorkflow(payload);
                }}
                onCancel={async (id) => {
                  await api.cancelWorkflow(id);
                }}
                onApprove={async (id, approved) => {
                  await api.approveWorkflow(id, approved);
                }}
                onRetry={async (id) => {
                  await api.retryWorkflow(id);
                }}
              />
            )}
          </div>
        </aside>
      )}

      {newThreadProjectId !== null && (
        <NewThreadModal
          projects={snapshot.projects}
          providers={snapshot.providers}
          initialProjectId={newThreadProjectId || undefined}
          defaultProvider={snapshot.settings.defaultProvider}
          onClose={() => setNewThreadProjectId(null)}
          onCreate={async (payload) => {
            if (demoMode) return;
            const res = await api.createThread(payload);
            setActiveThreadId(res.thread.id);
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          version={snapshot.version}
          platform={snapshot.platform}
          lanUrls={snapshot.lanUrls}
          storage={snapshot.storage}
          settings={snapshot.settings}
          providers={snapshot.providers}
          user={user}
          demoMode={demoMode}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onRescanProviders={async () => {
            if (demoMode) return;
            const res = await api.rescanProviders();
            setSnapshot((prev) => (prev ? { ...prev, providers: res.providers } : prev));
          }}
          onLogout={() => void handleLogout()}
        />
      )}

      {downloadsOpen && (
        <DownloadsModal
          onClose={() => setDownloadsOpen(false)}
          installPrompt={installPrompt}
          onInstallPwa={handleInstallPwa}
        />
      )}
    </div>
  );
}
