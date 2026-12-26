import fs from 'node:fs';
import path from 'node:path';
import type { FileEntry } from '../src/types.js';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-server',
  'release',
  '.next',
  '.vite',
  '__pycache__',
]);

const MAX_FILE_BYTES = 512 * 1024;

function resolveSafe(rootDir: string, relativePath: string): string {
  const root = path.resolve(rootDir);
  const target = path.resolve(root, relativePath || '.');
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('Path escapes project root.');
  }
  return target;
}

export function listDirectory(rootDir: string, relativePath = ''): FileEntry[] {
  const target = resolveSafe(rootDir, relativePath);
  if (!fs.existsSync(target)) return [];
  const dirents = fs.readdirSync(target, { withFileTypes: true });
  const entries: FileEntry[] = [];

  for (const dirent of dirents) {
    if (dirent.isDirectory() && IGNORED_DIRS.has(dirent.name)) continue;
    const full = path.join(target, dirent.name);
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    let size: number | undefined;
    if (dirent.isFile()) {
      try {
        size = fs.statSync(full).size;
      } catch {
        size = undefined;
      }
    }
    entries.push({
      name: dirent.name,
      path: full,
      relativePath: rel,
      type: dirent.isDirectory() ? 'directory' : 'file',
      size,
    });
  }

  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function readWorkspaceFile(
  rootDir: string,
  relativePath: string,
): { content: string; truncated: boolean; binary: boolean; size: number } {
  const target = resolveSafe(rootDir, relativePath);
  const stat = fs.statSync(target);
  if (!stat.isFile()) {
    throw new Error('Selected path is not a file.');
  }
  const readSize = Math.min(stat.size, MAX_FILE_BYTES);
  const fd = fs.openSync(target, 'r');
  try {
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, 0);
    // Quick binary check using null byte scan.
    const binary = buffer.subarray(0, Math.min(readSize, 4096)).includes(0);
    if (binary) {
      return { content: '', truncated: false, binary: true, size: stat.size };
    }
    return {
      content: buffer.toString('utf8'),
      truncated: stat.size > MAX_FILE_BYTES,
      binary: false,
      size: stat.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function validateProjectDirectory(dirPath: string): { path: string; name: string } {
  const trimmed = dirPath.trim();
  if (!trimmed) throw new Error('Folder path is required.');
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Directory does not exist: ${resolved}`);
  }
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }
  return {
    path: resolved,
    name: path.basename(resolved) || resolved,
  };
}
