import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  History,
  Loader2,
  Mic,
  MicOff,
  PanelRight,
  RotateCcw,
  SendHorizontal,
  ShieldAlert,
  Square,
  TerminalSquare,
  Wrench,
  AlertCircle,
} from 'lucide-react';
import type { ApprovalRequest, ProviderId, ProviderStatus, Thread, ThreadMessage } from '../types';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface ChatPanelProps {
  thread: Thread | null;
  messages: ThreadMessage[];
  approvals: ApprovalRequest[];
  providers: ProviderStatus[];
  projectName?: string;
  rightPanelOpen: boolean;
  onToggleRightPanel: () => void;
  onSend: (prompt: string, providerId: ProviderId) => Promise<void>;
  onStop: () => Promise<void>;
  onChangeProvider: (providerId: ProviderId) => void;
  onRestoreCheckpoint: (checkpointId: string, filesOnly?: boolean) => Promise<void>;
  onDecideApproval: (approvalId: string, approved: boolean) => Promise<void>;
}

export function ChatPanel({
  thread,
  messages,
  approvals,
  providers,
  projectName,
  rightPanelOpen,
  onToggleRightPanel,
  onSend,
  onStop,
  onChangeProvider,
  onRestoreCheckpoint,
  onDecideApproval,
}: ChatPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [showCheckpoints, setShowCheckpoints] = useState(false);
  const [listening, setListening] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, messages[messages.length - 1]?.content]);

  const toggleVoice = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;
    if (!SpeechRec) {
      setStatusNote('Voice input is not supported in this browser.');
      setTimeout(() => setStatusNote(null), 2500);
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (event) => {
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        parts.push(event.results[i][0].transcript);
      }
      setPrompt((prev) => (prev ? `${prev} ${parts.join(' ')}` : parts.join(' ')));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  if (!thread) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-white p-8 text-center dark:bg-[#0d0d10]">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-500">
          <TerminalSquare className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Select or create a thread
        </h2>
        <p className="mt-1 max-w-xs text-xs text-zinc-500">
          Run multiple coding agents side by side, review diffs per turn, and keep worktrees isolated.
        </p>
      </div>
    );
  }

  const handleSubmit = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || thread.status === 'running') return;
    setPrompt('');
    try {
      await onSend(trimmed, thread.providerId);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Failed to send prompt');
      setTimeout(() => setStatusNote(null), 3000);
    }
  };

  const activeProvider = providers.find((p) => p.id === thread.providerId);

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[#0d0d10]">
      {/* Thread header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-800/80">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {thread.title}
          </h1>
          {projectName && (
            <span className="hidden rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 sm:inline dark:bg-zinc-800 dark:text-zinc-400">
              {projectName}
            </span>
          )}
          {thread.useWorktree && thread.worktreeBranch && (
            <span className="inline-flex items-center gap-1 rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-400">
              <GitBranch className="h-3 w-3" />
              {thread.worktreeBranch}
            </span>
          )}
          {thread.startupPhase && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {thread.startupPhase === 'launch' ? 'Starting…' : thread.startupPhase === 'connecting' ? 'Connecting…' : 'Ready'}
            </span>
          )}
        </div>

        <div className="relative flex items-center gap-1.5">
          <button
            onClick={() => setShowCheckpoints((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            <History className="h-3.5 w-3.5" />
            <span>{thread.checkpoints.length}</span>
          </button>

          <button
            onClick={onToggleRightPanel}
            title={rightPanelOpen ? 'Hide tools panel' : 'Show tools panel'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              rightPanelOpen
                ? 'bg-zinc-200/80 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900'
            }`}
          >
            <PanelRight className="h-4 w-4" />
          </button>

          {showCheckpoints && (
            <div className="absolute right-0 top-9 z-30 w-72 rounded-xl border border-zinc-200 bg-white p-2 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
              <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                  Checkpoints
                </span>
                <span className="text-[10px] text-zinc-500">Hidden Git refs</span>
              </div>
              {thread.checkpoints.length === 0 ? (
                <p className="px-2 py-3 text-center text-[11px] text-zinc-500">
                  Checkpoints are captured automatically after turns inside Git repos.
                </p>
              ) : (
                <div className="max-h-64 space-y-1 overflow-y-auto">
                  {thread.checkpoints.map((cp) => (
                    <div
                      key={cp.id}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                          {cp.label}
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {cp.filesChanged} changed · {new Date(cp.createdAt).toLocaleTimeString()}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          try {
                            await onRestoreCheckpoint(cp.id, false);
                            setShowCheckpoints(false);
                            setStatusNote('Restored workspace to checkpoint.');
                            setTimeout(() => setStatusNote(null), 2500);
                          } catch (err) {
                            const message = err instanceof Error ? err.message : 'Restore failed';
                            if (window.confirm(`${message}\n\nRestore snapshot files only?`)) {
                              await onRestoreCheckpoint(cp.id, true);
                              setShowCheckpoints(false);
                              setStatusNote('Restored snapshot files only.');
                              setTimeout(() => setStatusNote(null), 2500);
                            }
                          }
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px] font-medium text-zinc-800 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto max-w-3xl space-y-4">
          {messages.length === 0 && (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-6 text-center dark:border-zinc-800 dark:bg-zinc-900/40">
              <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Start a turn with {activeProvider?.name ?? thread.providerId}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Working directory: <code className="font-mono">{thread.cwd}</code>
              </p>
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'system') {
              return (
                <div
                  key={msg.id}
                  className="rounded-lg border border-indigo-500/20 bg-indigo-500/8 px-3.5 py-2.5 text-xs leading-relaxed text-indigo-800 dark:text-indigo-200"
                >
                  {msg.content}
                </div>
              );
            }

            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-zinc-900 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950">
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className="rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800/80 dark:bg-zinc-900/60"
              >
                <div className="flex items-center justify-between border-b border-zinc-200/80 px-3 py-1.5 text-[10px] text-zinc-500 dark:border-zinc-800/70">
                  <div className="flex items-center gap-1.5 font-medium">
                    {msg.streaming ? (
                      <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                    ) : msg.error ? (
                      <AlertCircle className="h-3 w-3 text-rose-500" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                    )}
                    <span>{providers.find((p) => p.id === msg.providerId)?.name ?? msg.providerId}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    {msg.errorKind && (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-rose-500">
                        {msg.errorKind.replace('_', ' ')}
                      </span>
                    )}
                    {typeof msg.durationMs === 'number' && (
                      <span>{(msg.durationMs / 1000).toFixed(1)}s</span>
                    )}
                    {typeof msg.exitCode === 'number' && (
                      <span className={msg.exitCode === 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        exit {msg.exitCode}
                      </span>
                    )}
                  </div>
                </div>
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="space-y-1 border-b border-zinc-200/70 px-3 py-2 dark:border-zinc-800/70">
                    {msg.toolCalls.map((tc) => (
                      <div
                        key={tc.id}
                        className="flex items-center justify-between gap-2 rounded bg-zinc-200/60 px-2 py-1 text-[10px] dark:bg-zinc-950"
                      >
                        <div className="flex min-w-0 items-center gap-1.5 font-mono text-zinc-700 dark:text-zinc-300">
                          <Wrench className="h-3 w-3 shrink-0 text-indigo-500" />
                          <span className="truncate font-semibold">{tc.name}</span>
                          {tc.input && <span className="truncate text-zinc-500">{tc.input}</span>}
                        </div>
                        <span
                          className={`shrink-0 text-[9px] font-semibold uppercase ${
                            tc.status === 'running'
                              ? 'text-amber-500'
                              : tc.status === 'failed'
                                ? 'text-rose-500'
                                : 'text-emerald-500'
                          }`}
                        >
                          {tc.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words px-3.5 py-3 font-mono text-[12px] leading-relaxed text-zinc-800 dark:text-zinc-200">
                  {msg.content || (msg.streaming ? 'Running…' : '')}
                </pre>
              </div>
            );
          })}

          {/* Pending Approvals */}
          {approvals
            .filter((a) => a.status === 'pending' && (!a.threadId || a.threadId === thread.id))
            .map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs"
              >
                <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{a.title}</span>
                </div>
                <p className="mt-1 text-[11px] text-amber-700/90 dark:text-amber-200/90">{a.detail}</p>
                <pre className="mt-2 overflow-x-auto rounded bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100">
                  {a.command}
                </pre>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => void onDecideApproval(a.id, true)}
                    className="rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                  >
                    Allow once
                  </button>
                  <button
                    onClick={() => void onDecideApproval(a.id, false)}
                    className="rounded-md bg-rose-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800/80 dark:bg-[#0d0d10]">
        <div className="mx-auto max-w-3xl">
          {statusNote && (
            <div className="mb-2 rounded-md bg-zinc-100 px-2.5 py-1 text-[11px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              {statusNote}
            </div>
          )}
          <div className="rounded-xl border border-zinc-300 bg-zinc-50 p-2 shadow-xs focus-within:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                thread.providerId === 'local-shell'
                  ? 'Run a command in this project (e.g. git status, dir, ls)…'
                  : `Ask ${activeProvider?.name ?? 'agent'} to inspect or change code…`
              }
              className="w-full resize-none bg-transparent px-1.5 py-1 text-xs text-zinc-900 placeholder:text-zinc-500 focus:outline-none dark:text-zinc-100"
            />
            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={thread.providerId}
                  onChange={(e) => onChangeProvider(e.target.value as ProviderId)}
                  className="shrink-0 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 outline-none hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.installed}>
                      {p.name}
                      {p.installed ? (p.builtIn ? ' (built-in)' : ' ✓') : ' (not installed)'}
                    </option>
                  ))}
                </select>
                <span className="hidden whitespace-nowrap text-[10px] text-zinc-400 xl:inline">
                  Enter to run · Shift+Enter newline
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleVoice}
                  title={listening ? 'Stop voice input' : 'Voice input'}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                    listening
                      ? 'bg-rose-500 text-white'
                      : 'text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                </button>

                {thread.status === 'running' ? (
                  <button
                    type="button"
                    onClick={() => void onStop()}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-rose-600 px-2.5 text-[11px] font-medium text-white hover:bg-rose-500"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!prompt.trim()}
                    onClick={() => void handleSubmit()}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SendHorizontal className="h-3 w-3" />
                    Run
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
