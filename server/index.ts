import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { SqliteStore } from './db.js';
import {
  commitAll,
  createCheckpointSnapshot,
  createWorktree,
  getGitDiff,
  getGitStatus,
  isGitRepository,
  restoreCheckpoint,
  revertFile,
} from './git.js';
import { listDirectory, readWorkspaceFile, validateProjectDirectory } from './files.js';
import { ProviderRegistry } from './providers/registry.js';
import { TerminalManager } from './terminal.js';
import { checkCommandSafety } from './safety.js';
import { WorkflowEngine } from './workflows.js';
import {
  createSessionRecord,
  hashPassword,
  normalizeEmail,
  parseCookies,
  toPublicUser,
  validateSignup,
  verifyPassword,
} from './auth.js';
import type {
  AppSettings,
  AppSnapshot,
  ApprovalRequest,
  AuthUser,
  Project,
  ProviderId,
  ProviderStatus,
  ServerEvent,
  Thread,
  ThreadMessage,
  ToolCallItem,
} from '../src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR =
  path.basename(path.dirname(__dirname)) === 'dist-server'
    ? path.resolve(__dirname, '..', '..')
    : path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number.parseInt(process.env.PORT ?? '4317', 10);
const APP_VERSION = '0.2.0';
const SESSION_COOKIE = 'codedock_session';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const store = new SqliteStore();
const registry = new ProviderRegistry();
const terminals = new TerminalManager();
const sockets = new Set<WebSocket>();
let cachedProviders: ProviderStatus[] = [];

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function broadcast(event: ServerEvent): void {
  const payload = JSON.stringify(event);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

const workflows = new WorkflowEngine(store, registry, (workflow) => {
  broadcast({ type: 'workflow:updated', workflow });
});

function makeSnapshot(): AppSnapshot {
  const snap = store.getSnapshot();
  return {
    version: APP_VERSION,
    platform: `${process.platform}-${process.arch}`,
    hostname: os.hostname(),
    lanUrls: getLanUrls(PORT),
    storage: snap.storage,
    projects: snap.projects,
    threads: snap.threads,
    messages: snap.messages,
    approvals: snap.approvals,
    workflows: snap.workflows,
    providers: cachedProviders,
    settings: snap.settings,
  };
}

async function seedDefaultProject(): Promise<void> {
  if (store.getProjects().length > 0) return;
  const cwd = process.cwd();
  const repo = await isGitRepository(cwd);
  const project: Project = {
    id: crypto.randomUUID(),
    name: path.basename(cwd) || 'Workspace',
    path: cwd,
    isGitRepo: repo.isRepo,
    defaultBranch: repo.branch,
    createdAt: new Date().toISOString(),
  };
  store.upsertProject(project);

  const thread: Thread = {
    id: crypto.randomUUID(),
    projectId: project.id,
    title: 'Welcome thread',
    providerId: store.getSettings().defaultProvider,
    cwd: project.path,
    useWorktree: false,
    permissionMode: 'supervised',
    startupPhase: null,
    status: 'idle',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    checkpoints: [],
  };
  store.upsertThread(thread);

  const installedNames = cachedProviders
    .filter((p) => p.installed && !p.builtIn)
    .map((p) => p.name);
  store.addMessage({
    id: crypto.randomUUID(),
    threadId: thread.id,
    role: 'system',
    content:
      installedNames.length > 0
        ? `SQLite session store ready. Detected coding-agent CLIs: ${installedNames.join(', ')} + Local Shell (Supervised). Sensitive commands require approval before running.`
        : 'SQLite session store ready. Run commands with Local Shell (Supervised) right away, or install Claude Code / Codex / Gemini CLI and click Rescan in Settings.',
    createdAt: new Date().toISOString(),
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function extractSessionToken(req: http.IncomingMessage, url: URL): string {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) return cookies[SESSION_COOKIE];
  const headerToken = req.headers['x-codedock-session'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return url.searchParams.get('session') ?? '';
}

function getAuthenticatedUser(req: http.IncomingMessage, url: URL): AuthUser | null {
  const token = extractSessionToken(req, url);
  if (!token) return null;
  const session = store.findSession(token);
  if (!session) return null;
  const user = store.findUserById(session.userId);
  return user ? toPublicUser(user) : null;
}

function setSessionCookie(res: http.ServerResponse, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`,
  );
}

function clearSessionCookie(res: http.ServerResponse): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function isRemoteAllowed(req: http.IncomingMessage, url: URL): boolean {
  const settings = store.getSettings();
  const remoteIp = req.socket.remoteAddress ?? '';
  const isLocal =
    remoteIp === '127.0.0.1' ||
    remoteIp === '::1' ||
    remoteIp === '::ffff:127.0.0.1' ||
    remoteIp === '';
  if (isLocal) return true;
  if (!settings.allowRemoteAccess) return false;
  const token = req.headers['x-codedock-token'] ?? url.searchParams.get('token') ?? '';
  return token === settings.remoteToken;
}

function executeTurn(thread: Thread, providerId: ProviderId, prompt: string, turnId: string): void {
  const adapter = registry.getAdapter(providerId);
  const providerStatus = registry.getStatus(providerId);

  const autoTitle =
    thread.title === 'New thread' || thread.title === 'Welcome thread'
      ? prompt.slice(0, 48) + (prompt.length > 48 ? '…' : '')
      : thread.title;

  const assistantMsg: ThreadMessage = {
    id: crypto.randomUUID(),
    threadId: thread.id,
    turnId,
    role: 'assistant',
    content: '',
    providerId,
    toolCalls: [],
    createdAt: new Date().toISOString(),
    streaming: true,
  };
  store.addMessage(assistantMsg);
  broadcast({ type: 'message:added', message: assistantMsg });

  const runningThread: Thread = {
    ...thread,
    title: autoTitle,
    providerId,
    status: 'running',
    startupPhase: 'launch',
    updatedAt: new Date().toISOString(),
  };
  store.upsertThread(runningThread);
  broadcast({ type: 'thread:updated', thread: runningThread });

  const toolCalls: ToolCallItem[] = [];
  let lastErrorKind: ThreadMessage['errorKind'];

  void adapter.send({
    threadId: thread.id,
    turnId,
    cwd: thread.cwd,
    prompt,
    executablePath: providerStatus?.path,
    providerSessionId: adapter.capabilities.resume ? thread.providerSessionId : undefined,
    emit: (ev) => {
      if (ev.type === 'startup_phase') {
        const cur = store.getThread(thread.id);
        if (cur && cur.startupPhase !== ev.phase) {
          const updated = { ...cur, startupPhase: ev.phase, updatedAt: new Date().toISOString() };
          store.upsertThread(updated);
          broadcast({ type: 'thread:updated', thread: updated });
        }
        return;
      }

      if (ev.type === 'session_id') {
        const cur = store.getThread(thread.id);
        if (cur) {
          const updated = { ...cur, providerSessionId: ev.providerSessionId };
          store.upsertThread(updated);
          broadcast({ type: 'thread:updated', thread: updated });
        }
        return;
      }

      if (ev.type === 'text_delta') {
        store.updateMessage(thread.id, assistantMsg.id, (m) => ({
          ...m,
          content: m.content + ev.delta,
        }));
        broadcast({
          type: 'message:chunk',
          threadId: thread.id,
          messageId: assistantMsg.id,
          delta: ev.delta,
        });
        return;
      }

      if (ev.type === 'tool_call') {
        const idx = toolCalls.findIndex((t) => t.id === ev.toolCall.id);
        if (idx >= 0) toolCalls[idx] = ev.toolCall;
        else toolCalls.push(ev.toolCall);
        store.updateMessage(thread.id, assistantMsg.id, (m) => ({
          ...m,
          toolCalls: [...toolCalls],
        }));
        broadcast({
          type: 'message:tool',
          threadId: thread.id,
          messageId: assistantMsg.id,
          toolCall: ev.toolCall,
        });
        return;
      }

      if (ev.type === 'error') {
        lastErrorKind = ev.kind;
        store.updateMessage(thread.id, assistantMsg.id, (m) => ({
          ...m,
          errorKind: ev.kind,
          content: m.content ? `${m.content}\n[${ev.kind}] ${ev.message}` : `[${ev.kind}] ${ev.message}`,
        }));
        return;
      }

      if (ev.type === 'done') {
        // Settle any still-open tool calls cleanly on turn end / stop / error.
        const settledTools = toolCalls.map((t) =>
          t.status === 'running' ? { ...t, status: (ev.failed ? 'failed' : 'completed') as ToolCallItem['status'] } : t,
        );
        const finalMsg = store.updateMessage(thread.id, assistantMsg.id, (m) => ({
          ...m,
          content: m.content || (ev.failed ? 'Command exited with an error.' : '(completed with no output)'),
          toolCalls: settledTools.length > 0 ? settledTools : m.toolCalls,
          streaming: false,
          exitCode: ev.exitCode,
          durationMs: ev.durationMs,
          error: ev.failed,
          errorKind: lastErrorKind ?? m.errorKind,
        }));
        if (finalMsg) {
          broadcast({ type: 'message:done', threadId: thread.id, message: finalMsg });
        }

        void (async () => {
          const latestThread = store.getThread(thread.id);
          if (!latestThread) return;
          let checkpoints = latestThread.checkpoints;
          if (store.getSettings().autoCheckpoints) {
            const cp = await createCheckpointSnapshot(
              latestThread.cwd,
              latestThread.id,
              turnId,
              prompt.slice(0, 42),
            );
            if (cp) {
              store.addCheckpoint(cp);
              checkpoints = [cp, ...checkpoints].slice(0, 25);
            }
          }
          const doneThread: Thread = {
            ...latestThread,
            status: ev.failed ? 'error' : 'idle',
            startupPhase: null,
            checkpoints,
            updatedAt: new Date().toISOString(),
          };
          store.upsertThread(doneThread);
          broadcast({ type: 'thread:updated', thread: doneThread });
        })();
      }
    },
  });
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const method = req.method ?? 'GET';
  const p = url.pathname;

  if (!isRemoteAllowed(req, url)) {
    sendJson(res, 403, { error: 'Remote access denied. Enable it in Settings and pass a valid token.' });
    return;
  }

  try {
    // Public auth routes
    if (method === 'GET' && p === '/api/auth/me') {
      const user = getAuthenticatedUser(req, url);
      if (!user) {
        sendJson(res, 401, { error: 'Not signed in.', hasAccounts: store.getUsers().length > 0 });
        return;
      }
      sendJson(res, 200, { user, token: extractSessionToken(req, url) });
      return;
    }

    if (method === 'POST' && p === '/api/auth/signup') {
      const body = await readBody(req);
      const name = String(body.name ?? '').trim();
      const email = normalizeEmail(String(body.email ?? ''));
      const password = String(body.password ?? '');
      const err = validateSignup(name, email, password);
      if (err) {
        sendJson(res, 400, { error: err });
        return;
      }
      if (store.findUserByEmail(email)) {
        sendJson(res, 409, { error: 'An account with this email already exists.' });
        return;
      }
      const { hash, salt } = hashPassword(password);
      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        createdAt: new Date().toISOString(),
        passwordHash: hash,
        passwordSalt: salt,
      };
      store.addUser(user);
      const session = createSessionRecord(user.id);
      store.addSession(session);
      setSessionCookie(res, session.token);
      sendJson(res, 201, { user: toPublicUser(user), token: session.token });
      return;
    }

    if (method === 'POST' && p === '/api/auth/login') {
      const body = await readBody(req);
      const email = normalizeEmail(String(body.email ?? ''));
      const password = String(body.password ?? '');
      const user = store.findUserByEmail(email);
      if (!user || !verifyPassword(password, user)) {
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return;
      }
      const session = createSessionRecord(user.id);
      store.addSession(session);
      setSessionCookie(res, session.token);
      sendJson(res, 200, { user: toPublicUser(user), token: session.token });
      return;
    }

    if (method === 'POST' && p === '/api/auth/logout') {
      const token = extractSessionToken(req, url);
      if (token) store.deleteSession(token);
      clearSessionCookie(res);
      sendJson(res, 200, { ok: true });
      return;
    }

    // Protected workspace routes
    const currentUser = getAuthenticatedUser(req, url);
    if (!currentUser) {
      sendJson(res, 401, { error: 'Authentication required. Please sign in to your CodeDock account.' });
      return;
    }

    if (method === 'GET' && p === '/api/snapshot') {
      sendJson(res, 200, makeSnapshot());
      return;
    }

    if (method === 'POST' && p === '/api/providers/rescan') {
      cachedProviders = await registry.detectAll();
      sendJson(res, 200, { providers: cachedProviders });
      return;
    }

    if (method === 'GET' && p === '/api/mcp/config') {
      const mcpPath = path.join(store.getDataDir(), 'mcp.json');
      let servers: Record<string, unknown> = {};
      if (fs.existsSync(mcpPath)) {
        try {
          servers = JSON.parse(fs.readFileSync(mcpPath, 'utf8')) as Record<string, unknown>;
        } catch {
          servers = {};
        }
      }
      sendJson(res, 200, { path: mcpPath, servers });
      return;
    }

    if (method === 'POST' && p === '/api/projects') {
      const body = await readBody(req);
      const valid = validateProjectDirectory(String(body.path ?? ''));
      const existing = store.getProjects().find((proj) => proj.path.toLowerCase() === valid.path.toLowerCase());
      if (existing) {
        sendJson(res, 200, { project: existing });
        return;
      }
      const repo = await isGitRepository(valid.path);
      const project: Project = {
        id: crypto.randomUUID(),
        name: String(body.name ?? '').trim() || valid.name,
        path: valid.path,
        isGitRepo: repo.isRepo,
        defaultBranch: repo.branch,
        createdAt: new Date().toISOString(),
      };
      store.upsertProject(project);
      broadcast({ type: 'project:updated', project });
      sendJson(res, 201, { project });
      return;
    }

    const projectDeleteMatch = p.match(/^\/api\/projects\/([^/]+)$/);
    if (method === 'DELETE' && projectDeleteMatch) {
      const id = decodeURIComponent(projectDeleteMatch[1]);
      store.deleteProject(id);
      broadcast({ type: 'project:deleted', projectId: id });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'POST' && p === '/api/threads') {
      const body = await readBody(req);
      const project = store.getProject(String(body.projectId ?? ''));
      if (!project) {
        sendJson(res, 404, { error: 'Project not found.' });
        return;
      }
      const id = crypto.randomUUID();
      const useWorktree = Boolean(body.useWorktree) && project.isGitRepo;
      let cwd = project.path;
      let worktreeBranch: string | undefined;

      if (useWorktree) {
        const wt = await createWorktree(project.path, path.join(store.getDataDir(), 'worktrees'), id);
        cwd = wt.cwd;
        worktreeBranch = wt.branch;
      }

      const now = new Date().toISOString();
      const thread: Thread = {
        id,
        projectId: project.id,
        title: String(body.title ?? '').trim() || 'New thread',
        providerId: String(body.providerId ?? store.getSettings().defaultProvider) as ProviderId,
        cwd,
        useWorktree,
        worktreeBranch,
        permissionMode: 'supervised',
        startupPhase: null,
        status: 'idle',
        createdAt: now,
        updatedAt: now,
        checkpoints: [],
      };
      store.upsertThread(thread);
      broadcast({ type: 'thread:updated', thread });
      sendJson(res, 201, { thread });
      return;
    }

    const threadMatch = p.match(/^\/api\/threads\/([^/]+)$/);
    if (threadMatch && method === 'PATCH') {
      const id = decodeURIComponent(threadMatch[1]);
      const thread = store.getThread(id);
      if (!thread) {
        sendJson(res, 404, { error: 'Thread not found.' });
        return;
      }
      const body = await readBody(req);
      const updated: Thread = {
        ...thread,
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : thread.title,
        providerId: typeof body.providerId === 'string' ? (body.providerId as ProviderId) : thread.providerId,
        updatedAt: new Date().toISOString(),
      };
      store.upsertThread(updated);
      broadcast({ type: 'thread:updated', thread: updated });
      sendJson(res, 200, { thread: updated });
      return;
    }

    if (threadMatch && method === 'DELETE') {
      const id = decodeURIComponent(threadMatch[1]);
      registry.stop(id);
      store.deleteThread(id);
      broadcast({ type: 'thread:deleted', threadId: id });
      sendJson(res, 200, { ok: true });
      return;
    }

    const sendMatch = p.match(/^\/api\/threads\/([^/]+)\/send$/);
    if (sendMatch && method === 'POST') {
      const id = decodeURIComponent(sendMatch[1]);
      const thread = store.getThread(id);
      if (!thread) {
        sendJson(res, 404, { error: 'Thread not found.' });
        return;
      }
      const body = await readBody(req);
      const prompt = String(body.prompt ?? '').trim();
      const clientRequestId = typeof body.clientRequestId === 'string' ? body.clientRequestId.trim() : '';
      if (!prompt) {
        sendJson(res, 400, { error: 'Prompt cannot be empty.' });
        return;
      }

      // Idempotent receipt guard: prevent duplicate execution on reconnect/retry.
      if (clientRequestId) {
        const prior = store.getReceipt(clientRequestId);
        if (prior) {
          sendJson(res, 200, { ...prior, deduplicated: true });
          return;
        }
      }

      const providerId = (typeof body.providerId === 'string' ? body.providerId : thread.providerId) as ProviderId;
      const turnId = crypto.randomUUID();
      const now = new Date().toISOString();

      const userMsg: ThreadMessage = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        turnId,
        role: 'user',
        content: prompt,
        providerId,
        createdAt: now,
      };
      store.addMessage(userMsg);
      broadcast({ type: 'message:added', message: userMsg });

      // Sensitive command approval gate for Local Shell turns.
      if (providerId === 'local-shell') {
        const safety = checkCommandSafety(prompt);
        if (safety.sensitive) {
          const approval: ApprovalRequest = {
            id: crypto.randomUUID(),
            threadId: thread.id,
            source: 'agent',
            title: 'Approval required: sensitive command',
            detail: safety.reason ?? 'Potentially destructive shell command.',
            command: prompt,
            cwd: thread.cwd,
            providerId,
            status: 'pending',
            createdAt: now,
          };
          store.upsertApproval(approval);
          const waitingThread = { ...thread, status: 'waiting_approval' as const, updatedAt: now };
          store.upsertThread(waitingThread);
          broadcast({ type: 'thread:updated', thread: waitingThread });
          broadcast({ type: 'approval:updated', approval });
          const resp = { ok: true, turnId, approvalRequired: true, approvalId: approval.id };
          if (clientRequestId) store.saveReceipt(clientRequestId, 'thread.send', resp);
          sendJson(res, 200, resp);
          return;
        }
      }

      const resp = { ok: true, turnId, approvalRequired: false };
      if (clientRequestId) store.saveReceipt(clientRequestId, 'thread.send', resp);
      sendJson(res, 200, resp);
      executeTurn(thread, providerId, prompt, turnId);
      return;
    }

    const stopMatch = p.match(/^\/api\/threads\/([^/]+)\/stop$/);
    if (stopMatch && method === 'POST') {
      const id = decodeURIComponent(stopMatch[1]);
      const stopped = registry.stop(id);
      const thread = store.getThread(id);
      if (thread && (thread.status === 'running' || thread.status === 'waiting_approval')) {
        const next: Thread = {
          ...thread,
          status: 'idle',
          startupPhase: null,
          updatedAt: new Date().toISOString(),
        };
        store.upsertThread(next);
        broadcast({ type: 'thread:updated', thread: next });
      }
      sendJson(res, 200, { stopped });
      return;
    }

    const restoreMatch = p.match(/^\/api\/threads\/([^/]+)\/checkpoints\/([^/]+)\/restore$/);
    if (restoreMatch && method === 'POST') {
      const id = decodeURIComponent(restoreMatch[1]);
      const cpId = decodeURIComponent(restoreMatch[2]);
      const body = await readBody(req);
      const thread = store.getThread(id);
      const cp = thread?.checkpoints.find((c) => c.id === cpId);
      if (!thread || !cp || !cp.gitRef) {
        sendJson(res, 404, { error: 'Checkpoint not found.' });
        return;
      }
      const adapter = registry.getAdapter(thread.providerId);
      // Match architecture invariant: never silently touch files if provider cannot roll back conversation.
      if (!adapter.capabilities.rollbackConversation && !body.filesOnly) {
        sendJson(res, 409, {
          error: `${adapter.name} does not support native conversation rollback. Confirm files-only restore to check out snapshot files without altering provider history.`,
          requiresFilesOnlyConfirmation: true,
        });
        return;
      }
      await restoreCheckpoint(thread.cwd, cp.gitRef);
      sendJson(res, 200, { ok: true, filesOnly: !adapter.capabilities.rollbackConversation });
      return;
    }

    // Approvals
    const approvalDecideMatch = p.match(/^\/api\/approvals\/([^/]+)\/decide$/);
    if (approvalDecideMatch && method === 'POST') {
      const id = decodeURIComponent(approvalDecideMatch[1]);
      const approval = store.getApproval(id);
      if (!approval || approval.status !== 'pending') {
        sendJson(res, 404, { error: 'Pending approval not found.' });
        return;
      }
      const body = await readBody(req);
      const approved = Boolean(body.approved);
      const resolved: ApprovalRequest = {
        ...approval,
        status: approved ? 'approved' : 'denied',
        resolvedAt: new Date().toISOString(),
      };
      store.upsertApproval(resolved);
      broadcast({ type: 'approval:updated', approval: resolved });

      if (approval.source === 'agent' && approval.threadId) {
        const thread = store.getThread(approval.threadId);
        if (thread) {
          if (approved) {
            executeTurn(thread, approval.providerId ?? thread.providerId, approval.command, crypto.randomUUID());
          } else {
            const idleThread = { ...thread, status: 'idle' as const, updatedAt: new Date().toISOString() };
            store.upsertThread(idleThread);
            broadcast({ type: 'thread:updated', thread: idleThread });
            const deniedMsg: ThreadMessage = {
              id: crypto.randomUUID(),
              threadId: thread.id,
              role: 'system',
              content: `Denied execution of sensitive command: ${approval.command}`,
              createdAt: new Date().toISOString(),
            };
            store.addMessage(deniedMsg);
            broadcast({ type: 'message:added', message: deniedMsg });
          }
        }
      } else if (approval.source === 'terminal') {
        const sessionId = approval.threadId ?? 'global';
        if (approved) {
          terminals.runCommand({
            sessionId,
            cwd: approval.cwd,
            command: approval.command,
            onOutput: (stream, text) => broadcast({ type: 'terminal:output', sessionId, stream, text }),
            onExit: (exitCode) => broadcast({ type: 'terminal:exit', sessionId, exitCode }),
          });
        } else {
          broadcast({
            type: 'terminal:output',
            sessionId,
            stream: 'system',
            text: `[denied] Command blocked by user: ${approval.command}\n`,
          });
          broadcast({ type: 'terminal:exit', sessionId, exitCode: 1 });
        }
      }

      sendJson(res, 200, { approval: resolved });
      return;
    }

    // Durable Multi-Agent Workflows
    if (method === 'POST' && p === '/api/workflows') {
      const body = await readBody(req);
      const project = store.getProject(String(body.projectId ?? '')) ?? store.getProjects()[0];
      if (!project) {
        sendJson(res, 404, { error: 'No project available.' });
        return;
      }
      const goal = String(body.goal ?? '').trim();
      if (!goal) {
        sendJson(res, 400, { error: 'Workflow goal is required.' });
        return;
      }
      const defaultProv = store.getSettings().defaultProvider;
      const wf = workflows.create({
        projectId: project.id,
        cwd: String(body.cwd ?? project.path),
        title: String(body.title ?? '').trim() || goal.slice(0, 48),
        goal,
        planProvider: (body.planProvider as ProviderId) ?? defaultProv,
        codeProvider: (body.codeProvider as ProviderId) ?? defaultProv,
        testProvider: (body.testProvider as ProviderId) ?? defaultProv,
      });
      sendJson(res, 201, { workflow: wf });
      return;
    }

    const wfActionMatch = p.match(/^\/api\/workflows\/([^/]+)\/(cancel|approve|retry)$/);
    if (wfActionMatch && method === 'POST') {
      const wfId = decodeURIComponent(wfActionMatch[1]);
      const action = wfActionMatch[2];
      const body = await readBody(req);
      let updated;
      if (action === 'cancel') updated = workflows.cancel(wfId);
      else if (action === 'approve') updated = workflows.decideApproval(wfId, body.approved !== false);
      else updated = workflows.retry(wfId);

      if (!updated) {
        sendJson(res, 404, { error: 'Workflow not found.' });
        return;
      }
      sendJson(res, 200, { workflow: updated });
      return;
    }

    // Git / Files / Terminal
    if (method === 'GET' && p === '/api/git/status') {
      sendJson(res, 200, await getGitStatus(url.searchParams.get('cwd') ?? ''));
      return;
    }
    if (method === 'GET' && p === '/api/git/diff') {
      sendJson(res, 200, {
        diff: await getGitDiff(url.searchParams.get('cwd') ?? '', url.searchParams.get('file') ?? undefined),
      });
      return;
    }
    if (method === 'POST' && p === '/api/git/commit') {
      const body = await readBody(req);
      sendJson(res, 200, await commitAll(String(body.cwd ?? ''), String(body.message ?? '')));
      return;
    }
    if (method === 'POST' && p === '/api/git/revert') {
      const body = await readBody(req);
      await revertFile(String(body.cwd ?? ''), String(body.file ?? ''));
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === 'GET' && p === '/api/files/list') {
      sendJson(res, 200, {
        entries: listDirectory(url.searchParams.get('cwd') ?? '', url.searchParams.get('path') ?? ''),
      });
      return;
    }
    if (method === 'GET' && p === '/api/files/read') {
      sendJson(res, 200, readWorkspaceFile(url.searchParams.get('cwd') ?? '', url.searchParams.get('path') ?? ''));
      return;
    }
    if (method === 'POST' && p === '/api/terminal/run') {
      const body = await readBody(req);
      const sessionId = String(body.sessionId ?? 'default');
      const cwd = String(body.cwd ?? process.cwd());
      const command = String(body.command ?? '');
      const safety = checkCommandSafety(command);
      if (safety.sensitive) {
        const approval: ApprovalRequest = {
          id: crypto.randomUUID(),
          threadId: sessionId,
          source: 'terminal',
          title: 'Approval required: sensitive terminal command',
          detail: safety.reason ?? 'Potentially destructive command.',
          command,
          cwd,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        store.upsertApproval(approval);
        broadcast({ type: 'approval:updated', approval });
        broadcast({
          type: 'terminal:output',
          sessionId,
          stream: 'system',
          text: `[approval required] ${safety.reason} — confirm in the approval banner to run.\n`,
        });
        sendJson(res, 200, { ok: true, approvalRequired: true, approvalId: approval.id });
        return;
      }
      sendJson(res, 200, { ok: true, approvalRequired: false });
      terminals.runCommand({
        sessionId,
        cwd,
        command,
        onOutput: (stream, text) => broadcast({ type: 'terminal:output', sessionId, stream, text }),
        onExit: (exitCode) => broadcast({ type: 'terminal:exit', sessionId, exitCode }),
      });
      return;
    }
    if (method === 'POST' && p === '/api/terminal/kill') {
      const body = await readBody(req);
      sendJson(res, 200, { killed: terminals.kill(String(body.sessionId ?? 'default')) });
      return;
    }
    if (method === 'PATCH' && p === '/api/settings') {
      const body = await readBody(req);
      const allowed: Partial<AppSettings> = {};
      if (body.theme === 'dark' || body.theme === 'light') allowed.theme = body.theme;
      if (typeof body.defaultProvider === 'string') allowed.defaultProvider = body.defaultProvider as ProviderId;
      if (typeof body.allowRemoteAccess === 'boolean') allowed.allowRemoteAccess = body.allowRemoteAccess;
      if (typeof body.autoCheckpoints === 'boolean') allowed.autoCheckpoints = body.autoCheckpoints;
      if (body.regenerateToken === true) allowed.remoteToken = crypto.randomBytes(12).toString('hex');
      const settings = store.updateSettings(allowed);
      broadcast({ type: 'settings:updated', settings });
      sendJson(res, 200, { settings });
      return;
    }

    sendJson(res, 404, { error: `Unknown API route: ${method} ${p}` });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('CodeDock API server is running. Run `npm run dev` or `npm run build` for the web UI.');
    return;
  }
  let targetPath = path.join(DIST_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!targetPath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
    targetPath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(targetPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
  fs.createReadStream(targetPath).pipe(res);
}

async function main(): Promise<void> {
  cachedProviders = await registry.detectAll();
  await seedDefaultProject();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    if (url.pathname.startsWith('/api/')) {
      void handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? '127.0.0.1'}`);
    if (!isRemoteAllowed(req, url) || !getAuthenticatedUser(req, url)) {
      ws.close(1008, 'Unauthorized');
      return;
    }
    sockets.add(ws);
    ws.send(JSON.stringify({ type: 'snapshot', data: makeSnapshot() } satisfies ServerEvent));
    ws.on('close', () => sockets.delete(ws));
  });

  const bindHost = process.env.HOST ?? '127.0.0.1';
  server.listen(PORT, bindHost, () => {
    console.log(
      `CodeDock v${APP_VERSION} (SQLite) listening on http://${bindHost}:${PORT} | db=${store.getStorageInfo().path}`,
    );
  });

  const shutdown = () => {
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
