import type {
  ProviderCapabilities,
  ProviderId,
  StartupPhase,
  ToolCallItem,
} from '../../src/types.js';

export type ProviderEvent =
  | { type: 'startup_phase'; phase: StartupPhase }
  | { type: 'session_id'; providerSessionId: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call'; toolCall: ToolCallItem }
  | {
      type: 'approval_request';
      requestId: string;
      title: string;
      detail: string;
      options: Array<{ id: string; label: string; kind: 'allow' | 'deny' }>;
    }
  | { type: 'error'; kind: 'usage_limit' | 'auth_required' | 'process_error'; message: string }
  | { type: 'done'; exitCode: number | null; durationMs: number; failed: boolean };

export interface ProviderSendContext {
  threadId: string;
  turnId: string;
  cwd: string;
  prompt: string;
  executablePath?: string;
  providerSessionId?: string;
  emit: (event: ProviderEvent) => void;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  readonly description: string;
  readonly commands: string[];
  readonly builtIn?: boolean;
  readonly capabilities: ProviderCapabilities;
  detect(): Promise<{ installed: boolean; path?: string; version?: string }>;
  send(ctx: ProviderSendContext): Promise<void>;
  stop(threadId: string): boolean;
  isRunning(threadId: string): boolean;
}
