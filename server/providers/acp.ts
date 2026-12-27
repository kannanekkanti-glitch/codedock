import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type { ProviderCapabilities } from '../../src/types.js';
import type { ProviderAdapter, ProviderSendContext } from './types.js';

/**
 * Generic JSON-RPC 2.0 / Agent Client Protocol (ACP) stdio adapter.
 * Strictly follows newline-delimited JSON-RPC without vendor-specific extensions.
 * Orchestration reads capabilities rather than special-casing provider names.
 */
export class GenericAcpAdapter implements ProviderAdapter {
  readonly id = 'acp-custom' as const;
  readonly name = 'ACP Agent (JSON-RPC)';
  readonly description = 'Connect any local ACP-compatible stdio agent via JSON-RPC 2.0 (set CODEDOCK_ACP_CMD).';
  readonly commands: string[];
  readonly capabilities: ProviderCapabilities = {
    streaming: true,
    resume: false,
    cancel: true,
    approvals: true,
    acpJsonRpc: true,
    rollbackConversation: false,
    toolCalls: true,
  };

  private active = new Map<string, ChildProcess>();

  constructor(command = process.env.CODEDOCK_ACP_CMD ?? '') {
    this.commands = command ? [command] : ['acp-agent'];
  }

  async detect(): Promise<{ installed: boolean; path?: string }> {
    const cmd = process.env.CODEDOCK_ACP_CMD?.trim();
    if (!cmd) return { installed: false };
    return { installed: true, path: cmd };
  }

  isRunning(threadId: string): boolean {
    return this.active.has(threadId);
  }

  stop(threadId: string): boolean {
    const proc = this.active.get(threadId);
    if (!proc) return false;
    try {
      const cancelMsg = JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/cancel',
        params: { sessionId: threadId },
      });
      proc.stdin?.write(`${cancelMsg}\n`);
    } catch {
      // Fallback to process termination below.
    }
    this.active.delete(threadId);
    try {
      if (process.platform === 'win32' && proc.pid) {
        const killer = execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        killer.unref();
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      proc.kill();
    }
    return true;
  }

  async send(ctx: ProviderSendContext): Promise<void> {
    this.stop(ctx.threadId);
    const cmdLine = process.env.CODEDOCK_ACP_CMD?.trim() || ctx.executablePath;
    if (!cmdLine) {
      ctx.emit({
        type: 'error',
        kind: 'process_error',
        message: 'Set CODEDOCK_ACP_CMD environment variable to launch a local ACP stdio agent.',
      });
      ctx.emit({ type: 'done', exitCode: 1, durationMs: 0, failed: true });
      return;
    }

    const startedAt = Date.now();
    ctx.emit({ type: 'startup_phase', phase: 'launch' });

    const parts = cmdLine.split(/\s+/);
    const proc = spawn(parts[0], parts.slice(1), {
      cwd: ctx.cwd,
      env: { ...process.env },
      shell: process.platform === 'win32',
      windowsHide: true,
    });

    this.active.set(ctx.threadId, proc);
    let buffer = '';
    let finished = false;
    let nextId = 1;
    let sessionId = '';

    const writeRpc = (payload: Record<string, unknown>) => {
      try {
        proc.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);
      } catch {
        // Ignore broken pipe during shutdown.
      }
    };

    const finish = (code: number | null, failed: boolean) => {
      if (finished) return;
      finished = true;
      this.active.delete(ctx.threadId);
      ctx.emit({ type: 'startup_phase', phase: null });
      ctx.emit({ type: 'done', exitCode: code, durationMs: Date.now() - startedAt, failed });
    };

    proc.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number;
            method?: string;
            params?: Record<string, unknown>;
            result?: Record<string, unknown>;
            error?: { message?: string };
          };

          if (msg.error?.message) {
            ctx.emit({ type: 'error', kind: 'process_error', message: msg.error.message });
            continue;
          }

          if (msg.id === 1 && msg.result) {
            ctx.emit({ type: 'startup_phase', phase: 'connecting' });
            writeRpc({ id: ++nextId, method: 'session/new', params: { cwd: ctx.cwd } });
          } else if (msg.id === 2 && msg.result) {
            sessionId = String(msg.result.sessionId ?? ctx.threadId);
            ctx.emit({ type: 'session_id', providerSessionId: sessionId });
            ctx.emit({ type: 'startup_phase', phase: 'ready' });
            writeRpc({
              id: ++nextId,
              method: 'session/prompt',
              params: {
                sessionId,
                prompt: [{ type: 'text', text: ctx.prompt }],
              },
            });
          } else if (msg.id === 3 && msg.result) {
            finish(0, false);
          } else if (msg.method === 'session/update' && msg.params) {
            const update = msg.params.update as Record<string, unknown> | undefined;
            if (update?.sessionUpdate === 'agent_message_chunk') {
              const content = update.content as { text?: string } | undefined;
              if (content?.text) {
                ctx.emit({ type: 'startup_phase', phase: null });
                ctx.emit({ type: 'text_delta', delta: content.text });
              }
            } else if (update?.sessionUpdate === 'tool_call') {
              ctx.emit({
                type: 'tool_call',
                toolCall: {
                  id: String(update.toolCallId ?? `tool_${Date.now()}`),
                  name: String(update.title ?? 'tool'),
                  status: 'running',
                },
              });
            }
          }
        } catch {
          ctx.emit({ type: 'text_delta', delta: `${trimmed}\n` });
        }
      }
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      ctx.emit({ type: 'text_delta', delta: chunk.toString('utf8') });
    });

    proc.on('error', (err) => {
      ctx.emit({ type: 'error', kind: 'process_error', message: err.message });
      finish(1, true);
    });

    proc.on('close', (code) => finish(code, code !== 0 && code !== null));

    writeRpc({
      id: nextId,
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientInfo: { name: 'CodeDock', version: '0.2.0' },
        clientCapabilities: {},
      },
    });
  }
}
