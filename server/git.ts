import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import type { Checkpoint, GitChangedFile, GitStatusSummary } from '../src/types.js';

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[], allowFail = false): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    });
    return { stdout: stdout ?? '', stderr: stderr ?? '', code: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number; message?: string };
    if (allowFail) {
      return {
        stdout: e.stdout ?? '',
        stderr: e.stderr ?? e.message ?? '',
        code: typeof e.code === 'number' ? e.code : 1,
      };
    }
    throw new Error(e.stderr?.trim() || e.message || 'git command failed');
  }
}

export async function isGitRepository(dir: string): Promise<{ isRepo: boolean; branch?: string }> {
  if (!fs.existsSync(dir)) return { isRepo: false };
  const res = await runGit(dir, ['rev-parse', '--is-inside-work-tree'], true);
  if (res.code !== 0 || res.stdout.trim() !== 'true') {
    return { isRepo: false };
  }
  const branchRes = await runGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], true);
  return { isRepo: true, branch: branchRes.stdout.trim() || 'HEAD' };
}

export async function getGitStatus(cwd: string): Promise<GitStatusSummary> {
  const repo = await isGitRepository(cwd);
  if (!repo.isRepo) {
    return {
      isGitRepo: false,
      branch: '',
      ahead: 0,
      behind: 0,
      files: [],
      totalAdditions: 0,
      totalDeletions: 0,
    };
  }

  const [statusRes, numstatUnstaged, numstatStaged, aheadBehind, lastCommitRes] = await Promise.all([
    runGit(cwd, ['status', '--porcelain=v1', '-uall'], true),
    runGit(cwd, ['diff', '--numstat'], true),
    runGit(cwd, ['diff', '--cached', '--numstat'], true),
    runGit(cwd, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'], true),
    runGit(cwd, ['log', '-1', '--pretty=%h %s'], true),
  ]);

  const statMap = new Map<string, { add: number; del: number }>();
  for (const raw of [numstatUnstaged.stdout, numstatStaged.stdout]) {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [addStr, delStr, ...rest] = line.split('\t');
      const filePath = rest.join('\t');
      if (!filePath) continue;
      const prev = statMap.get(filePath) ?? { add: 0, del: 0 };
      prev.add += Number.parseInt(addStr, 10) || 0;
      prev.del += Number.parseInt(delStr, 10) || 0;
      statMap.set(filePath, prev);
    }
  }

  const files: GitChangedFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let filePath = line.slice(3).trim();
    if (filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop()!.trim();
    }
    let status: GitChangedFile['status'] = 'M';
    if (x === '?' && y === '?') status = '?';
    else if (x === 'A' || y === 'A') status = 'A';
    else if (x === 'D' || y === 'D') status = 'D';
    else if (x === 'R' || y === 'R') status = 'R';
    else if (x === 'U' || y === 'U') status = 'U';

    const stats = statMap.get(filePath) ?? { add: 0, del: 0 };
    totalAdditions += stats.add;
    totalDeletions += stats.del;

    files.push({
      path: filePath,
      status,
      staged: x !== ' ' && x !== '?',
      additions: stats.add,
      deletions: stats.del,
    });
  }

  let ahead = 0;
  let behind = 0;
  if (aheadBehind.code === 0) {
    const parts = aheadBehind.stdout.trim().split(/\s+/);
    ahead = Number.parseInt(parts[0] ?? '0', 10) || 0;
    behind = Number.parseInt(parts[1] ?? '0', 10) || 0;
  }

  return {
    isGitRepo: true,
    branch: repo.branch || 'HEAD',
    ahead,
    behind,
    files,
    totalAdditions,
    totalDeletions,
    lastCommit: lastCommitRes.code === 0 ? lastCommitRes.stdout.trim() : undefined,
  };
}

