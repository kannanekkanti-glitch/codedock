export type ProviderId =
  | 'local-shell'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'opencode'
  | 'antigravity'
  | 'kiro'
  | 'pi'
  | 'gemini';

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  description: string;
  command: string;
  installed: boolean;
  path?: string;
  version?: string;
  builtIn?: boolean;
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

export type ThreadStatus = 'idle' | 'running' | 'error';

export interface Thread {
  id: string;
  projectId: string;
  title: string;
  providerId: ProviderId;
  model?: string;
  cwd: string;
  useWorktree: boolean;
  worktreeBranch?: string;
  status: ThreadStatus;
  createdAt: string;
  updatedAt: string;
  checkpoints: Checkpoint[];
}

export type MessageRole = 'user' | 'assistant' | 'system';

export interface ThreadMessage {
  id: string;
  threadId: string;
  turnId?: string;
  role: MessageRole;
  content: string;
  providerId?: ProviderId;
  createdAt: string;
  streaming?: boolean;
  exitCode?: number | null;
  durationMs?: number;
  error?: boolean;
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

export interface AppSnapshot {
  version: string;
  platform: string;
  hostname: string;
  lanUrls: string[];
  projects: Project[];
  threads: Thread[];
  messages: Record<string, ThreadMessage[]>;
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
  | { type: 'message:done'; threadId: string; message: ThreadMessage }
  | { type: 'terminal:output'; sessionId: string; stream: 'stdout' | 'stderr' | 'system'; text: string }
  | { type: 'terminal:exit'; sessionId: string; exitCode: number | null }
  | { type: 'settings:updated'; settings: AppSettings };
