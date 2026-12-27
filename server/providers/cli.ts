import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProviderCapabilities, ProviderId } from '../../src/types.js';
import { classifyProviderError } from '../safety.js';
import type { ProviderAdapter, ProviderSendContext } from './types.js';

const execFileAsync = promisify(execFile);

export async function findExecutable(cmd: string): Promise<string | undefined> {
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

interface CliAdapterConfig {
  id: ProviderId;
  name: string;
  description: string;
  commands: string[];
  builtIn?: boolean;
  capabilities: ProviderCapabilities;
  buildArgs: (prompt: string, providerSessionId?: string) => string[];
  parseLine?: (line: string, ctx: ProviderSendContext) => boolean;
}

export class CliProcessAdapter implements ProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  readonly description: string;
  readonly commands: string[];
  readonly builtIn?: boolean;
  readonly capabilities: ProviderCapabilities;
  private readonly cfg: CliAdapterConfig;
  private active = new Map<string, ChildProcess>();

  constructor(cfg: CliAdapterConfig) {
    this.cfg = cfg;
    this.id = cfg.id;
    this.name = cfg.name;
    this.description = cfg.description;
    this.commands = cfg.commands;
    this.builtIn = cfg.builtIn;
    this.capabilities = cfg.capabilities;
  }

  async detect(): Promise<{ installed: boolean; path?: string }> {
    if (this.builtIn) {
      return { installed: true, path: this.commands[0] };
    }
    for (const candidate of this.commands) {
      const found = await findExecutable(candidate);
      if (found) return { installed: true, path: found };
    }
    return { installed: false };
  }

  isRunning(threadId: string): boolean {
    return this.active.has(threadId);
  }

  stop(threadId: string): boolean {
    const proc = this.active.get(threadId);
    if (!proc) return false;
    this.active.delete(threadId);
    try {
      if (process.platform === 'win32' && proc.pid) {
        const killer = execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        killer.unref();
      }
      proc.kill('SIGTERM');
    } catch {
      proc.kill();
    }
    return true;
  }

  async send(ctx: ProviderSendContext): Promise<void> {
    this.stop(ctx.threadId);
    const startedAt = Date.now();
    const cmd = ctx.executablePath || this.commands[0];
    const args = this.cfg.buildArgs(ctx.prompt, ctx.providerSessionId);

    ctx.emit({ type: 'startup_phase', phase: 'launch' });

    const isWinCmdScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, {
        cwd: ctx.cwd,
        env: { ...process.env },
        shell: isWinCmdScript,
        windowsHide: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.emit({ type: 'error', kind: 'process_error', message: `Failed to start ${this.name}: ${msg}` });
      ctx.emit({ type: 'startup_phase', phase: null });
      ctx.emit({ type: 'done', exitCode: 1, durationMs: Date.now() - startedAt, failed: true });
      return;
    }

    this.active.set(ctx.threadId, child);
    let finished = false;
    let firstOutput = false;
    let combinedErr = '';
    let lineBuffer = '';

    const markOutput = () => {
      if (!firstOutput) {
        firstOutput = true;
        ctx.emit({ type: 'startup_phase', phase: null });
      }
    };

    const finish = (code: number | null, failed: boolean) => {
      if (finished) return;
      finished = true;
      this.active.delete(ctx.threadId);
      ctx.emit({ type: 'startup_phase', phase: null });
      if (failed && combinedErr.trim()) {
        ctx.emit({
          type: 'error',
          kind: classifyProviderError(combinedErr),
          message: combinedErr.trim().slice(0, 400),
        });
      }
      ctx.emit({ type: 'done', exitCode: code, durationMs: Date.now() - startedAt, failed });
    };

    child.stdout?.on('data', (buf: Buffer) => {
      markOutput();
      const text = buf.toString('utf8');
      if (this.cfg.parseLine) {
        lineBuffer += text;
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!this.cfg.parseLine(line, ctx)) {
            ctx.emit({ type: 'text_delta', delta: `${line}\n` });
          }
        }
      } else {
        ctx.emit({ type: 'text_delta', delta: text });
      }
    });

    child.stderr?.on('data', (buf: Buffer) => {
      markOutput();
      const text = buf.toString('utf8');
      combinedErr += text;
      ctx.emit({ type: 'text_delta', delta: text });
    });

    child.on('error', (err) => {
      combinedErr += err.message;
      ctx.emit({ type: 'text_delta', delta: `\n[process error] ${err.message}\n` });
      finish(1, true);
    });

    child.on('close', (code) => {
      if (this.cfg.parseLine && lineBuffer.trim()) {
        if (!this.cfg.parseLine(lineBuffer, ctx)) {
          ctx.emit({ type: 'text_delta', delta: lineBuffer });
        }
      }
      finish(code, code !== 0 && code !== null);
    });
  }
}

