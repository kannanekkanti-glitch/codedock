import { useState } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { Project, ProviderId, ProviderStatus } from '../types';

interface NewThreadModalProps {
  projects: Project[];
  providers: ProviderStatus[];
  initialProjectId?: string;
  defaultProvider: ProviderId;
  onClose: () => void;
  onCreate: (payload: {
    projectId: string;
    providerId: ProviderId;
    title?: string;
    useWorktree?: boolean;
  }) => Promise<void>;
}

export function NewThreadModal({
  projects,
  providers,
  initialProjectId,
  defaultProvider,
  onClose,
  onCreate,
}: NewThreadModalProps) {
  const [projectId, setProjectId] = useState(initialProjectId ?? projects[0]?.id ?? '');
  const [providerId, setProviderId] = useState<ProviderId>(defaultProvider);
  const [title, setTitle] = useState('');
  const [useWorktree, setUseWorktree] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedProject = projects.find((p) => p.id === projectId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onCreate({
        projectId,
        providerId,
        title: title.trim() || undefined,
        useWorktree: Boolean(useWorktree && selectedProject?.isGitRepo),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create thread');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">New thread</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">Project</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-transparent px-2.5 py-1.5 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.path}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">Agent provider</label>
            <select
              value={providerId}
              onChange={(e) => setProviderId(e.target.value as ProviderId)}
              className="w-full rounded-lg border border-zinc-300 bg-transparent px-2.5 py-1.5 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id} disabled={!p.installed}>
                  {p.name}
                  {p.installed ? (p.builtIn ? ' (built-in)' : ' ✓') : ' (not installed)'}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              Title <span className="font-normal text-zinc-500">(optional)</span>
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Refactor auth middleware"
              className="w-full rounded-lg border border-zinc-300 bg-transparent px-2.5 py-1.5 outline-none focus:border-indigo-500 dark:border-zinc-700"
            />
          </div>

          <label
            className={`flex items-start gap-2.5 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800 ${
              selectedProject?.isGitRepo ? 'cursor-pointer' : 'opacity-50'
            }`}
          >
            <input
              type="checkbox"
              disabled={!selectedProject?.isGitRepo}
              checked={useWorktree}
              onChange={(e) => setUseWorktree(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-indigo-600"
            />
            <div>
              <div className="flex items-center gap-1 font-medium text-zinc-900 dark:text-zinc-100">
                <GitBranch className="h-3.5 w-3.5 text-indigo-500" />
                Run in isolated Git worktree
              </div>
              <div className="text-[11px] text-zinc-500">
                {selectedProject?.isGitRepo
                  ? 'Creates a dedicated branch and folder so parallel agents do not conflict.'
                  : 'Only available for Git repositories.'}
              </div>
            </div>
          </label>

          {error && <p className="text-[11px] text-rose-500">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !projectId}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting ? 'Creating…' : 'Create thread'}
          </button>
        </div>
      </form>
    </div>
  );
}
