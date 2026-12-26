import { useEffect, useState } from 'react';
import { FileCode2, GitCompareArrows, Globe, TerminalSquare } from 'lucide-react';
import { api, connectEvents } from './api';
import { DEMO_SNAPSHOT } from './demo';
import { Sidebar } from './components/Sidebar';
import { ChatPanel } from './components/ChatPanel';
import { DiffPanel } from './components/DiffPanel';
import { FilesPanel } from './components/FilesPanel';
import { TerminalPanel, type TerminalChunk } from './components/TerminalPanel';
import { PreviewPanel } from './components/PreviewPanel';
import { SettingsModal } from './components/SettingsModal';
import { NewThreadModal } from './components/NewThreadModal';
import type {
  AppSettings,
  AppSnapshot,
  ProviderId,
  ServerEvent,
  ThreadMessage,
} from './types';

type RightTab = 'diff' | 'files' | 'terminal' | 'preview';

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('diff');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newThreadProjectId, setNewThreadProjectId] = useState<string | undefined | null>(null);
  const [diffRefresh, setDiffRefresh] = useState(0);
  const [termLogs, setTermLogs] = useState<Record<string, TerminalChunk[]>>({});
  const [termRunning, setTermRunning] = useState<Record<string, boolean>>({});
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token');
    if (token) window.localStorage.setItem('codedock_token', token);
  }, []);

  useEffect(() => {
    const theme = snapshot?.settings.theme ?? 'dark';
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [snapshot?.settings.theme]);

  useEffect(() => {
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
        setDemoMode(false);
        setSnapshot(data);
        setActiveThreadId((prev) => prev ?? data.threads[0]?.id ?? null);
      })
      .catch(() => {
        // When hosted on Vercel without a local Node backend, show interactive Cloud Preview.
        setDemoMode(true);
        setSnapshot(DEMO_SNAPSHOT);
        setActiveThreadId(DEMO_SNAPSHOT.threads[0].id);
      });

    return disconnect;
  }, []);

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
        onSelectThread={setActiveThreadId}
        onOpenNewThread={(pid) => setNewThreadProjectId(pid ?? snapshot.projects[0]?.id ?? '')}
        onAddProject={async (folderPath) => {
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
        onDeleteProject={(id) => void api.deleteProject(id)}
        onDeleteThread={(id) => void api.deleteThread(id)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <ChatPanel
        thread={activeThread}
        messages={activeMessages}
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
              content: `[Cloud Preview] Received prompt for ${providerId}:\n> ${prompt}\n\nTo execute this against real local files & CLIs (Claude Code, Gemini CLI, Codex, Antigravity), run CodeDock locally with \`npm start\`.`,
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
          if (!activeThread) return;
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
        onRestoreCheckpoint={async (cpId) => {
          if (!activeThread) return;
          await api.restoreCheckpoint(activeThread.id, cpId);
          setDiffRefresh((n) => n + 1);
        }}
      />

      {rightPanelOpen && (
        <aside className="flex h-full w-[400px] shrink-0 flex-col border-l border-zinc-200 bg-white dark:border-zinc-800/80 dark:bg-zinc-950">
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-zinc-200 px-2 dark:border-zinc-800/80">
            {(
              [
                { id: 'diff', label: 'Diff', icon: GitCompareArrows },
                { id: 'files', label: 'Files', icon: FileCode2 },
                { id: 'terminal', label: 'Terminal', icon: TerminalSquare },
                { id: 'preview', label: 'Preview', icon: Globe },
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
            {rightTab === 'diff' && <DiffPanel cwd={activeCwd} refreshSignal={diffRefresh} demoMode={demoMode} />}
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
          settings={snapshot.settings}
          providers={snapshot.providers}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onRescanProviders={async () => {
            const res = await api.rescanProviders();
            setSnapshot((prev) => (prev ? { ...prev, providers: res.providers } : prev));
          }}
        />
      )}
    </div>
  );
}
