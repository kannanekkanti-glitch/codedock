import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type {
  AppSettings,
  Project,
  Thread,
  ThreadMessage,
} from '../src/types.js';
import type { StoredSession, StoredUser } from './auth.js';

export interface PersistedState {
  projects: Project[];
  threads: Thread[];
  messages: Record<string, ThreadMessage[]>;
  settings: AppSettings;
  users: StoredUser[];
  sessions: StoredSession[];
}

const DATA_DIR = process.env.CODEDOCK_DATA_DIR
  ? path.resolve(process.env.CODEDOCK_DATA_DIR)
  : path.join(os.homedir(), '.codedock');
const FALLBACK_DATA_DIR = path.join(process.cwd(), '.codedock-data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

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

function defaultState(): PersistedState {
  return {
    projects: [],
    threads: [],
    messages: {},
    settings: defaultSettings(),
    users: [],
    sessions: [],
  };
}

export class StateStore {
  private state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      const candidate = fs.existsSync(STATE_FILE)
        ? STATE_FILE
        : path.join(FALLBACK_DATA_DIR, 'state.json');
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        return {
          projects: Array.isArray(parsed.projects) ? parsed.projects : [],
          threads: Array.isArray(parsed.threads)
            ? parsed.threads.map((t) => ({
                ...t,
                status: 'idle',
                checkpoints: Array.isArray(t.checkpoints) ? t.checkpoints : [],
              }))
            : [],
          messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
          settings: {
            ...defaultSettings(),
            ...(parsed.settings ?? {}),
          },
          users: Array.isArray(parsed.users) ? parsed.users : [],
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        };
      }
    } catch {
      // Corrupt state falls back to a clean default store.
    }
    return defaultState();
  }

  private activeDir = DATA_DIR;
  private activeFile = STATE_FILE;

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      fs.mkdirSync(this.activeDir, { recursive: true });
      const tmp = `${this.activeFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.activeFile);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (this.activeDir !== FALLBACK_DATA_DIR && (code === 'EPERM' || code === 'EACCES')) {
        this.activeDir = FALLBACK_DATA_DIR;
        this.activeFile = path.join(FALLBACK_DATA_DIR, 'state.json');
        fs.mkdirSync(this.activeDir, { recursive: true });
        const tmp = `${this.activeFile}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
        fs.renameSync(tmp, this.activeFile);
        return;
      }
      throw err;
    }
  }

  scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this.flush();
      } catch (err) {
        console.error('Failed to persist state:', err);
      }
    }, 150);
  }

  getDataDir(): string {
    return this.activeDir;
  }

  getSnapshot() {
    return {
      projects: this.state.projects,
      threads: this.state.threads,
      messages: this.state.messages,
      settings: this.state.settings,
    };
  }

  getProjects(): Project[] {
    return this.state.projects;
  }

  getProject(id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id);
  }

  upsertProject(project: Project): void {
    const idx = this.state.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) this.state.projects[idx] = project;
    else this.state.projects.unshift(project);
    this.scheduleSave();
  }

  deleteProject(id: string): void {
    const removedThreadIds = this.state.threads
      .filter((t) => t.projectId === id)
      .map((t) => t.id);
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    this.state.threads = this.state.threads.filter((t) => t.projectId !== id);
    for (const tid of removedThreadIds) {
      delete this.state.messages[tid];
    }
    this.scheduleSave();
  }

  getThreads(): Thread[] {
    return this.state.threads;
  }

  getThread(id: string): Thread | undefined {
    return this.state.threads.find((t) => t.id === id);
  }

  upsertThread(thread: Thread): void {
    const idx = this.state.threads.findIndex((t) => t.id === thread.id);
    if (idx >= 0) this.state.threads[idx] = thread;
    else this.state.threads.unshift(thread);
    if (!this.state.messages[thread.id]) {
      this.state.messages[thread.id] = [];
    }
    this.scheduleSave();
  }

  deleteThread(id: string): void {
    this.state.threads = this.state.threads.filter((t) => t.id !== id);
    delete this.state.messages[id];
    this.scheduleSave();
  }

  getMessages(threadId: string): ThreadMessage[] {
    return this.state.messages[threadId] ?? [];
  }

  addMessage(msg: ThreadMessage): void {
    if (!this.state.messages[msg.threadId]) {
      this.state.messages[msg.threadId] = [];
    }
    this.state.messages[msg.threadId].push(msg);
    this.scheduleSave();
  }

  updateMessage(
    threadId: string,
    messageId: string,
    updater: (msg: ThreadMessage) => ThreadMessage,
  ): ThreadMessage | undefined {
    const list = this.state.messages[threadId];
    if (!list) return undefined;
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx < 0) return undefined;
    const next = updater(list[idx]);
    list[idx] = next;
    this.scheduleSave();
    return next;
  }

  getSettings(): AppSettings {
    return this.state.settings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
    };
    this.flush();
    return this.state.settings;
  }

  getUsers(): StoredUser[] {
    return this.state.users;
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const lower = email.trim().toLowerCase();
    return this.state.users.find((u) => u.email.toLowerCase() === lower);
  }

  findUserById(id: string): StoredUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  addUser(user: StoredUser): void {
    this.state.users.push(user);
    this.flush();
  }

  addSession(session: StoredSession): void {
    const now = Date.now();
    this.state.sessions = this.state.sessions.filter(
      (s) => Date.parse(s.expiresAt) > now,
    );
    this.state.sessions.push(session);
    this.flush();
  }

  findSession(token: string): StoredSession | undefined {
    const now = Date.now();
    const session = this.state.sessions.find((s) => s.token === token);
    if (!session) return undefined;
    if (Date.parse(session.expiresAt) <= now) {
      this.deleteSession(token);
      return undefined;
    }
    return session;
  }

  deleteSession(token: string): void {
    this.state.sessions = this.state.sessions.filter((s) => s.token !== token);
    this.flush();
  }
}
