import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProviderId, ProviderStatus } from '../src/types.js';

const execFileAsync = promisify(execFile);

interface ProviderDef {
  id: ProviderId;
  name: string;
  description: string;
  commands: string[];
  builtIn?: boolean;
  buildArgs: (prompt: string) => string[];
}

const PROVIDER_DEFS: ProviderDef[] = [
  {
    id: 'local-shell',
    name: 'Local Shell',
    description: 'Built-in command runner in your project directory (works immediately without external CLIs).',
    commands: [process.platform === 'win32' ? 'powershell.exe' : '/bin/sh'],
    builtIn: true,
    buildArgs: (prompt) =>
      process.platform === 'win32'
        ? ['-NoProfile', '-NonInteractive', '-Command', prompt]
        : ['-c', prompt],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    description: 'Anthropic Claude Code CLI agent (`claude -p`).',
    commands: ['claude'],
    buildArgs: (prompt) => ['-p', prompt],
  },
  {
    id: 'codex',
    name: 'Codex',
    description: 'OpenAI Codex CLI agent (`codex exec`).',
    commands: ['codex'],
    buildArgs: (prompt) => ['exec', prompt],
  },
  {
    id: 'cursor',
    name: 'Cursor Agent',
    description: 'Cursor headless coding CLI (`cursor-agent` or `agent`).',
    commands: ['cursor-agent', 'agent'],
    buildArgs: (prompt) => ['-p', prompt],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    description: 'OpenCode CLI agent (`opencode run`).',
    commands: ['opencode'],
    buildArgs: (prompt) => ['run', prompt],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    description: 'Antigravity CLI agent (`agy`).',
    commands: ['agy'],
    buildArgs: (prompt) => ['run', prompt],
  },
  {
    id: 'kiro',
    name: 'Kiro',
    description: 'Kiro CLI agent (`kiro`).',
    commands: ['kiro'],
    buildArgs: (prompt) => ['chat', prompt],
  },
  {
    id: 'pi',
    name: 'Pi',
    description: 'Pi coding agent CLI (`pi`).',
    commands: ['pi'],
    buildArgs: (prompt) => ['-p', prompt],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    description: 'Google Gemini CLI agent (`gemini -p`).',
    commands: ['gemini'],
    buildArgs: (prompt) => ['-p', prompt],
  },
];

async function findExecutable(cmd: string): Promise<string | undefined> {
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = await execFileAsync(finder, [cmd], {
      timeout: 3000,
      windowsHide: true,
    });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (process.platform === 'win32') {
      // Prefer real Windows executables (.exe/.cmd/.bat) over extensionless POSIX shims.
      return (
        lines.find((l) => /\.exe$/i.test(l)) ??
        lines.find((l) => /\.(cmd|bat)$/i.test(l)) ??
        lines[0]
      );
    }
    return lines[0] || undefined;
  } catch {
    return undefined;
  }
}

export async function detectProviders(): Promise<ProviderStatus[]> {
  const results = await Promise.all(
    PROVIDER_DEFS.map(async (def): Promise<ProviderStatus> => {
      if (def.builtIn) {
        return {
          id: def.id,
          name: def.name,
          description: def.description,
          command: def.commands[0],
          installed: true,
          path: def.commands[0],
          builtIn: true,
        };
      }

      for (const candidate of def.commands) {
        const found = await findExecutable(candidate);
        if (found) {
          return {
            id: def.id,
            name: def.name,
            description: def.description,
            command: candidate,
            installed: true,
            path: found,
          };
        }
      }

      return {
        id: def.id,
        name: def.name,
        description: def.description,
        command: def.commands[0],
        installed: false,
      };
    }),
  );

  return results;
}

export class AgentRunner {
  private active = new Map<string, ChildProcess>();

  isRunning(threadId: string): boolean {
    return this.active.has(threadId);
  }

  stop(threadId: string): boolean {
    const proc = this.active.get(threadId);
    if (!proc) return false;
    this.active.delete(threadId);
    try {
      if (process.platform === 'win32' && proc.pid) {
        execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      proc.kill();
    }
    return true;
  }

  run(options: {
    threadId: string;
    providerId: ProviderId;
    providerPath?: string;
    cwd: string;
    prompt: string;
    onChunk: (delta: string) => void;
    onExit: (code: number | null, durationMs: number, failed: boolean) => void;
  }): void {
    this.stop(options.threadId);
    const def = PROVIDER_DEFS.find((d) => d.id === options.providerId) ?? PROVIDER_DEFS[0];
    const startedAt = Date.now();
    const cmd = options.providerPath || def.commands[0];
    const args = def.buildArgs(options.prompt);

    const isWinCmdScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, {
        cwd: options.cwd,
        env: { ...process.env },
        shell: isWinCmdScript,
        windowsHide: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      options.onChunk(`Failed to start ${def.name}: ${msg}\n`);
      options.onExit(1, Date.now() - startedAt, true);
      return;
    }

    this.active.set(options.threadId, child);

    let finished = false;
    const finish = (code: number | null, failed: boolean) => {
      if (finished) return;
      finished = true;
      this.active.delete(options.threadId);
      options.onExit(code, Date.now() - startedAt, failed);
    };

    child.stdout?.on('data', (buf: Buffer) => {
      options.onChunk(buf.toString('utf8'));
    });

    child.stderr?.on('data', (buf: Buffer) => {
      options.onChunk(buf.toString('utf8'));
    });

    child.on('error', (err) => {
      options.onChunk(`\n[process error] ${err.message}\n`);
      finish(1, true);
    });

    child.on('close', (code) => {
      finish(code, code !== 0 && code !== null);
    });
  }
}
