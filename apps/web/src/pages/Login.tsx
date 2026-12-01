import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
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
    <div className="flex min-h-screen items-center justify-center p-4">
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="w-full max-w-sm space-y-4 rounded-lg border border-slate-800 bg-slate-900 p-6"
      >
        <h1 className="text-lg font-semibold">Ollama Hub</h1>
        <label className="block text-sm">
          <span className="mb-1 block text-slate-300">Access token</span>
          <input
            type="password"
            value={token}
            onChange={(event) => {
              setTokenValue(event.target.value);
            }}
            autoComplete="current-password"
            className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2"
          />
        </label>
        {error !== null && <p className="text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={busy || token.trim() === ""}
          className="w-full rounded bg-sky-500 px-3 py-2 font-medium text-slate-950 disabled:opacity-50"
        >
          Log in
        </button>
      </form>
    </div>
  );
}
