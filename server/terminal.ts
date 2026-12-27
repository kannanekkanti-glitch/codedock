import { execFile, spawn, type ChildProcess } from 'node:child_process';

export class TerminalManager {
  private sessions = new Map<string, ChildProcess>();

  runCommand(options: {
    sessionId: string;
    cwd: string;
    command: string;
    onOutput: (stream: 'stdout' | 'stderr' | 'system', text: string) => void;
    onExit: (code: number | null) => void;
  }): void {
    this.kill(options.sessionId);
    const trimmed = options.command.trim();
    if (!trimmed) {
      options.onExit(0);
      return;
    }

    options.onOutput('system', `$ ${trimmed}\n`);

    const isWin = process.platform === 'win32';
    const shell = isWin ? 'powershell.exe' : '/bin/sh';
    const args = isWin ? ['-NoProfile', '-NonInteractive', '-Command', trimmed] : ['-c', trimmed];

    const proc = spawn(shell, args, {
      cwd: options.cwd,
      env: { ...process.env },
      windowsHide: true,
    });

    this.sessions.set(options.sessionId, proc);

    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      this.sessions.delete(options.sessionId);
      options.onExit(code);
    };

    proc.stdout?.on('data', (buf: Buffer) => options.onOutput('stdout', buf.toString('utf8')));
    proc.stderr?.on('data', (buf: Buffer) => options.onOutput('stderr', buf.toString('utf8')));
    proc.on('error', (err) => {
      options.onOutput('stderr', `${err.message}\n`);
      finish(1);
    });
    proc.on('close', (code) => finish(code));
  }

  kill(sessionId: string): boolean {
    const proc = this.sessions.get(sessionId);
    if (!proc) return false;
    this.sessions.delete(sessionId);
    try {
      if (process.platform === 'win32' && proc.pid) {
        const killer = execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        killer.unref();
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      proc.kill();
    }
    return true;
  }
}
