import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { StateStore } from './store.js';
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
import { AgentRunner, detectProviders } from './providers.js';
import { TerminalManager } from './terminal.js';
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
  AuthUser,
  Project,
  ProviderId,
  ProviderStatus,
  ServerEvent,
  Thread,
  ThreadMessage,
} from '../src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.basename(path.dirname(__dirname)) === 'dist-server'
  ? path.resolve(__dirname, '..', '..')
  : path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number.parseInt(process.env.PORT ?? '4317', 10);
const APP_VERSION = '0.1.0';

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

const store = new StateStore();
const runner = new AgentRunner();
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

function makeSnapshot(): AppSnapshot {
  const snap = store.getSnapshot();
  return {
    version: APP_VERSION,
    platform: `${process.platform}-${process.arch}`,
    hostname: os.hostname(),
    lanUrls: getLanUrls(PORT),
    projects: snap.projects,
    threads: snap.threads,
    messages: snap.messages,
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
    status: 'idle',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    checkpoints: [],
  };
  store.upsertThread(thread);

  const installedCount = cachedProviders.filter((p) => p.installed && !p.builtIn).length;
  store.addMessage({
    id: crypto.randomUUID(),
    threadId: thread.id,
    role: 'system',
    content:
      installedCount > 0
        ? `Ready! Detected ${installedCount} external coding agent CLI(s) plus the built-in Local Shell runner. Pick a provider in the composer below or open Diff / Files / Terminal / Preview on the right.`
        : 'Ready! No external coding agent CLIs were detected on PATH yet — you can run commands right away with the built-in Local Shell provider, or install Claude Code / Codex / OpenCode / Gemini CLI and click Rescan in Settings.',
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

const SESSION_COOKIE = 'codedock_session';

function extractSessionToken(req: http.IncomingMessage, url: URL): string {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) return cookies[SESSION_COOKIE];
  const headerToken = req.headers['x-codedock-session'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const qToken = url.searchParams.get('session');
  if (qToken) return qToken;
  return '';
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
  const maxAge = 30 * 24 * 60 * 60;
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`,
  );
}

function clearSessionCookie(res: http.ServerResponse): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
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
  const token =
    req.headers['x-codedock-token'] ??
    url.searchParams.get('token') ??
    '';
  return token === settings.remoteToken;
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const method = req.method ?? 'GET';
  const p = url.pathname;

  if (!isRemoteAllowed(req, url)) {
    sendJson(res, 403, { error: 'Remote access denied. Enable it in Settings and pass a valid token.' });
    return;
  }

  try {
    // Public auth endpoints
    if (method === 'GET' && p === '/api/auth/me') {
      const user = getAuthenticatedUser(req, url);
      if (!user) {
        sendJson(res, 401, {
          error: 'Not signed in.',
          hasAccounts: store.getUsers().length > 0,
        });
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
      const validationError = validateSignup(name, email, password);
      if (validationError) {
        sendJson(res, 400, { error: validationError });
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

    // All workspace endpoints require an authenticated CodeDock account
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
      cachedProviders = await detectProviders();
      sendJson(res, 200, { providers: cachedProviders });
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
      const projectId = String(body.projectId ?? '');
      const project = store.getProject(projectId);
      if (!project) {
        sendJson(res, 404, { error: 'Project not found.' });
        return;
      }
      const id = crypto.randomUUID();
      const useWorktree = Boolean(body.useWorktree) && project.isGitRepo;
      let cwd = project.path;
      let worktreeBranch: string | undefined;

      if (useWorktree) {
        const wt = await createWorktree(
          project.path,
          path.join(store.getDataDir(), 'worktrees'),
          id,
        );
        cwd = wt.cwd;
        worktreeBranch = wt.branch;
      }

      const providerId = (String(body.providerId ?? store.getSettings().defaultProvider) as ProviderId);
      const title = String(body.title ?? '').trim() || 'New thread';
      const now = new Date().toISOString();
      const thread: Thread = {
        id,
        projectId: project.id,
        title,
        providerId,
        cwd,
        useWorktree,
        worktreeBranch,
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
      runner.stop(id);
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
      if (!prompt) {
        sendJson(res, 400, { error: 'Prompt cannot be empty.' });
        return;
      }

      const providerId = (typeof body.providerId === 'string'
        ? body.providerId
        : thread.providerId) as ProviderId;
      const provider = cachedProviders.find((pr) => pr.id === providerId);
      const turnId = crypto.randomUUID();
      const now = new Date().toISOString();

      const autoTitle =
        thread.title === 'New thread' || thread.title === 'Welcome thread'
          ? prompt.slice(0, 48) + (prompt.length > 48 ? '…' : '')
          : thread.title;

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

      const assistantMsg: ThreadMessage = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        turnId,
        role: 'assistant',
        content: '',
        providerId,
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
        updatedAt: now,
      };
      store.upsertThread(runningThread);
      broadcast({ type: 'thread:updated', thread: runningThread });

      sendJson(res, 200, { ok: true, turnId });

      runner.run({
        threadId: thread.id,
        providerId,
        providerPath: provider?.path,
        cwd: thread.cwd,
        prompt,
        onChunk: (delta) => {
          store.updateMessage(thread.id, assistantMsg.id, (m) => ({
            ...m,
            content: m.content + delta,
          }));
          broadcast({
            type: 'message:chunk',
            threadId: thread.id,
            messageId: assistantMsg.id,
            delta,
          });
        },
        onExit: async (code, durationMs, failed) => {
          const finalMsg = store.updateMessage(thread.id, assistantMsg.id, (m) => ({
            ...m,
            content: m.content || (failed ? 'Command exited with an error.' : '(completed with no output)'),
            streaming: false,
            exitCode: code,
            durationMs,
            error: failed,
          }));
          if (finalMsg) {
            broadcast({ type: 'message:done', threadId: thread.id, message: finalMsg });
          }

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
              checkpoints = [cp, ...checkpoints].slice(0, 20);
            }
          }

          const doneThread: Thread = {
            ...latestThread,
            status: failed ? 'error' : 'idle',
            checkpoints,
            updatedAt: new Date().toISOString(),
          };
          store.upsertThread(doneThread);
          broadcast({ type: 'thread:updated', thread: doneThread });
        },
      });
      return;
    }

    const stopMatch = p.match(/^\/api\/threads\/([^/]+)\/stop$/);
    if (stopMatch && method === 'POST') {
      const id = decodeURIComponent(stopMatch[1]);
      const stopped = runner.stop(id);
      const thread = store.getThread(id);
      if (thread && thread.status === 'running') {
        const next: Thread = { ...thread, status: 'idle', updatedAt: new Date().toISOString() };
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
      const thread = store.getThread(id);
      const cp = thread?.checkpoints.find((c) => c.id === cpId);
      if (!thread || !cp || !cp.gitRef) {
        sendJson(res, 404, { error: 'Checkpoint not found.' });
        return;
      }
      await restoreCheckpoint(thread.cwd, cp.gitRef);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && p === '/api/git/status') {
      const cwd = url.searchParams.get('cwd') ?? '';
      sendJson(res, 200, await getGitStatus(cwd));
      return;
    }

    if (method === 'GET' && p === '/api/git/diff') {
      const cwd = url.searchParams.get('cwd') ?? '';
      const file = url.searchParams.get('file') ?? undefined;
      sendJson(res, 200, { diff: await getGitDiff(cwd, file) });
      return;
    }

    if (method === 'POST' && p === '/api/git/commit') {
      const body = await readBody(req);
      const result = await commitAll(String(body.cwd ?? ''), String(body.message ?? ''));
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && p === '/api/git/revert') {
      const body = await readBody(req);
      await revertFile(String(body.cwd ?? ''), String(body.file ?? ''));
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && p === '/api/files/list') {
      const cwd = url.searchParams.get('cwd') ?? '';
      const rel = url.searchParams.get('path') ?? '';
      sendJson(res, 200, { entries: listDirectory(cwd, rel) });
      return;
    }

    if (method === 'GET' && p === '/api/files/read') {
      const cwd = url.searchParams.get('cwd') ?? '';
      const rel = url.searchParams.get('path') ?? '';
      sendJson(res, 200, readWorkspaceFile(cwd, rel));
      return;
    }

    if (method === 'POST' && p === '/api/terminal/run') {
      const body = await readBody(req);
      const sessionId = String(body.sessionId ?? 'default');
      const cwd = String(body.cwd ?? process.cwd());
      const command = String(body.command ?? '');
      sendJson(res, 200, { ok: true });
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
      const sessionId = String(body.sessionId ?? 'default');
      sendJson(res, 200, { killed: terminals.kill(sessionId) });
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
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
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
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
  });
  fs.createReadStream(targetPath).pipe(res);
}

async function main(): Promise<void> {
  cachedProviders = await detectProviders();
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
    console.log(`CodeDock server listening on http://${bindHost}:${PORT}`);
  });

  const shutdown = () => {
    store.flush();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
