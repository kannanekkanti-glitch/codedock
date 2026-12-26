import { useEffect, useRef, useState } from 'react';
import { CornerDownLeft, Square, Trash2 } from 'lucide-react';
import { api } from '../api';

export interface TerminalChunk {
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

interface TerminalPanelProps {
  sessionId: string;
  cwd: string;
  chunks: TerminalChunk[];
  running: boolean;
  onClear: () => void;
  onStarted: () => void;
}

export function TerminalPanel({
  sessionId,
  cwd,
  chunks,
  running,
  onClear,
  onStarted,
}: TerminalPanelProps) {
  const [command, setCommand] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [chunks.length]);

  const exec = async (cmdText?: string) => {
    const cmd = (cmdText ?? command).trim();
    if (!cmd) return;
    setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 40));
    setHistoryIdx(-1);
    if (!cmdText) setCommand('');
    onStarted();
    await api.runTerminal(sessionId, cwd, cmd);
  };

  return (
    <div className="flex h-full flex-col bg-[#0b0b0e] text-zinc-200">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[10px]">
        <span className="truncate font-mono text-zinc-400" title={cwd}>
          {cwd}
        </span>
        <div className="flex items-center gap-1">
          {running && (
            <button
              onClick={() => void api.killTerminal(sessionId)}
              title="Kill running command"
              className="inline-flex items-center gap-1 rounded bg-rose-600/80 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-600"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              Kill
            </button>
          )}
          <button
            onClick={onClear}
            title="Clear output"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Quick chips */}
      <div className="flex flex-wrap gap-1 border-b border-zinc-800/80 px-2.5 py-1.5">
        {['git status', 'ls', 'node -v'].map((chip) => (
          <button
            key={chip}
            onClick={() => void exec(chip)}
            className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-100"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Output */}
      <div className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-5">
        {chunks.length === 0 ? (
          <div className="text-zinc-500">
            Interactive shell scoped to the active project/worktree. Enter a command below.
          </div>
        ) : (
          chunks.map((c, i) => (
            <span
              key={i}
              className={`whitespace-pre-wrap break-words ${
                c.stream === 'stderr'
                  ? 'text-rose-400'
                  : c.stream === 'system'
                    ? 'font-semibold text-indigo-400'
                    : 'text-zinc-200'
              }`}
            >
              {c.text}
            </span>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void exec();
        }}
        className="flex items-center gap-2 border-t border-zinc-800 px-3 py-2"
      >
        <span className="font-mono text-xs text-indigo-400">$</span>
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && history.length > 0) {
              e.preventDefault();
              const nextIdx = Math.min(historyIdx + 1, history.length - 1);
              setHistoryIdx(nextIdx);
              setCommand(history[nextIdx]);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const nextIdx = Math.max(historyIdx - 1, -1);
              setHistoryIdx(nextIdx);
              setCommand(nextIdx === -1 ? '' : history[nextIdx]);
            }
          }}
          placeholder="Type shell command…"
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          title="Run command"
        >
          <CornerDownLeft className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
