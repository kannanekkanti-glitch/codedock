export type ProviderId =
  | 'local-shell'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'opencode'
  | 'antigravity'
  | 'kiro'
  | 'pi'
  | 'gemini'
  | 'acp-custom';

export interface ProviderCapabilities {
  streaming: boolean;
  resume: boolean;
  cancel: boolean;
  approvals: boolean;
  acpJsonRpc: boolean;
  rollbackConversation: boolean;
  toolCalls: boolean;
}

export type StartupPhase = 'launch' | 'connecting' | 'ready' | null;

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  description: string;
  command: string;
  installed: boolean;
  path?: string;
  version?: string;
  builtIn?: boolean;
  capabilities?: ProviderCapabilities;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  isGitRepo: boolean;
  defaultBranch?: string;
  createdAt: string;
}

export interface Checkpoint {
  id: string;
  threadId: string;
  turnId: string;
  label: string;
  gitRef?: string;
  createdAt: string;
  filesChanged: number;
}

export type ThreadStatus = 'idle' | 'running' | 'waiting_approval' | 'error';

export interface Thread {
  id: string;
  projectId: string;
  title: string;
  providerId: ProviderId;
  providerSessionId?: string;
  model?: string;
  cwd: string;
  useWorktree: boolean;
  worktreeBranch?: string;
  permissionMode?: 'supervised';
  startupPhase?: StartupPhase;
  status: ThreadStatus;
  createdAt: string;
  updatedAt: string;
  checkpoints: Checkpoint[];
}

export type MessageRole = 'user' | 'assistant' | 'system';

export interface ToolCallItem {
  id: string;
  name: string;
  input?: string;
  status: 'running' | 'completed' | 'failed';
  output?: string;
}

export interface ThreadMessage {
  id: string;
  threadId: string;
  turnId?: string;
  role: MessageRole;
  content: string;
  providerId?: ProviderId;
  toolCalls?: ToolCallItem[];
  createdAt: string;
  streaming?: boolean;
  exitCode?: number | null;
  durationMs?: number;
  error?: boolean;
  errorKind?: 'usage_limit' | 'auth_required' | 'process_error';
}

export type ApprovalStatus = 'pending' | 'approved' | 'denied';

export interface ApprovalRequest {
  id: string;
  threadId?: string;
  source: 'agent' | 'terminal' | 'workflow';
  title: string;
  detail: string;
  command: string;
  cwd: string;
  providerId?: ProviderId;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
}

export type WorkflowStepRole = 'plan' | 'code' | 'test' | 'approve';
export type WorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WorkflowStep {
  id: string;
  workflowId: string;
  orderIndex: number;
  role: WorkflowStepRole;
  title: string;
  providerId: ProviderId;
  status: WorkflowStepStatus;
  attempts: number;
  maxRetries: number;
  output: string;
  error?: string;
  updatedAt: string;
}

export interface Workflow {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  cwd: string;
  status: 'pending' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  steps: WorkflowStep[];
}

export interface GitChangedFile {
  path: string;
  status: 'M' | 'A' | 'D' | 'R' | '?' | 'U';
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface GitStatusSummary {
  isGitRepo: boolean;
  branch: string;
  ahead: number;
  behind: number;
  files: GitChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
  lastCommit?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  relativePath: string;
  type: 'file' | 'directory';
  size?: number;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  defaultProvider: ProviderId;
  allowRemoteAccess: boolean;
  remoteHost: string;
  remoteToken: string;
  autoCheckpoints: boolean;
}

export interface ServerStorageInfo {
  engine: 'sqlite';
  path: string;
  recoveredThreads: number;
  recoveredWorkflows: number;
}

export interface AppSnapshot {
  version: string;
  platform: string;
  hostname: string;
  lanUrls: string[];
  storage?: ServerStorageInfo;
  projects: Project[];
  threads: Thread[];
  messages: Record<string, ThreadMessage[]>;
  approvals: ApprovalRequest[];
  workflows: Workflow[];
  providers: ProviderStatus[];
  settings: AppSettings;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface AuthSessionResponse {
  user: AuthUser;
  token: string;
}

export type ServerEvent =
  | { type: 'snapshot'; data: AppSnapshot }
  | { type: 'thread:updated'; thread: Thread }
  | { type: 'thread:deleted'; threadId: string }
  | { type: 'project:updated'; project: Project }
  | { type: 'project:deleted'; projectId: string }
  | { type: 'message:added'; message: ThreadMessage }
  | { type: 'message:chunk'; threadId: string; messageId: string; delta: string }
  | { type: 'message:tool'; threadId: string; messageId: string; toolCall: ToolCallItem }
  | { type: 'message:done'; threadId: string; message: ThreadMessage }
  | { type: 'approval:updated'; approval: ApprovalRequest }
  | { type: 'workflow:updated'; workflow: Workflow }
  | { type: 'terminal:output'; sessionId: string; stream: 'stdout' | 'stderr' | 'system'; text: string }
  | { type: 'terminal:exit'; sessionId: string; exitCode: number | null }
  | { type: 'settings:updated'; settings: AppSettings };