export function createBuiltInCliAdapters(): ProviderAdapter[] {
  const isWin = process.platform === 'win32';
  return [
    new CliProcessAdapter({
      id: 'local-shell',
      name: 'Local Shell',
      description: 'Built-in supervised shell runner scoped to your project directory.',
      commands: [isWin ? 'powershell.exe' : '/bin/sh'],
      builtIn: true,
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: true,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) =>
        isWin ? ['-NoProfile', '-NonInteractive', '-Command', prompt] : ['-c', prompt],
    }),
    new CliProcessAdapter({
      id: 'claude',
      name: 'Claude Code',
      description: 'Anthropic Claude Code CLI using your existing CLI login.',
      commands: ['claude'],
      capabilities: {
        streaming: true,
        resume: true,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: true,
      },
      buildArgs: (prompt, sessionId) =>
        sessionId
          ? ['-p', prompt, '--resume', sessionId, '--output-format', 'stream-json', '--verbose']
          : ['-p', prompt, '--output-format', 'stream-json', '--verbose'],
      parseLine: (line, ctx) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return false;
        try {
          const ev = JSON.parse(trimmed) as {
            type?: string;
            session_id?: string;
            subtype?: string;
            result?: string;
            message?: { content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }> };
          };
          if (ev.session_id) {
            ctx.emit({ type: 'session_id', providerSessionId: ev.session_id });
          }
          if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            for (const part of ev.message.content) {
              if (part.type === 'text' && part.text) {
                ctx.emit({ type: 'text_delta', delta: `${part.text}\n` });
              } else if (part.type === 'tool_use') {
                ctx.emit({
                  type: 'tool_call',
                  toolCall: {
                    id: part.id ?? `tool_${Date.now()}`,
                    name: part.name ?? 'tool',
                    input: part.input ? JSON.stringify(part.input).slice(0, 200) : undefined,
                    status: 'running',
                  },
                });
              }
            }
            return true;
          }
          if (ev.type === 'result' && typeof ev.result === 'string') {
            return true;
          }
          return ev.type === 'system' || ev.type === 'user';
        } catch {
          return false;
        }
      },
    }),
    new CliProcessAdapter({
      id: 'codex',
      name: 'Codex',
      description: 'OpenAI Codex CLI using your existing CLI login (`codex exec`).',
      commands: ['codex'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['exec', prompt],
    }),
    new CliProcessAdapter({
      id: 'gemini',
      name: 'Gemini CLI',
      description: 'Google Gemini CLI using your existing CLI login (`gemini -p`).',
      commands: ['gemini'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['-p', prompt],
    }),
    new CliProcessAdapter({
      id: 'antigravity',
      name: 'Antigravity',
      description: 'Antigravity CLI agent (`agy run`).',
      commands: ['agy'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['run', prompt],
    }),
    new CliProcessAdapter({
      id: 'cursor',
      name: 'Cursor Agent',
      description: 'Cursor headless coding CLI (`cursor-agent -p`).',
      commands: ['cursor-agent', 'agent'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['-p', prompt],
    }),
    new CliProcessAdapter({
      id: 'opencode',
      name: 'OpenCode',
      description: 'OpenCode CLI agent (`opencode run`).',
      commands: ['opencode'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['run', prompt],
    }),
    new CliProcessAdapter({
      id: 'kiro',
      name: 'Kiro',
      description: 'Kiro CLI agent (`kiro chat`).',
      commands: ['kiro'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['chat', prompt],
    }),
    new CliProcessAdapter({
      id: 'pi',
      name: 'Pi',
      description: 'Pi coding agent CLI (`pi -p`).',
      commands: ['pi'],
      capabilities: {
        streaming: true,
        resume: false,
        cancel: true,
        approvals: false,
        acpJsonRpc: false,
        rollbackConversation: false,
        toolCalls: false,
      },
      buildArgs: (prompt) => ['-p', prompt],
    }),
  ];
}
