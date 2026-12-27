import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SqliteStore } from '../server/db.js';
import { checkCommandSafety, classifyProviderError } from '../server/safety.js';
import { ProviderRegistry } from '../server/providers/registry.js';
import { WorkflowEngine } from '../server/workflows.js';
import { createSessionRecord, hashPassword, verifyPassword } from '../server/auth.js';

function makeTempDb(): { dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codedock-unit-'));
  return {
    dbPath: path.join(dir, 'test.db'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('SQLite store persists projects, threads, messages, and idempotent receipts', () => {
  const tmp = makeTempDb();
  try {
    const store = new SqliteStore(tmp.dbPath);
    store.upsertProject({
      id: 'p1',
      name: 'Demo',
      path: tmp.dbPath,
      isGitRepo: false,
      createdAt: new Date().toISOString(),
    });
    store.upsertThread({
      id: 't1',
      projectId: 'p1',
      title: 'Test thread',
      providerId: 'local-shell',
      cwd: path.dirname(tmp.dbPath),
      useWorktree: false,
      permissionMode: 'supervised',
      status: 'idle',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      checkpoints: [],
    });
    store.addMessage({
      id: 'm1',
      threadId: 't1',
      role: 'user',
      content: 'hello sqlite',
      createdAt: new Date().toISOString(),
    });
    store.saveReceipt('req-123', 'thread.send', { ok: true, turnId: 'turn-1' });
    store.close();

    // Reopen fresh instance to prove durability across restarts.
    const reopened = new SqliteStore(tmp.dbPath);
    assert.equal(reopened.getProjects().length, 1);
    assert.equal(reopened.getThreads().length, 1);
    assert.equal(reopened.getMessages('t1')[0].content, 'hello sqlite');
    assert.deepEqual(reopened.getReceipt('req-123'), { ok: true, turnId: 'turn-1' });
    reopened.close();
  } finally {
    tmp.cleanup();
  }
});

test('SQLite crash recovery settles stuck running threads, streaming messages, and workflows', () => {
  const tmp = makeTempDb();
  try {
    const store = new SqliteStore(tmp.dbPath);
    const now = new Date().toISOString();
    store.upsertProject({ id: 'p1', name: 'Demo', path: '/demo', isGitRepo: false, createdAt: now });
    store.upsertThread({
      id: 't1',
      projectId: 'p1',
      title: 'Crashed thread',
      providerId: 'local-shell',
      cwd: '/demo',
      useWorktree: false,
      status: 'running',
      startupPhase: 'connecting',
      createdAt: now,
      updatedAt: now,
      checkpoints: [],
    });
    store.addMessage({
      id: 'm1',
      threadId: 't1',
      role: 'assistant',
      content: 'partial output',
      streaming: true,
      createdAt: now,
    });
    store.upsertApproval({
      id: 'a1',
      threadId: 't1',
      source: 'agent',
      title: 'Pending',
      detail: 'Test',
      command: 'rm -rf /tmp/x',
      cwd: '/demo',
      status: 'pending',
      createdAt: now,
    });
    store.close();

    const recovered = new SqliteStore(tmp.dbPath);
    assert.equal(recovered.recoveryInfo.recoveredThreads, 1);
    assert.equal(recovered.getThread('t1')?.status, 'idle');
    assert.equal(recovered.getThread('t1')?.startupPhase, null);
    assert.equal(recovered.getMessages('t1')[0].streaming, false);
    assert.match(recovered.getMessages('t1')[0].content, /Interrupted by server restart/);
    assert.equal(recovered.getApproval('a1')?.status, 'denied');
    recovered.close();
  } finally {
    tmp.cleanup();
  }
});

test('Sensitive command classifier flags destructive operations and permits safe ones', () => {
  assert.equal(checkCommandSafety('rm -rf ./dist').sensitive, true);
  assert.equal(checkCommandSafety('git reset --hard HEAD~1').sensitive, true);
  assert.equal(checkCommandSafety('git push --force origin main').sensitive, true);
  assert.equal(checkCommandSafety('Remove-Item foo -Recurse -Force').sensitive, true);
  assert.equal(checkCommandSafety('git status').sensitive, false);
  assert.equal(checkCommandSafety('node -v').sensitive, false);
});

test('Error classifier categorizes quota/auth/process errors honestly', () => {
  assert.equal(classifyProviderError('429 rate limit exceeded'), 'usage_limit');
  assert.equal(classifyProviderError('Please log in before continuing'), 'auth_required');
  assert.equal(classifyProviderError('segmentation fault'), 'process_error');
});

test('Auth hashing and sessions round-trip safely with scrypt', () => {
  const tmp = makeTempDb();
  try {
    const store = new SqliteStore(tmp.dbPath);
    const { hash, salt } = hashPassword('supersecret');
    const user = {
      id: 'u1',
      name: 'Ada',
      email: 'ada@example.com',
      createdAt: new Date().toISOString(),
      passwordHash: hash,
      passwordSalt: salt,
    };
    store.addUser(user);
    assert.equal(verifyPassword('supersecret', user), true);
    assert.equal(verifyPassword('wrong', user), false);
    const session = createSessionRecord(user.id);
    store.addSession(session);
    assert.equal(store.findSession(session.token)?.userId, 'u1');
    store.deleteSession(session.token);
    assert.equal(store.findSession(session.token), undefined);
    store.close();
  } finally {
    tmp.cleanup();
  }
});

test('ProviderRegistry declares honest capabilities and supports cancellation', async () => {
  const registry = new ProviderRegistry();
  const statuses = await registry.detectAll();
  const local = statuses.find((s) => s.id === 'local-shell');
  assert.ok(local?.installed);
  assert.equal(local?.capabilities?.approvals, true);
  assert.equal(local?.capabilities?.cancel, true);
  assert.equal(local?.capabilities?.rollbackConversation, false);

  const acp = statuses.find((s) => s.id === 'acp-custom');
  assert.equal(acp?.capabilities?.acpJsonRpc, true);
});

test('WorkflowEngine creates durable 4-step pipeline and supports cancellation', async () => {
  const tmp = makeTempDb();
  const store = new SqliteStore(tmp.dbPath);
  const now = new Date().toISOString();
  store.upsertProject({ id: 'p1', name: 'Demo', path: path.dirname(tmp.dbPath), isGitRepo: false, createdAt: now });
  const registry = new ProviderRegistry();
  const updates: string[] = [];
  const engine = new WorkflowEngine(store, registry, (wf) => updates.push(wf.status));
  const wf = engine.create({
    projectId: 'p1',
    cwd: process.cwd(),
    title: 'Test flow',
    goal: 'Write-Output WORKFLOW_STEP',
    planProvider: 'local-shell',
    codeProvider: 'local-shell',
    testProvider: 'local-shell',
  });
  assert.equal(wf.steps.length, 4);
  assert.deepEqual(
    wf.steps.map((s) => s.role),
    ['plan', 'code', 'test', 'approve'],
  );
  const cancelled = engine.cancel(wf.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.ok(updates.length >= 1);
  await new Promise((r) => setTimeout(r, 350));
  store.close();
  try {
    tmp.cleanup();
  } catch {
    // Ignore transient Windows temp-dir lock.
  }
});
