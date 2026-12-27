// Sensitive command classifier — never auto-approves destructive operations.

export interface SafetyCheckResult {
  sensitive: boolean;
  reason?: string;
}

const SENSITIVE_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force)\b/i, reason: 'Recursive forced file deletion (`rm -rf`)' },
  { regex: /\bdel\b.*(\/s|\/q)/i, reason: 'Recursive or quiet file deletion (`del`)' },
  { regex: /\brmdir\b.*\/s/i, reason: 'Recursive directory deletion (`rmdir /s`)' },
  { regex: /\bRemove-Item\b.*(-Recurse|-Force)/i, reason: 'Recursive/forced PowerShell deletion (`Remove-Item`)' },
  { regex: /\bgit\s+reset\s+--hard\b/i, reason: 'Hard Git reset can discard uncommitted work (`git reset --hard`)' },
  { regex: /\bgit\s+clean\s+-[a-zA-Z]*f/i, reason: 'Forced Git clean deletes untracked files (`git clean -f`)' },
  { regex: /\bgit\s+push\b.*(--force|-f\b)/i, reason: 'Force-pushing rewrites remote Git history (`git push --force`)' },
  { regex: /\bgit\s+checkout\s+--\s+\./i, reason: 'Overwrites all local working tree changes (`git checkout -- .`)' },
  { regex: /\bsudo\b/i, reason: 'Elevated administrator execution (`sudo`)' },
  { regex: /\b(format|diskpart|mkfs|dd\s+if=|shutdown|reboot)\b/i, reason: 'System-level disk or power command' },
  { regex: /\b(curl|wget)\b.*\|\s*(sh|bash|zsh|pwsh|powershell)/i, reason: 'Piping remote script directly into a shell' },
  { regex: /\bnpm\s+install\s+-g\b/i, reason: 'Global npm package modification (`npm install -g`)' },
];

export function checkCommandSafety(command: string): SafetyCheckResult {
  const trimmed = command.trim();
  if (!trimmed) return { sensitive: false };
  for (const rule of SENSITIVE_PATTERNS) {
    if (rule.regex.test(trimmed)) {
      return { sensitive: true, reason: rule.reason };
    }
  }
  return { sensitive: false };
}

export function classifyProviderError(output: string): 'usage_limit' | 'auth_required' | 'process_error' {
  const text = output.toLowerCase();
  if (
    text.includes('rate limit') ||
    text.includes('quota') ||
    text.includes('too many requests') ||
    text.includes('429') ||
    text.includes('usage limit')
  ) {
    return 'usage_limit';
  }
  if (
    text.includes('not logged in') ||
    text.includes('please log in') ||
    text.includes('unauthorized') ||
    text.includes('api key') ||
    text.includes('authentication') ||
    text.includes('sign in')
  ) {
    return 'auth_required';
  }
  return 'process_error';
}
