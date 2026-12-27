import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  ApprovalRequest,
  Checkpoint,
  Project,
  ServerStorageInfo,
  Thread,
  ThreadMessage,
  Workflow,
  WorkflowStep,
} from '../src/types.js';
import type { StoredSession, StoredUser } from './auth.js';

function defaultSettings(): AppSettings {
  return {
    theme: 'dark',
    defaultProvider: 'local-shell',
    allowRemoteAccess: false,
    remoteHost: '127.0.0.1',
    remoteToken: crypto.randomBytes(12).toString('hex'),
    autoCheckpoints: true,
  };
}

function resolveDataDir(): string {
  if (process.env.CODEDOCK_DATA_DIR) {
    const dir = path.resolve(process.env.CODEDOCK_DATA_DIR);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  const preferred = path.join(os.homedir(), '.codedock');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    // Verify writable inside restricted environments.
    const probe = path.join(preferred, '.write-probe');
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    return preferred;
  } catch {
    const fallback = path.join(process.cwd(), '.codedock-data');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

export class SqliteStore {
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;
  public readonly recoveryInfo: { recoveredThreads: number; recoveredWorkflows: number };

  constructor(customDbPath?: string) {
    if (customDbPath) {
      this.dbPath = path.resolve(customDbPath);
      this.dataDir = path.dirname(this.dbPath);
      fs.mkdirSync(this.dataDir, { recursive: true });
    } else {
      this.dataDir = resolveDataDir();
      this.dbPath = path.join(this.dataDir, 'codedock.db');
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.migrateLegacyJsonIfEmpty();
    this.recoveryInfo = this.recoverAfterCrash();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        is_git_repo INTEGER NOT NULL DEFAULT 0,
        default_branch TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        provider_session_id TEXT,
        model TEXT,
        cwd TEXT NOT NULL,
        use_worktree INTEGER NOT NULL DEFAULT 0,
        worktree_branch TEXT,
        permission_mode TEXT NOT NULL DEFAULT 'supervised',
        startup_phase TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        label TEXT NOT NULL,
        git_ref TEXT,
        files_changed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        turn_id TEXT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        provider_id TEXT,
        tool_calls_json TEXT,
        streaming INTEGER NOT NULL DEFAULT 0,
        exit_code INTEGER,
        duration_ms INTEGER,
        error INTEGER NOT NULL DEFAULT 0,
        error_kind TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        provider_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        cwd TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS workflow_steps (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        order_index INTEGER NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        output TEXT NOT NULL DEFAULT '',
        error TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_steps ON workflow_steps(workflow_id, order_index);

      CREATE TABLE IF NOT EXISTS command_receipts (
        request_id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    const existing = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('app') as
      | { value: string }
      | undefined;
    if (!existing) {
      this.db
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
        .run('app', JSON.stringify(defaultSettings()));
    }
  }

  private migrateLegacyJsonIfEmpty(): void {
    const projectCount = (
      this.db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }
    ).c;
    const userCount = (
      this.db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }
    ).c;
    if (projectCount > 0 || userCount > 0) return;

    const legacyFile = path.join(this.dataDir, 'state.json');
    if (!fs.existsSync(legacyFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(legacyFile, 'utf8')) as {
        projects?: Project[];
        threads?: Thread[];
        messages?: Record<string, ThreadMessage[]>;
        settings?: AppSettings;
        users?: StoredUser[];
        sessions?: StoredSession[];
      };

      for (const u of raw.users ?? []) this.addUser(u);
      for (const s of raw.sessions ?? []) this.addSession(s);
      for (const p of raw.projects ?? []) this.upsertProject(p);
      for (const t of raw.threads ?? []) this.upsertThread(t);
      for (const list of Object.values(raw.messages ?? {})) {
        for (const m of list) this.addMessage(m);
      }
      if (raw.settings) this.updateSettings(raw.settings);
    } catch {
      // Ignore corrupt legacy JSON.
    }
  }

  /** Crash recovery: settle any stuck running threads/messages/workflows on server boot. */
  private recoverAfterCrash(): { recoveredThreads: number; recoveredWorkflows: number } {
    const threadRes = this.db
      .prepare(
        "UPDATE threads SET status = 'idle', startup_phase = NULL, updated_at = ? WHERE status IN ('running', 'waiting_approval')",
      )
      .run(new Date().toISOString());

    this.db
      .prepare(
        "UPDATE messages SET streaming = 0, error = 1, content = CASE WHEN content = '' THEN '[Interrupted by server restart]' ELSE content || '\n\n[Interrupted by server restart]' END WHERE streaming = 1",
      )
      .run();

    this.db
      .prepare(
        "UPDATE approvals SET status = 'denied', resolved_at = ? WHERE status = 'pending'",
      )
      .run(new Date().toISOString());

    const wfRes = this.db
      .prepare(
        "UPDATE workflows SET status = 'failed', updated_at = ? WHERE status = 'running'",
      )
      .run(new Date().toISOString());

    this.db
      .prepare(
        "UPDATE workflow_steps SET status = 'failed', error = COALESCE(error, 'Interrupted by server restart'), updated_at = ? WHERE status = 'running'",
      )
      .run(new Date().toISOString());

    return {
      recoveredThreads: Number(threadRes.changes ?? 0),
      recoveredWorkflows: Number(wfRes.changes ?? 0),
    };
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getStorageInfo(): ServerStorageInfo {
    return {
      engine: 'sqlite',
      path: this.dbPath,
      recoveredThreads: this.recoveryInfo.recoveredThreads,
      recoveredWorkflows: this.recoveryInfo.recoveredWorkflows,
    };
  }

  close(): void {
    this.db.close();
  }

  flush(): void {
    // SQLite writes are already synchronous & durable per statement.
  }

  // ---- Idempotent command receipts ----
  getReceipt(requestId: string): Record<string, unknown> | null {
    const row = this.db
      .prepare('SELECT response_json FROM command_receipts WHERE request_id = ?')
      .get(requestId) as { response_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.response_json) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  saveReceipt(requestId: string, command: string, response: Record<string, unknown>): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO command_receipts (request_id, command, response_json, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(requestId, command, JSON.stringify(response), new Date().toISOString());
  }

  // ---- Settings ----
  getSettings(): AppSettings {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('app') as
      | { value: string }
      | undefined;
    if (!row) return defaultSettings();
    try {
      return { ...defaultSettings(), ...(JSON.parse(row.value) as Partial<AppSettings>) };
    } catch {
      return defaultSettings();
    }
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const next = { ...this.getSettings(), ...patch };
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('app', JSON.stringify(next));
    return next;
  }

  // ---- Auth ----
  getUsers(): StoredUser[] {
    const rows = this.db
      .prepare('SELECT id, name, email, password_hash, password_salt, created_at FROM users')
      .all() as Array<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      password_salt: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      passwordHash: r.password_hash,
      passwordSalt: r.password_salt,
      createdAt: r.created_at,
    }));
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const r = this.db
      .prepare('SELECT id, name, email, password_hash, password_salt, created_at FROM users WHERE LOWER(email) = ?')
      .get(email.trim().toLowerCase()) as
      | {
          id: string;
          name: string;
          email: string;
          password_hash: string;
          password_salt: string;
          created_at: string;
        }
      | undefined;
    if (!r) return undefined;
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      passwordHash: r.password_hash,
      passwordSalt: r.password_salt,
      createdAt: r.created_at,
    };
  }

  findUserById(id: string): StoredUser | undefined {
    const r = this.db
      .prepare('SELECT id, name, email, password_hash, password_salt, created_at FROM users WHERE id = ?')
      .get(id) as
      | {
          id: string;
          name: string;
          email: string;
          password_hash: string;
          password_salt: string;
          created_at: string;
        }
      | undefined;
    if (!r) return undefined;
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      passwordHash: r.password_hash,
      passwordSalt: r.password_salt,
      createdAt: r.created_at,
    };
  }

  addUser(user: StoredUser): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO users (id, name, email, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(user.id, user.name, user.email.toLowerCase(), user.passwordHash, user.passwordSalt, user.createdAt);
  }

  addSession(session: StoredSession): void {
    this.db
      .prepare('DELETE FROM sessions WHERE expires_at <= ?')
      .run(new Date().toISOString());
    this.db
      .prepare('INSERT OR REPLACE INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(session.token, session.userId, session.createdAt, session.expiresAt);
  }

  findSession(token: string): StoredSession | undefined {
    const r = this.db
      .prepare('SELECT token, user_id, created_at, expires_at FROM sessions WHERE token = ?')
      .get(token) as
      | { token: string; user_id: string; created_at: string; expires_at: string }
      | undefined;
    if (!r) return undefined;
    if (Date.parse(r.expires_at) <= Date.now()) {
      this.deleteSession(token);
      return undefined;
    }
    return { token: r.token, userId: r.user_id, createdAt: r.created_at, expiresAt: r.expires_at };
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  // ---- Projects ----
  getProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT id, name, path, is_git_repo, default_branch, created_at FROM projects ORDER BY created_at DESC')
      .all() as Array<{
      id: string;
      name: string;
      path: string;
      is_git_repo: number;
      default_branch: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      path: r.path,
      isGitRepo: Boolean(r.is_git_repo),
      defaultBranch: r.default_branch ?? undefined,
      createdAt: r.created_at,
    }));
  }

  getProject(id: string): Project | undefined {
    return this.getProjects().find((p) => p.id === id);
  }

  upsertProject(project: Project): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO projects (id, name, path, is_git_repo, default_branch, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        project.id,
        project.name,
        project.path,
        project.isGitRepo ? 1 : 0,
        project.defaultBranch ?? null,
        project.createdAt,
      );
  }

  deleteProject(id: string): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  // ---- Checkpoints ----
  private getCheckpointsForThread(threadId: string): Checkpoint[] {
    const rows = this.db
      .prepare(
        'SELECT id, thread_id, turn_id, label, git_ref, files_changed, created_at FROM checkpoints WHERE thread_id = ? ORDER BY created_at DESC LIMIT 25',
      )
      .all(threadId) as Array<{
      id: string;
      thread_id: string;
      turn_id: string;
      label: string;
      git_ref: string | null;
      files_changed: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      turnId: r.turn_id,
      label: r.label,
      gitRef: r.git_ref ?? undefined,
      filesChanged: r.files_changed,
      createdAt: r.created_at,
    }));
  }

  addCheckpoint(cp: Checkpoint): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO checkpoints (id, thread_id, turn_id, label, git_ref, files_changed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(cp.id, cp.threadId, cp.turnId, cp.label, cp.gitRef ?? null, cp.filesChanged, cp.createdAt);
  }

  // ---- Threads ----
  getThreads(): Thread[] {
    const rows = this.db
      .prepare(
        'SELECT id, project_id, title, provider_id, provider_session_id, model, cwd, use_worktree, worktree_branch, permission_mode, startup_phase, status, created_at, updated_at FROM threads ORDER BY updated_at DESC',
      )
      .all() as Array<{
      id: string;
      project_id: string;
      title: string;
      provider_id: string;
      provider_session_id: string | null;
      model: string | null;
      cwd: string;
      use_worktree: number;
      worktree_branch: string | null;
      permission_mode: string;
      startup_phase: string | null;
      status: string;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      providerId: r.provider_id as Thread['providerId'],
      providerSessionId: r.provider_session_id ?? undefined,
      model: r.model ?? undefined,
      cwd: r.cwd,
      useWorktree: Boolean(r.use_worktree),
      worktreeBranch: r.worktree_branch ?? undefined,
      permissionMode: 'supervised',
      startupPhase: (r.startup_phase as Thread['startupPhase']) ?? null,
      status: r.status as Thread['status'],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      checkpoints: this.getCheckpointsForThread(r.id),
    }));
  }

  getThread(id: string): Thread | undefined {
    return this.getThreads().find((t) => t.id === id);
  }

  upsertThread(thread: Thread): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO threads
        (id, project_id, title, provider_id, provider_session_id, model, cwd, use_worktree, worktree_branch, permission_mode, startup_phase, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        thread.id,
        thread.projectId,
        thread.title,
        thread.providerId,
        thread.providerSessionId ?? null,
        thread.model ?? null,
        thread.cwd,
        thread.useWorktree ? 1 : 0,
        thread.worktreeBranch ?? null,
        thread.permissionMode ?? 'supervised',
        thread.startupPhase ?? null,
        thread.status,
        thread.createdAt,
        thread.updatedAt,
      );
    for (const cp of thread.checkpoints ?? []) {
      this.addCheckpoint(cp);
    }
  }

  deleteThread(id: string): void {
    this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
  }

  // ---- Messages ----
  getMessages(threadId: string): ThreadMessage[] {
    const rows = this.db
      .prepare(
        'SELECT id, thread_id, turn_id, role, content, provider_id, tool_calls_json, streaming, exit_code, duration_ms, error, error_kind, created_at FROM messages WHERE thread_id = ? ORDER BY created_at ASC',
      )
      .all(threadId) as Array<{
      id: string;
      thread_id: string;
      turn_id: string | null;
      role: string;
      content: string;
      provider_id: string | null;
      tool_calls_json: string | null;
      streaming: number;
      exit_code: number | null;
      duration_ms: number | null;
      error: number;
      error_kind: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      turnId: r.turn_id ?? undefined,
      role: r.role as ThreadMessage['role'],
      content: r.content,
      providerId: (r.provider_id as ThreadMessage['providerId']) ?? undefined,
      toolCalls: r.tool_calls_json ? JSON.parse(r.tool_calls_json) : undefined,
      streaming: Boolean(r.streaming),
      exitCode: r.exit_code,
      durationMs: r.duration_ms ?? undefined,
      error: Boolean(r.error),
      errorKind: (r.error_kind as ThreadMessage['errorKind']) ?? undefined,
      createdAt: r.created_at,
    }));
  }

  getAllMessages(): Record<string, ThreadMessage[]> {
    const map: Record<string, ThreadMessage[]> = {};
    for (const t of this.getThreads()) {
      map[t.id] = this.getMessages(t.id);
    }
    return map;
  }

  addMessage(msg: ThreadMessage): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO messages
        (id, thread_id, turn_id, role, content, provider_id, tool_calls_json, streaming, exit_code, duration_ms, error, error_kind, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.id,
        msg.threadId,
        msg.turnId ?? null,
        msg.role,
        msg.content,
        msg.providerId ?? null,
        msg.toolCalls ? JSON.stringify(msg.toolCalls) : null,
        msg.streaming ? 1 : 0,
        msg.exitCode ?? null,
        msg.durationMs ?? null,
        msg.error ? 1 : 0,
        msg.errorKind ?? null,
        msg.createdAt,
      );
  }

  updateMessage(
    threadId: string,
    messageId: string,
    updater: (msg: ThreadMessage) => ThreadMessage,
  ): ThreadMessage | undefined {
    const current = this.getMessages(threadId).find((m) => m.id === messageId);
    if (!current) return undefined;
    const next = updater(current);
    this.addMessage(next);
    return next;
  }

  // ---- Approvals ----
  getApprovals(): ApprovalRequest[] {
    const rows = this.db
      .prepare(
        'SELECT id, thread_id, source, title, detail, command, cwd, provider_id, status, created_at, resolved_at FROM approvals ORDER BY created_at DESC LIMIT 50',
      )
      .all() as Array<{
      id: string;
      thread_id: string | null;
      source: string;
      title: string;
      detail: string;
      command: string;
      cwd: string;
      provider_id: string | null;
      status: string;
      created_at: string;
      resolved_at: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id ?? undefined,
      source: r.source as ApprovalRequest['source'],
      title: r.title,
      detail: r.detail,
      command: r.command,
      cwd: r.cwd,
      providerId: (r.provider_id as ApprovalRequest['providerId']) ?? undefined,
      status: r.status as ApprovalRequest['status'],
      createdAt: r.created_at,
      resolvedAt: r.resolved_at ?? undefined,
    }));
  }

  getApproval(id: string): ApprovalRequest | undefined {
    return this.getApprovals().find((a) => a.id === id);
  }

  upsertApproval(a: ApprovalRequest): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO approvals
        (id, thread_id, source, title, detail, command, cwd, provider_id, status, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        a.id,
        a.threadId ?? null,
        a.source,
        a.title,
        a.detail,
        a.command,
        a.cwd,
        a.providerId ?? null,
        a.status,
        a.createdAt,
        a.resolvedAt ?? null,
      );
  }

  // ---- Durable Workflows ----
  private getStepsForWorkflow(workflowId: string): WorkflowStep[] {
    const rows = this.db
      .prepare(
        'SELECT id, workflow_id, order_index, role, title, provider_id, status, attempts, max_retries, output, error, updated_at FROM workflow_steps WHERE workflow_id = ? ORDER BY order_index ASC',
      )
      .all(workflowId) as Array<{
      id: string;
      workflow_id: string;
      order_index: number;
      role: string;
      title: string;
      provider_id: string;
      status: string;
      attempts: number;
      max_retries: number;
      output: string;
      error: string | null;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      workflowId: r.workflow_id,
      orderIndex: r.order_index,
      role: r.role as WorkflowStep['role'],
      title: r.title,
      providerId: r.provider_id as WorkflowStep['providerId'],
      status: r.status as WorkflowStep['status'],
      attempts: r.attempts,
      maxRetries: r.max_retries,
      output: r.output,
      error: r.error ?? undefined,
      updatedAt: r.updated_at,
    }));
  }

  getWorkflows(): Workflow[] {
    const rows = this.db
      .prepare(
        'SELECT id, project_id, title, goal, cwd, status, created_at, updated_at FROM workflows ORDER BY created_at DESC LIMIT 30',
      )
      .all() as Array<{
      id: string;
      project_id: string;
      title: string;
      goal: string;
      cwd: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      goal: r.goal,
      cwd: r.cwd,
      status: r.status as Workflow['status'],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      steps: this.getStepsForWorkflow(r.id),
    }));
  }

  getWorkflow(id: string): Workflow | undefined {
    return this.getWorkflows().find((w) => w.id === id);
  }

  upsertWorkflow(wf: Workflow): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO workflows (id, project_id, title, goal, cwd, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(wf.id, wf.projectId, wf.title, wf.goal, wf.cwd, wf.status, wf.createdAt, wf.updatedAt);
    for (const s of wf.steps) {
      this.upsertWorkflowStep(s);
    }
  }

  upsertWorkflowStep(s: WorkflowStep): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO workflow_steps
        (id, workflow_id, order_index, role, title, provider_id, status, attempts, max_retries, output, error, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        s.id,
        s.workflowId,
        s.orderIndex,
        s.role,
        s.title,
        s.providerId,
        s.status,
        s.attempts,
        s.maxRetries,
        s.output,
        s.error ?? null,
        s.updatedAt,
      );
  }

  getSnapshot() {
    return {
      storage: this.getStorageInfo(),
      projects: this.getProjects(),
      threads: this.getThreads(),
      messages: this.getAllMessages(),
      approvals: this.getApprovals(),
      workflows: this.getWorkflows(),
      settings: this.getSettings(),
    };
  }
}
