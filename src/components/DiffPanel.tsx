import { useCallback, useEffect, useState } from 'react';
import { GitBranch, GitCommitHorizontal, RefreshCw, Undo2 } from 'lucide-react';
import { api } from '../api';
import { DEMO_DIFF, DEMO_GIT_STATUS } from '../demo';
import type { GitStatusSummary } from '../types';

interface DiffPanelProps {
  cwd: string;
  refreshSignal: number;
  demoMode?: boolean;
}

const STATUS_BADGE: Record<string, string> = {
  M: 'text-amber-500 bg-amber-500/10',
  A: 'text-emerald-500 bg-emerald-500/10',
  D: 'text-rose-500 bg-rose-500/10',
  R: 'text-sky-500 bg-sky-500/10',
  '?': 'text-indigo-500 bg-indigo-500/10',
  U: 'text-rose-500 bg-rose-500/10',
};

export function DiffPanel({ cwd, refreshSignal, demoMode }: DiffPanelProps) {
  const [status, setStatus] = useState<GitStatusSummary | null>(demoMode ? DEMO_GIT_STATUS : null);
  const [selectedFile, setSelectedFile] = useState<string | null>(demoMode ? DEMO_GIT_STATUS.files[0].path : null);
  const [diff, setDiff] = useState(demoMode ? DEMO_DIFF : '');
  const [commitMsg, setCommitMsg] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (demoMode) {
      setStatus(DEMO_GIT_STATUS);
      setDiff(DEMO_DIFF);
      return;
    }
    if (!cwd) return;
    setLoading(true);
    try {
      const next = await api.getGitStatus(cwd);
      setStatus(next);
      const target =
        selectedFile && next.files.some((f) => f.path === selectedFile)
          ? selectedFile
          : next.files[0]?.path ?? null;
      setSelectedFile(target);
      if (next.isGitRepo) {
        const d = await api.getGitDiff(cwd, target ?? undefined);
        setDiff(d.diff);
      } else {
        setDiff('');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Git error');
    } finally {
      setLoading(false);
    }
  }, [cwd, selectedFile]);

  useEffect(() => {
    void load();
  }, [cwd, refreshSignal]);

  const selectFile = async (filePath: string) => {
    setSelectedFile(filePath);
    const d = await api.getGitDiff(cwd, filePath);
    setDiff(d.diff);
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitMsg.trim()) return;
    try {
      const res = await api.commitAll(cwd, commitMsg);
      setCommitMsg('');
      setNotice(`Committed ${res.hash}`);
      setTimeout(() => setNotice(null), 2500);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Commit failed');
    }
  };

  const handleRevert = async (filePath: string) => {
    try {
      await api.revertFile(cwd, filePath);
      setNotice(`Reverted ${filePath}`);
      setTimeout(() => setNotice(null), 2500);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Revert failed');
    }
  };

  if (!status?.isGitRepo) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <GitBranch className="h-6 w-6 text-zinc-400" />
        <p className="mt-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Not a Git repository
        </p>
        <p className="mt-1 text-[11px] text-zinc-500">
          Initialize Git in <code className="font-mono">{cwd}</code> to review diffs, create worktrees, and commit changes.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Branch summary */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 text-[11px] dark:border-zinc-800/80">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 font-mono font-medium text-zinc-900 dark:text-zinc-100">
            <GitBranch className="h-3.5 w-3.5 text-indigo-500" />
            {status.branch}
          </span>
          <span className="text-emerald-500">+{status.totalAdditions}</span>
          <span className="text-rose-500">-{status.totalDeletions}</span>
        </div>
        <button
          onClick={() => void load()}
          title="Refresh git status"
          className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Commit bar */}
      <form onSubmit={handleCommit} className="border-b border-zinc-200 p-2.5 dark:border-zinc-800/80">
        <div className="flex gap-1.5">
          <input
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            placeholder="Commit message…"
            className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700"
          />
          <button
            type="submit"
            disabled={!commitMsg.trim() || status.files.length === 0}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            Commit
          </button>
        </div>
        {notice && <p className="mt-1.5 text-[11px] text-indigo-500">{notice}</p>}
      </form>

      {/* Changed files list */}
      <div className="max-h-44 shrink-0 overflow-y-auto border-b border-zinc-200 p-1.5 dark:border-zinc-800/80">
        {status.files.length === 0 ? (
          <p className="px-2 py-3 text-center text-[11px] text-zinc-500">Working tree clean.</p>
        ) : (
          status.files.map((file) => {
            const active = selectedFile === file.path;
            return (
              <div
                key={file.path}
                onClick={() => void selectFile(file.path)}
                className={`group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[11px] ${
                  active
                    ? 'bg-indigo-500/12 text-zinc-950 dark:text-zinc-50'
                    : 'text-zinc-600 hover:bg-zinc-200/50 dark:text-zinc-400 dark:hover:bg-zinc-900'
                }`}
              >
                <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold ${STATUS_BADGE[file.status] ?? ''}`}>
                  {file.status}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
                <span className="text-[10px] text-emerald-500">+{file.additions}</span>
                <span className="text-[10px] text-rose-500">-{file.deletions}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleRevert(file.path);
                  }}
                  title="Revert file"
                  className="hidden rounded p-0.5 text-zinc-400 hover:text-rose-500 group-hover:block"
                >
                  <Undo2 className="h-3 w-3" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Unified diff view */}
      <div className="flex-1 overflow-auto bg-zinc-50 font-mono text-[11px] leading-5 dark:bg-zinc-950">
        {diff ? (
          diff.split(/\r?\n/).map((line, i) => {
            let cls = 'px-3 text-zinc-700 dark:text-zinc-300';
            if (line.startsWith('+') && !line.startsWith('+++')) {
              cls = 'bg-emerald-500/12 px-3 text-emerald-700 dark:text-emerald-300';
            } else if (line.startsWith('-') && !line.startsWith('---')) {
              cls = 'bg-rose-500/12 px-3 text-rose-700 dark:text-rose-300';
            } else if (line.startsWith('@@')) {
              cls = 'bg-indigo-500/10 px-3 text-indigo-600 dark:text-indigo-400';
            } else if (line.startsWith('diff --git')) {
              cls = 'mt-1 border-t border-zinc-200 px-3 py-1 font-semibold text-zinc-900 dark:border-zinc-800 dark:text-zinc-100';
            }
            return (
              <div key={i} className={`whitespace-pre ${cls}`}>
                {line || ' '}
              </div>
            );
          })
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center font-sans text-[11px] text-zinc-500">
            Select a changed file to view its unified diff.
          </div>
        )}
      </div>
    </div>
  );
}
