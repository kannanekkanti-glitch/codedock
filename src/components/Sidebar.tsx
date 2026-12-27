import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderGit2,
  FolderOpen,
  GitBranch,
  LogOut,
  MessageSquarePlus,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthUser, Project, ProviderStatus, Thread } from '../types';

interface SidebarProps {
  projects: Project[];
  threads: Thread[];
  providers: ProviderStatus[];
  activeThreadId: string | null;
  connected: boolean;
  demoMode?: boolean;
  user: AuthUser;
  onSelectThread: (threadId: string) => void;
  onOpenNewThread: (projectId?: string) => void;
  onAddProject: (path: string) => Promise<void>;
  onDeleteProject: (projectId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onOpenSettings: () => void;
  onOpenDownloads: () => void;
  onLogout: () => void;
}

export function Sidebar({
  projects,
  threads,
  providers,
  activeThreadId,
  connected,
  demoMode,
  user,
  onSelectThread,
  onOpenNewThread,
  onAddProject,
  onDeleteProject,
  onDeleteThread,
  onOpenSettings,
  onOpenDownloads,
  onLogout,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [addingProject, setAddingProject] = useState(false);
  const [projectPath, setProjectPath] = useState('');
  const [projectError, setProjectError] = useState('');

  const handleSubmitProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setProjectError('');
    try {
      await onAddProject(projectPath);
      setProjectPath('');
      setAddingProject(false);
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'Failed to add folder');
    }
  };

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800/80 dark:bg-zinc-950">
      {/* Brand header */}
      <div className="flex h-12 items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800/80">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 to-violet-600 text-[11px] font-bold text-white shadow-sm">
            CD
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            CodeDock
          </span>
        </div>
        <button
          onClick={() => onOpenNewThread()}
          title="New thread"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <MessageSquarePlus className="h-4 w-4" />
        </button>
      </div>

      {/* Primary action */}
      <div className="p-2.5">
        <button
          onClick={() => onOpenNewThread()}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
          New thread
        </button>
      </div>

      {/* Projects & threads */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-1 flex items-center justify-between px-1.5 py-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Projects
          </span>
          <button
            onClick={async () => {
              const bridge = (window as unknown as { codedock?: { selectProjectFolder?: () => Promise<string | null> } }).codedock;
              if (bridge?.selectProjectFolder) {
                const selected = await bridge.selectProjectFolder();
                if (selected) {
                  await onAddProject(selected);
                  return;
                }
              }
              setAddingProject((v) => !v);
              setProjectError('');
            }}
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            title="Add project folder"
          >
            {addingProject ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          </button>
        </div>

        {addingProject && (
          <form onSubmit={handleSubmitProject} className="mb-2 space-y-1.5 rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
            <input
              autoFocus
              value={projectPath}
              onChange={(e) => setProjectPath(e.target.value)}
              placeholder="C:\path\to\project"
              className="w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700"
            />
            {projectError && <p className="text-[11px] text-rose-500">{projectError}</p>}
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setAddingProject(false)}
                className="rounded px-2 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-500"
              >
                Add
              </button>
            </div>
          </form>
        )}

        <div className="space-y-1">
          {projects.map((project) => {
            const projectThreads = threads.filter((t) => t.projectId === project.id);
            const isCollapsed = collapsed[project.id];
            return (
              <div key={project.id} className="group/proj">
                <div className="flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-zinc-200/60 dark:hover:bg-zinc-900">
                  <button
                    onClick={() => setCollapsed((prev) => ({ ...prev, [project.id]: !prev[project.id] }))}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    )}
                    {project.isGitRepo ? (
                      <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    )}
                    <span className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      {project.name}
                    </span>
                  </button>
                  <button
                    onClick={() => onOpenNewThread(project.id)}
                    title="New thread in project"
                    className="hidden rounded p-0.5 text-zinc-400 hover:text-zinc-900 group-hover/proj:block dark:hover:text-zinc-100"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  {projects.length > 1 && (
                    <button
                      onClick={() => onDeleteProject(project.id)}
                      title="Remove project"
                      className="hidden rounded p-0.5 text-zinc-400 hover:text-rose-500 group-hover/proj:block"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="ml-3 mt-0.5 space-y-0.5 border-l border-zinc-200 pl-2 dark:border-zinc-800/80">
                    {projectThreads.length === 0 && (
                      <p className="px-2 py-1 text-[11px] text-zinc-500">No threads yet</p>
                    )}
                    {projectThreads.map((thread) => {
                      const active = thread.id === activeThreadId;
                      const provider = providers.find((p) => p.id === thread.providerId);
                      return (
                        <div
                          key={thread.id}
                          onClick={() => onSelectThread(thread.id)}
                          className={`group/thread flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition-colors ${
                            active
                              ? 'bg-indigo-500/12 text-zinc-950 dark:bg-indigo-500/15 dark:text-zinc-50'
                              : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              thread.status === 'running'
                                ? 'bg-amber-400'
                                : thread.status === 'error'
                                  ? 'bg-rose-500'
                                  : active
                                    ? 'bg-indigo-500'
                                    : 'bg-zinc-400/50'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium leading-tight">
                              {thread.title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                              <span className="truncate">{provider?.name ?? thread.providerId}</span>
                              {thread.useWorktree && (
                                <span className="inline-flex items-center gap-0.5 text-indigo-500 dark:text-indigo-400">
                                  <GitBranch className="h-2.5 w-2.5" />
                                  wt
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteThread(thread.id);
                            }}
                            title="Delete thread"
                            className="hidden rounded p-0.5 text-zinc-400 hover:text-rose-500 group-hover/thread:block"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Account & Status Footer */}
      <div className="border-t border-zinc-200 px-2.5 py-2 dark:border-zinc-800/80">
        <div className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-900">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-semibold text-white">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                {user.name}
              </div>
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected ? 'bg-emerald-500' : demoMode ? 'bg-indigo-500' : 'bg-rose-500'
                  }`}
                />
                <span className="truncate">
                  {connected ? 'Live' : demoMode ? 'Cloud preview' : 'Reconnecting'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              onClick={onOpenDownloads}
              title="Download Windows, Mac, Linux & Android apps"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onOpenSettings}
              title="Settings"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onLogout}
              title="Sign out"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200 hover:text-rose-500 dark:hover:bg-zinc-800"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
