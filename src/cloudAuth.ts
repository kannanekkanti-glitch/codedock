import type { AuthSessionResponse, AuthUser } from './types';

interface CloudStoredUser extends AuthUser {
  passwordHash: string;
}

const USERS_KEY = 'codedock_cloud_users';
const SESSION_KEY = 'codedock_cloud_session';

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function loadUsers(): CloudStoredUser[] {
  try {
    const raw = window.localStorage.getItem(USERS_KEY);
    return raw ? (JSON.parse(raw) as CloudStoredUser[]) : [];
  } catch {
    return [];
  }
}

function saveUsers(users: CloudStoredUser[]): void {
  window.localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

export const cloudAuth = {
  getSession(): AuthSessionResponse | null {
    try {
      const raw = window.localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as AuthSessionResponse;
    } catch {
      return null;
    }
  },

  hasAccounts(): boolean {
    return loadUsers().length > 0;
  },

  async signup(name: string, email: string, password: string): Promise<AuthSessionResponse> {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanName.length < 2) throw new Error('Please enter your name (at least 2 characters).');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (password.length < 6) throw new Error('Password must be at least 6 characters.');

    const users = loadUsers();
    if (users.some((u) => u.email === cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }

    const passwordHash = await sha256(`${cleanEmail}:${password}`);
    const user: CloudStoredUser = {
      id: crypto.randomUUID(),
      name: cleanName,
      email: cleanEmail,
      createdAt: new Date().toISOString(),
      passwordHash,
    };
    saveUsers([...users, user]);

    const session: AuthSessionResponse = {
      user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
      token: `cloud_${crypto.randomUUID()}`,
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session;
  },

  async login(email: string, password: string): Promise<AuthSessionResponse> {
    const cleanEmail = email.trim().toLowerCase();
    const users = loadUsers();
    const user = users.find((u) => u.email === cleanEmail);
    if (!user) throw new Error('Invalid email or password.');
    const hash = await sha256(`${cleanEmail}:${password}`);
    if (hash !== user.passwordHash) throw new Error('Invalid email or password.');

    const session: AuthSessionResponse = {
      user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
      token: `cloud_${crypto.randomUUID()}`,
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session;
  },

  logout(): void {
    window.localStorage.removeItem(SESSION_KEY);
  },
};
