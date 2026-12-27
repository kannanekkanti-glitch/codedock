import { useState } from 'react';
import { Check, Copy, LogOut, RefreshCw, X } from 'lucide-react';
import type { AppSettings, AuthUser, ProviderId, ProviderStatus, ServerStorageInfo } from '../types';

interface SettingsModalProps {
  version: string;
  platform: string;
  lanUrls: string[];
  storage?: ServerStorageInfo;
  settings: AppSettings;
  providers: ProviderStatus[];
  user: AuthUser;
  demoMode?: boolean;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings> & { regenerateToken?: boolean }) => Promise<void>;
  onRescanProviders: () => Promise<void>;
  onLogout: () => void;
}

export function SettingsModal({
  version,
  platform,
  lanUrls,
  storage,
  settings,
  providers,
  user,
  demoMode,
  onClose,
  onUpdateSettings,
  onRescanProviders,
  onLogout,
}: SettingsModalProps) {
  const [rescanning, setRescanning] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescanProviders();
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Settings</h2>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 text-xs">
          {/* CodeDock Account */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              CodeDock account
            </h3>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
                  {user.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                    {user.name}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">
                    {user.email} · {demoMode ? 'Cloud Preview account' : 'Local account'}
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-300 px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900"
              >
                <LogOut className="h-3 w-3" />
                Sign out
              </button>
            </div>
          </section>

          {/* General */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              General
            </h3>
            <div className="flex items-center justify-between rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div>
                <div className="font-medium text-zinc-900 dark:text-zinc-100">Theme</div>
                <div className="text-[11px] text-zinc-500">Switch between dark and light UI</div>
              </div>
              <div className="flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-800">
                {(['dark', 'light'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => void onUpdateSettings({ theme: t })}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize ${
                      settings.theme === t
                        ? 'bg-indigo-600 text-white'
                        : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div>
                <div className="font-medium text-zinc-900 dark:text-zinc-100">Default provider</div>
                <div className="text-[11px] text-zinc-500">Used when creating new threads</div>
              </div>
              <select
                value={settings.defaultProvider}
                onChange={(e) => void onUpdateSettings({ defaultProvider: e.target.value as ProviderId })}
                className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-[11px] dark:border-zinc-700 dark:bg-zinc-900"
              >
                {providers.filter((p) => p.installed).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div>
                <div className="font-medium text-zinc-900 dark:text-zinc-100">Auto checkpoints</div>
                <div className="text-[11px] text-zinc-500">
                  Save hidden Git refs after each turn so you can roll back
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoCheckpoints}
                onChange={(e) => void onUpdateSettings({ autoCheckpoints: e.target.checked })}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>
          </section>

          {/* Coding Agent CLIs */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Coding agent CLIs
              </h3>
              <button
                onClick={() => void handleRescan()}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
                Rescan PATH
              </button>
            </div>
            <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {providers.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-900 dark:text-zinc-100">
                      {p.name}{' '}
                      <span className="font-mono text-[10px] font-normal text-zinc-500">
                        ({p.command})
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-zinc-500">
                      {p.installed ? p.path : p.description}
                    </div>
                    {p.capabilities && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {p.capabilities.acpJsonRpc && <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[9px] text-indigo-400">ACP</span>}
                        {p.capabilities.resume && <span className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[9px] text-sky-400">Resume</span>}
                        {p.capabilities.toolCalls && <span className="rounded bg-violet-500/12 px-1.5 py-0.5 text-[9px] text-violet-400">Tools</span>}
                        {p.capabilities.approvals && <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-[9px] text-amber-400">Approvals</span>}
                        {p.capabilities.cancel && <span className="rounded bg-zinc-500/15 px-1.5 py-0.5 text-[9px] text-zinc-400">Stop</span>}
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.installed
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                        : 'bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                    }`}
                  >
                    {p.installed ? (p.builtIn ? 'Built-in' : 'Installed') : 'Missing'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Remote Access */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Remote access
            </h3>
            <div className="space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <label className="flex cursor-pointer items-center justify-between">
                <div>
                  <div className="font-medium text-zinc-900 dark:text-zinc-100">
                    Allow token-authenticated LAN connections
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Start server with <code>HOST=0.0.0.0</code> to accept requests from phones or other PCs
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.allowRemoteAccess}
                  onChange={(e) => void onUpdateSettings({ allowRemoteAccess: e.target.checked })}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>

              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-zinc-100 px-2 py-1 font-mono text-[11px] dark:bg-zinc-900">
                  {settings.remoteToken}
                </code>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(settings.remoteToken);
                    setCopiedToken(true);
                    setTimeout(() => setCopiedToken(false), 1500);
                  }}
                  className="rounded border border-zinc-200 p-1.5 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                  title="Copy token"
                >
                  {copiedToken ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={() => void onUpdateSettings({ regenerateToken: true })}
                  className="rounded border border-zinc-200 px-2 py-1 text-[11px] hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                >
                  Rotate
                </button>
              </div>

              {lanUrls.length > 0 && (
                <div className="space-y-1 text-[11px] text-zinc-500">
                  <div>Detected LAN URLs:</div>
                  {lanUrls.map((u) => (
                    <div key={u} className="font-mono text-zinc-700 dark:text-zinc-300">
                      {u}/?token={settings.remoteToken}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* About */}
          <section className="rounded-lg border border-zinc-200 p-3 text-[11px] text-zinc-500 dark:border-zinc-800">
            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
              CodeDock v{version}
            </div>
            <div className="mt-0.5">
              Platform: <code>{platform}</code> · Clean-room coding-agent desktop & web workspace inspired by K2 Code / T3 Code.
            </div>
            {storage && (
              <div className="mt-1 font-mono text-[10px] text-zinc-400">
                Storage: {storage.engine.toUpperCase()} ({storage.path})
                {(storage.recoveredThreads > 0 || storage.recoveredWorkflows > 0) &&
                  ` · Recovered ${storage.recoveredThreads} thread(s), ${storage.recoveredWorkflows} workflow(s)`}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
