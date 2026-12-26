import { useState } from 'react';
import { ExternalLink, Globe, RotateCw } from 'lucide-react';

export function PreviewPanel() {
  const [inputUrl, setInputUrl] = useState('http://localhost:5173');
  const [activeUrl, setActiveUrl] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const navigate = (url: string) => {
    const clean = url.trim();
    if (!clean) return;
    const normalized = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
    setInputUrl(normalized);
    setActiveUrl(normalized);
    setReloadKey((k) => k + 1);
  };

  return (
    <div className="flex h-full flex-col">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigate(inputUrl);
        }}
        className="flex items-center gap-1.5 border-b border-zinc-200 px-2.5 py-2 dark:border-zinc-800/80"
      >
        <input
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          placeholder="http://localhost:3000"
          className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1 font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-zinc-700"
        />
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          title="Reload preview"
          className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        {activeUrl && (
          <a
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            title="Open in new tab"
            className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </form>

      <div className="flex gap-1 border-b border-zinc-200 px-2.5 py-1.5 dark:border-zinc-800/80">
        {[
          { label: ':3000', url: 'http://localhost:3000' },
          { label: ':5173', url: 'http://localhost:5173' },
          { label: ':8000', url: 'http://localhost:8000' },
          { label: ':4317', url: 'http://localhost:4317' },
        ].map((preset) => (
          <button
            key={preset.label}
            onClick={() => navigate(preset.url)}
            className="rounded border border-zinc-200 px-2 py-0.5 font-mono text-[10px] text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {activeUrl ? (
        <iframe
          key={`${activeUrl}-${reloadKey}`}
          src={activeUrl}
          title="App Preview"
          className="h-full w-full flex-1 bg-white"
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <Globe className="h-6 w-6 text-zinc-400" />
          <p className="mt-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Browser preview
          </p>
          <p className="mt-1 max-w-[220px] text-[11px] text-zinc-500">
            Enter a local dev server URL above or click a preset port to preview it side by side.
          </p>
        </div>
      )}
    </div>
  );
}
