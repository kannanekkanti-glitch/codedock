import { useState } from 'react';
import { Download, Loader2, Lock, Mail, User } from 'lucide-react';

interface AuthScreenProps {
  demoMode: boolean;
  defaultMode: 'login' | 'signup';
  onLogin: (email: string, password: string) => Promise<void>;
  onSignup: (name: string, email: string, password: string) => Promise<void>;
  onOpenDownloads: () => void;
}

export function AuthScreen({
  demoMode,
  defaultMode,
  onLogin,
  onSignup,
  onOpenDownloads,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(defaultMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'signup') {
        await onSignup(name, email, password);
      } else {
        await onLogin(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center bg-zinc-950 p-4 text-zinc-100">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-800/90 bg-[#0d0d11] p-6 shadow-2xl">
        {/* Brand */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-bold text-white shadow-lg shadow-indigo-500/20">
            CD
          </div>
          <h1 className="mt-3 text-lg font-semibold tracking-tight text-zinc-100">
            {mode === 'login' ? 'Sign in to CodeDock' : 'Create your CodeDock account'}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {demoMode
              ? 'Sign in to access the CodeDock Cloud Preview workspace.'
              : 'Sign in with your CodeDock account to access your agents, files, and terminal.'}
          </p>
        </div>

        {/* Mode toggle */}
        <div className="mt-5 grid grid-cols-2 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`rounded-md py-1.5 font-medium transition-colors ${
              mode === 'login'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
            }}
            className={`rounded-md py-1.5 font-medium transition-colors ${
              mode === 'signup'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Create account
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          {mode === 'signup' && (
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-300">Full name</label>
              <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 focus-within:border-indigo-500">
                <User className="h-3.5 w-3.5 text-zinc-500" />
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-300">Email</label>
            <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 focus-within:border-indigo-500">
              <Mail className="h-3.5 w-3.5 text-zinc-500" />
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-zinc-300">Password</label>
            <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 focus-within:border-indigo-500">
              <Lock className="h-3.5 w-3.5 text-zinc-500" />
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {mode === 'login' ? 'Sign in to CodeDock' : 'Create CodeDock account'}
          </button>
        </form>

        <div className="mt-4 border-t border-zinc-800/80 pt-3 text-center">
          <p className="text-[10px] text-zinc-500">
            {demoMode
              ? 'Cloud Preview stores accounts locally in your browser via SHA-256.'
              : 'Accounts & sessions are stored locally with scrypt hashing.'}
          </p>
          <button
            type="button"
            onClick={onOpenDownloads}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <Download className="h-3.5 w-3.5" />
            Get CodeDock for Windows, Mac, Linux & Android
          </button>
        </div>
      </div>
    </div>
  );
}
