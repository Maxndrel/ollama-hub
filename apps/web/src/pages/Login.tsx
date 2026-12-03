import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { LaneMark } from "../components/LaneMark";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

export function Login(): React.ReactNode {
  const { authed, login } = useAuth();
  const [token, setTokenValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (authed) {
    return <Navigate to="/" replace />;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(token.trim());
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError("That token was not accepted.");
      } else if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError("Something went wrong. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="w-full max-w-sm space-y-8"
      >
        <div className="space-y-3">
          <LaneMark className="h-4 w-10 text-orchid" />
          <h1 className="text-4xl font-semibold tracking-tight">Ollama Hub</h1>
          <p className="font-serif text-lg leading-relaxed text-slate-300">
            Chat with your local models and run agents on this machine.
          </p>
        </div>
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm text-slate-300">Access token</span>
            <input
              type="password"
              value={token}
              onChange={(event) => {
                setTokenValue(event.target.value);
              }}
              autoComplete="current-password"
              className="w-full rounded-lg border border-rule bg-panel px-3 py-3 text-base"
            />
          </label>
          {error !== null && <p className="text-sm text-flare">{error}</p>}
          <button
            type="submit"
            disabled={busy || token.trim() === ""}
            className="min-h-12 w-full rounded-lg bg-orchid px-3 py-3 font-semibold text-ink disabled:opacity-50"
          >
            Log in
          </button>
        </div>
      </form>
    </div>
  );
}
