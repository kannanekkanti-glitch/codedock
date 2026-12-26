import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  FileCode2,
  Folder,
  FolderOpen,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';

interface FilesPanelProps {
  cwd: string;
}

export function FilesPanel({ cwd }: FilesPanelProps) {
  const [tree, setTree] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [binary, setBinary] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadDir = async (rel = '') => {
    const res = await api.listFiles(cwd, rel);
    setTree((prev) => ({ ...prev, [rel]: res.entries }));
  };

  useEffect(() => {
    setTree({});
    setExpanded({});
    setSelectedFile(null);
    setContent('');
    if (cwd) void loadDir('');
  }, [cwd]);

  const toggleDir = async (rel: string) => {
    const next = !expanded[rel];
    setExpanded((prev) => ({ ...prev, [rel]: next }));
    if (next && !tree[rel]) {
      await loadDir(rel);
    }
  };

  const openFile = async (rel: string) => {
    setSelectedFile(rel);
    const res = await api.readFile(cwd, rel);
    setContent(res.content);
    setBinary(res.binary);
    setTruncated(res.truncated);
  };

  const copyContent = () => {
    void navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const renderNodes = (rel: string, depth: number) => {
    const entries = tree[rel] ?? [];
    return entries.map((entry) => {
      const isDir = entry.type === 'directory';
      const isOpen = expanded[entry.relativePath];
      const active = selectedFile === entry.relativePath;
      return (
        <div key={entry.relativePath}>
          <button
            onClick={() => (isDir ? void toggleDir(entry.relativePath) : void openFile(entry.relativePath))}
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className={`flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[11px] transition-colors ${
              active
                ? 'bg-indigo-500/15 font-medium text-indigo-600 dark:text-indigo-300'
                : 'text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-900'
            }`}
          >
            {isDir ? (
              <>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-zinc-400" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-zinc-400" />
                )}
                {isOpen ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500/80" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500/70" />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              </>
            )}
            <span className="truncate">{entry.name}</span>
          </button>
          {isDir && isOpen && renderNodes(entry.relativePath, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 text-[11px] dark:border-zinc-800/80">
        <span className="truncate font-mono text-zinc-500" title={cwd}>
          {selectedFile ?? cwd.split(/[\\/]/).pop()}
        </span>
        <div className="flex items-center gap-1">
          {selectedFile && !binary && (
            <button
              onClick={copyContent}
              title="Copy file contents"
              className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          )}
          <button
            onClick={() => void loadDir('')}
            title="Refresh files"
            className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="max-h-56 shrink-0 overflow-y-auto border-b border-zinc-200 p-1.5 dark:border-zinc-800/80">
        {(tree[''] ?? []).length === 0 ? (
          <p className="p-3 text-center text-[11px] text-zinc-500">No files found.</p>
        ) : (
          renderNodes('', 0)
        )}
      </div>

      <div className="flex-1 overflow-auto bg-zinc-50 font-mono text-[11px] leading-5 dark:bg-zinc-950">
        {!selectedFile ? (
          <div className="flex h-full items-center justify-center p-4 text-center font-sans text-[11px] text-zinc-500">
            Select a file above to inspect its contents.
          </div>
        ) : binary ? (
          <div className="flex h-full items-center justify-center p-4 text-center font-sans text-[11px] text-zinc-500">
            Binary file preview is not supported.
          </div>
        ) : (
          <div className="py-2">
            {truncated && (
              <div className="mb-2 border-b border-amber-500/20 bg-amber-500/10 px-3 py-1 font-sans text-[10px] text-amber-600 dark:text-amber-300">
                Showing first 512 KB of large file.
              </div>
            )}
            {content.split(/\r?\n/).map((line, i) => (
              <div key={i} className="flex hover:bg-zinc-200/40 dark:hover:bg-zinc-900/70">
                <span className="w-10 shrink-0 select-none pr-2 text-right text-zinc-400">
                  {i + 1}
                </span>
                <span className="whitespace-pre pr-3 text-zinc-800 dark:text-zinc-200">
                  {line || ' '}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
