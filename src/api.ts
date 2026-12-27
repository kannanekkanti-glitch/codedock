import type {
  AppSettings,
  AppSnapshot,
  ApprovalRequest,
  AuthSessionResponse,
  FileEntry,
  GitStatusSummary,
  Project,
  ProviderId,
  ProviderStatus,
  ServerEvent,
  Thread,
  Workflow,
} from './types';

function getToken(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') || window.localStorage.getItem('codedock_token') || '';
}

export function getSessionToken(): string {
  return window.localStorage.getItem('codedock_session') || '';
}

export function setSessionToken(token: string | null): void {
  if (token) window.localStorage.setItem('codedock_session', token);
  else window.localStorage.removeItem('codedock_session');
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const session = getSessionToken();
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-codedock-token': token } : {}),
      ...(session ? { 'x-codedock-session': session } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `Request failed (${res.status})`) as Error & {
      status?: number;
      hasAccounts?: boolean;
    };
    err.status = res.status;
    err.hasAccounts = (data as { hasAccounts?: boolean }).hasAccounts;
    throw err;
  }
  return data as T;
}

export const api = {
  authMe: () => request<AuthSessionResponse>('/api/auth/me'),

  signup: (name: string, email: string, password: string) =>
    request<AuthSessionResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  login: (email: string, password: string) =>
    request<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getSnapshot: () => request<AppSnapshot>('/api/snapshot'),

  rescanProviders: () =>
    request<{ providers: ProviderStatus[] }>('/api/providers/rescan', { method: 'POST' }),

  addProject: (path: string, name?: string) =>
    request<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ path, name }),
    }),

  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createThread: (payload: {
    projectId: string;
    providerId: ProviderId;
    title?: string;
    useWorktree?: boolean;
  }) =>
    request<{ thread: Thread }>('/api/threads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateThread: (id: string, patch: { title?: string; providerId?: ProviderId }) =>
    request<{ thread: Thread }>(`/api/threads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteThread: (id: string) =>
    request<{ ok: boolean }>(`/api/threads/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  sendPrompt: (threadId: string, prompt: string, providerId: ProviderId, clientRequestId?: string) =>
    request<{ ok: boolean; turnId: string; approvalRequired?: boolean; deduplicated?: boolean }>(
      `/api/threads/${encodeURIComponent(threadId)}/send`,
      {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          providerId,
          clientRequestId: clientRequestId ?? crypto.randomUUID(),
        }),
      },
    ),

  stopThread: (threadId: string) =>
    request<{ stopped: boolean }>(`/api/threads/${encodeURIComponent(threadId)}/stop`, {
      method: 'POST',
    }),

  restoreCheckpoint: (threadId: string, checkpointId: string, filesOnly = false) =>
    request<{ ok: boolean; filesOnly?: boolean }>(
      `/api/threads/${encodeURIComponent(threadId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      { method: 'POST', body: JSON.stringify({ filesOnly }) },
    ),

  decideApproval: (approvalId: string, approved: boolean) =>
    request<{ approval: ApprovalRequest }>(
      `/api/approvals/${encodeURIComponent(approvalId)}/decide`,
      { method: 'POST', body: JSON.stringify({ approved }) },
    ),

  createWorkflow: (payload: {
    projectId: string;
    cwd: string;
    title?: string;
    goal: string;
    planProvider: ProviderId;
    codeProvider: ProviderId;
    testProvider: ProviderId;
  }) =>
    request<{ workflow: Workflow }>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelWorkflow: (id: string) =>
    request<{ workflow: Workflow }>(`/api/workflows/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    }),

  approveWorkflow: (id: string, approved: boolean) =>
    request<{ workflow: Workflow }>(`/api/workflows/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    }),

  retryWorkflow: (id: string) =>
    request<{ workflow: Workflow }>(`/api/workflows/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),

  getMcpConfig: () =>
    request<{ path: string; servers: Record<string, unknown> }>('/api/mcp/config'),

  getGitStatus: (cwd: string) =>
    request<GitStatusSummary>(`/api/git/status?cwd=${encodeURIComponent(cwd)}`),

  getGitDiff: (cwd: string, file?: string) =>
    request<{ diff: string }>(
      `/api/git/diff?cwd=${encodeURIComponent(cwd)}${file ? `&file=${encodeURIComponent(file)}` : ''}`,
    ),

  commitAll: (cwd: string, message: string) =>
    request<{ hash: string; summary: string }>('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ cwd, message }),
    }),

  revertFile: (cwd: string, file: string) =>
    request<{ ok: boolean }>('/api/git/revert', {
      method: 'POST',
      body: JSON.stringify({ cwd, file }),
    }),

  listFiles: (cwd: string, relPath = '') =>
    request<{ entries: FileEntry[] }>(
      `/api/files/list?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(relPath)}`,
    ),

  readFile: (cwd: string, relPath: string) =>
    request<{ content: string; truncated: boolean; binary: boolean; size: number }>(
      `/api/files/read?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(relPath)}`,
    ),

  runTerminal: (sessionId: string, cwd: string, command: string) =>
    request<{ ok: boolean }>('/api/terminal/run', {
      method: 'POST',
      body: JSON.stringify({ sessionId, cwd, command }),
    }),

  killTerminal: (sessionId: string) =>
    request<{ killed: boolean }>('/api/terminal/kill', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  updateSettings: (patch: Partial<AppSettings> & { regenerateToken?: boolean }) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};

export function connectEvents(
  onEvent: (event: ServerEvent) => void,
  onStatusChange: (connected: boolean) => void,
): () => void {
  let closed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | undefined;

  const connect = () => {
    if (closed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getToken();
    const session = getSessionToken();
    const params = new URLSearchParams();
    if (token) params.set('token', token);
    if (session) params.set('session', session);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const wsUrl = `${protocol}//${window.location.host}/ws${qs}`;

    socket = new WebSocket(wsUrl);
    socket.onopen = () => onStatusChange(true);
    socket.onclose = () => {
      onStatusChange(false);
      if (!closed) {
        reconnectTimer = window.setTimeout(connect, 1500);
      }
    };
    socket.onerror = () => {
      socket?.close();
    };
    socket.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as ServerEvent;
        onEvent(parsed);
      } catch {
        // Ignore malformed payloads.
      }
    };
  };

  connect();
  return () => {
    closed = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    socket?.close();
  };
}
