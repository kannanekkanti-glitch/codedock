import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';
import type { ProviderId, ProviderStatus, Workflow } from '../types';

interface WorkflowsPanelProps {
  projectId: string;
  cwd: string;
  providers: ProviderStatus[];
  workflows: Workflow[];
  demoMode?: boolean;
  onCreate: (payload: {
    projectId: string;
    cwd: string;
    title?: string;
    goal: string;
    planProvider: ProviderId;
    codeProvider: ProviderId;
    testProvider: ProviderId;
  }) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onApprove: (id: string, approved: boolean) => Promise<void>;
  onRetry: (id: string) => Promise<void>;
}

const STEP_BADGE: Record<string, string> = {
  pending: 'bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
  running: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  waiting_approval: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  completed: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  failed: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  cancelled: 'bg-zinc-500/15 text-zinc-500',
};

export function WorkflowsPanel({
  projectId,
  cwd,
  providers,
  workflows,
  demoMode,
  onCreate,
  onCancel,
  onApprove,
  onRetry,
}: WorkflowsPanelProps) {
  const installed = providers.filter((p) => p.installed);
  const fallback = installed[0]?.id ?? 'local-shell';

  const [goal, setGoal] = useState('');
  const [planProvider, setPlanProvider] = useState<ProviderId>(fallback);
  const [codeProvider, setCodeProvider] = useState<ProviderId>(fallback);
  const [testProvider, setTestProvider] = useState<ProviderId>(fallback);
  const [creating, setCreating] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim() || demoMode) return;
    setCreating(true);
    try {
      await onCreate({
        projectId,
        cwd,
        goal: goal.trim(),
        planProvider,
        codeProvider,
        testProvider,
      });
      setGoal('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <form onSubmit={handleSubmit} className="space-y-2 border-b border-zinc-200 p-3 dark:border-zinc-800/80">
        <div className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
          Multi-agent workflow (Plan → Code → Test → Approve)
        </div>
        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Describe a goal for Agent A (plan), Agent B (code), Agent C (test)…"
          className="w-full resize-none rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700"
        />
        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <label className="space-y-0.5">
            <span className="text-zinc-500">1. Plan</span>
            <select
              value={planProvider}
              onChange={(e) => setPlanProvider(e.target.value as ProviderId)}
              className="w-full rounded border border-zinc-300 bg-white px-1 py-1 text-[10px] dark:border-zinc-700 dark:bg-zinc-900"
            >
              {installed.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-0.5">
            <span className="text-zinc-500">2. Code</span>
            <select
              value={codeProvider}
              onChange={(e) => setCodeProvider(e.target.value as ProviderId)}
              className="w-full rounded border border-zinc-300 bg-white px-1 py-1 text-[10px] dark:border-zinc-700 dark:bg-zinc-900"
            >
              {installed.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-0.5">
            <span className="text-zinc-500">3. Test</span>
            <select
              value={testProvider}
              onChange={(e) => setTestProvider(e.target.value as ProviderId)}
              className="w-full rounded border border-zinc-300 bg-white px-1 py-1 text-[10px] dark:border-zinc-700 dark:bg-zinc-900"
            >
              {installed.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={!goal.trim() || creating || demoMode}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
        >
          <Play className="h-3 w-3" />
          {demoMode ? 'Available in local app' : creating ? 'Starting…' : 'Run workflow'}
        </button>
      </form>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {workflows.length === 0 ? (
          <p className="py-6 text-center text-[11px] text-zinc-500">
            No durable workflows yet. Each step is saved in SQLite with retry, cancel, and final approval.
          </p>
        ) : (
          workflows.map((wf) => (
            <div
              key={wf.id}
              className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                    {wf.title}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[10px] text-zinc-500">{wf.goal}</div>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase ${STEP_BADGE[wf.status] ?? ''}`}>
                  {wf.status.replace('_', ' ')}
                </span>
              </div>

              <div className="mt-2.5 space-y-1.5">
                {wf.steps.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {s.status === 'running' ? (
                          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-500" />
                        ) : s.status === 'completed' ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                        ) : s.status === 'failed' ? (
                          <XCircle className="h-3 w-3 shrink-0 text-rose-500" />
                        ) : s.status === 'waiting_approval' ? (
                          <ShieldCheck className="h-3 w-3 shrink-0 text-indigo-500" />
                        ) : (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-400" />
                        )}
                        <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                          {s.orderIndex + 1}. {s.title}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[9px] text-zinc-500">
                        {s.role === 'approve' ? 'user' : s.providerId}
                        {s.attempts > 0 ? ` · #${s.attempts}` : ''}
                      </span>
                    </div>
                    {s.error && (
                      <div className="mt-1 text-[10px] text-rose-500">{s.error}</div>
                    )}
                    {s.output && s.role !== 'approve' && (
                      <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-zinc-100 p-1.5 font-mono text-[10px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                        {s.output.slice(-600)}
                      </pre>
                    )}
                    {s.status === 'waiting_approval' && (
                      <div className="mt-2 flex gap-1.5">
                        <button
                          onClick={() => void onApprove(wf.id, true)}
                          className="flex-1 rounded bg-emerald-600 py-1 text-[10px] font-medium text-white hover:bg-emerald-500"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => void onApprove(wf.id, false)}
                          className="flex-1 rounded bg-rose-600/80 py-1 text-[10px] font-medium text-white hover:bg-rose-600"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-2 flex gap-1.5">
                {(wf.status === 'running' || wf.status === 'pending') && (
                  <button
                    onClick={() => void onCancel(wf.id)}
                    className="inline-flex items-center gap-1 rounded border border-zinc-300 px-2 py-1 text-[10px] text-rose-500 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    Cancel
                  </button>
                )}
                {(wf.status === 'failed' || wf.status === 'cancelled') && (
                  <button
                    onClick={() => void onRetry(wf.id)}
                    className="inline-flex items-center gap-1 rounded border border-zinc-300 px-2 py-1 text-[10px] text-indigo-500 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Retry failed step
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
