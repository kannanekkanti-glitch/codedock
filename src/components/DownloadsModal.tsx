import { ExternalLink, Laptop, Monitor, Smartphone, Terminal, X, Download } from 'lucide-react';

const RELEASES_URL = 'https://github.com/kannanekkanti-glitch/codedock/releases';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface DownloadsModalProps {
  onClose: () => void;
  installPrompt: BeforeInstallPromptEvent | null;
  onInstallPwa: () => Promise<void>;
}

export function DownloadsModal({ onClose, installPrompt, onInstallPwa }: DownloadsModalProps) {
  const platforms = [
    {
      name: 'Windows',
      arch: 'Windows 10/11 (x64)',
      format: '.exe installer (NSIS)',
      command: 'npm run dist:win',
      icon: Monitor,
      accent: 'text-sky-500 bg-sky-500/10',
      note: 'User-account installer built automatically via GitHub Actions.',
    },
    {
      name: 'macOS',
      arch: 'Apple Silicon (arm64) & Intel',
      format: '.dmg & .zip',
      command: 'npm run dist:mac',
      icon: Laptop,
      accent: 'text-zinc-300 bg-zinc-500/15',
      note: 'Drag CodeDock to Applications. Built automatically via GitHub Actions.',
    },
    {
      name: 'Linux',
      arch: 'x64 Desktop',
      format: '.AppImage & .deb',
      command: 'npm run dist:linux',
      icon: Terminal,
      accent: 'text-amber-500 bg-amber-500/10',
      note: 'Run AppImage directly or install via `sudo apt install ./CodeDock-*.deb`.',
    },
    {
      name: 'Android',
      arch: 'Android 8+ (PWA & APK)',
      format: 'Installable PWA / Capacitor .apk',
      command: 'npm run android:build',
      icon: Smartphone,
      accent: 'text-emerald-500 bg-emerald-500/10',
      note: 'Install directly from Chrome ("Add to Home Screen") or download the APK from Releases.',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Download CodeDock
            </h2>
            <p className="text-[11px] text-zinc-500">
              Available for Windows, macOS, Linux, and Android
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {installPrompt && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
              <div>
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Install CodeDock App on this device
                </div>
                <div className="text-[11px] text-emerald-600/90 dark:text-emerald-400/90">
                  Works great on Android Chrome, Windows Edge, and macOS Chrome as a standalone app.
                </div>
              </div>
              <button
                onClick={() => void onInstallPwa()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Download className="h-3.5 w-3.5" />
                Install now
              </button>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {platforms.map((p) => {
              const Icon = p.icon;
              return (
                <div
                  key={p.name}
                  className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${p.accent}`}>
                        <Icon className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {p.name}
                        </div>
                        <div className="text-[10px] text-zinc-500">{p.arch}</div>
                      </div>
                    </div>
                    <div className="mt-3 text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {p.format}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{p.note}</p>
                  </div>

                  <div className="mt-3 space-y-2">
                    <div className="rounded bg-zinc-200/70 px-2 py-1 font-mono text-[10px] text-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                      {p.command}
                    </div>
                    <a
                      href={RELEASES_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 py-1.5 text-[11px] font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Download from Releases
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 rounded-xl border border-zinc-200 p-3 text-[11px] text-zinc-500 dark:border-zinc-800">
            GitHub Actions automatically builds Windows (<code>.exe</code>), macOS (<code>.dmg</code>), Linux (<code>.AppImage</code> / <code>.deb</code>), and Android (<code>.apk</code>) installers when a release tag (<code>v*</code>) is pushed or triggered in Actions.
          </div>
        </div>
      </div>
    </div>
  );
}