export async function getGitDiff(cwd: string, filePath?: string): Promise<string> {
  const repo = await isGitRepository(cwd);
  if (!repo.isRepo) return '';

  if (filePath) {
    const [unstaged, staged] = await Promise.all([
      runGit(cwd, ['diff', '--', filePath], true),
      runGit(cwd, ['diff', '--cached', '--', filePath], true),
    ]);
    const combined = [staged.stdout.trim(), unstaged.stdout.trim()].filter(Boolean).join('\n');
    if (combined) return combined;

    // Untracked file preview as unified diff.
    const fullPath = path.resolve(cwd, filePath);
    if (fullPath.startsWith(path.resolve(cwd)) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      return [
        `diff --git a/${filePath} b/${filePath}`,
        'new file mode 100644',
        `--- /dev/null`,
        `+++ b/${filePath}`,
        `@@ -0,0 +1,${lines.length} @@`,
        ...lines.map((l) => `+${l}`),
      ].join('\n');
    }
    return '';
  }

  const [staged, unstaged] = await Promise.all([
    runGit(cwd, ['diff', '--cached'], true),
    runGit(cwd, ['diff'], true),
  ]);
  return [staged.stdout.trim(), unstaged.stdout.trim()].filter(Boolean).join('\n\n');
}

export async function commitAll(cwd: string, message: string): Promise<{ hash: string; summary: string }> {
  const cleanMessage = message.trim();
  if (!cleanMessage) {
    throw new Error('Commit message is required.');
  }
  await runGit(cwd, ['add', '-A']);
  const commitRes = await runGit(cwd, ['commit', '-m', cleanMessage]);
  const hashRes = await runGit(cwd, ['rev-parse', '--short', 'HEAD'], true);
  return {
    hash: hashRes.stdout.trim(),
    summary: commitRes.stdout.trim() || `Committed: ${cleanMessage}`,
  };
}

export async function revertFile(cwd: string, filePath: string): Promise<void> {
  const status = await runGit(cwd, ['status', '--porcelain', '--', filePath], true);
  if (status.stdout.startsWith('??')) {
    const fullPath = path.resolve(cwd, filePath);
    if (fullPath.startsWith(path.resolve(cwd)) && fs.existsSync(fullPath)) {
      fs.rmSync(fullPath, { recursive: true, force: true });
    }
    return;
  }
  await runGit(cwd, ['reset', 'HEAD', '--', filePath], true);
  await runGit(cwd, ['checkout', '--', filePath]);
}

export async function createWorktree(
  repoDir: string,
  worktreesRoot: string,
  threadId: string,
): Promise<{ cwd: string; branch: string }> {
  const branch = `codedock/${threadId.slice(0, 8)}`;
  const targetDir = path.join(worktreesRoot, `${path.basename(repoDir)}-${threadId.slice(0, 8)}`);
  fs.mkdirSync(worktreesRoot, { recursive: true });
  await runGit(repoDir, ['worktree', 'add', '-b', branch, targetDir]);
  return { cwd: targetDir, branch };
}

export async function createCheckpointSnapshot(
  cwd: string,
  threadId: string,
  turnId: string,
  label: string,
): Promise<Checkpoint | null> {
  const repo = await isGitRepository(cwd);
  if (!repo.isRepo) return null;

  const status = await getGitStatus(cwd);
  // Create a hidden ref without moving HEAD or mutating the user's branch.
  const stashRes = await runGit(cwd, ['stash', 'create'], true);
  let refHash = stashRes.stdout.trim();
  if (!refHash) {
    const headRes = await runGit(cwd, ['rev-parse', 'HEAD'], true);
    refHash = headRes.stdout.trim();
  }
  if (!refHash) return null;

  const id = `cp_${turnId.slice(0, 8)}`;
  const gitRef = `refs/codedock/checkpoints/${threadId}/${id}`;
  await runGit(cwd, ['update-ref', gitRef, refHash], true);

  return {
    id,
    threadId,
    turnId,
    label,
    gitRef,
    createdAt: new Date().toISOString(),
    filesChanged: status.files.length,
  };
}

export async function restoreCheckpoint(cwd: string, gitRef: string): Promise<void> {
  const repo = await isGitRepository(cwd);
  if (!repo.isRepo) throw new Error('Not a Git repository.');
  const exists = await runGit(cwd, ['rev-parse', '--verify', gitRef], true);
  if (exists.code !== 0) {
    throw new Error('Checkpoint ref no longer exists.');
  }
  await runGit(cwd, ['checkout', gitRef, '--', '.']);
}
