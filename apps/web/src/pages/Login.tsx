import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { Ambient } from "../components/Ambient";
import { LaneMark } from "../components/LaneMark";
import { buttonClass, FIELD } from "../components/ui";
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
    <div className="relative isolate flex min-h-screen items-center justify-center p-6">
      <Ambient />
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="page-in w-full max-w-sm space-y-8 rounded-3xl border border-rule bg-panel/70 p-8 backdrop-blur"
      >
        <div className="space-y-4">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-ember/15 text-ember ring-1 ring-ember/30">
            <LaneMark className="h-4 w-10" />
          </span>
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
              className={FIELD}
            />
          </label>
          {error !== null && <p className="text-sm text-flare">{error}</p>}
          <button
            type="submit"
            disabled={busy || token.trim() === ""}
            className={`${buttonClass("primary")} min-h-12 w-full`}
          >
            Log in
          </button>
        </div>
      </form>
    </div>
  );
}
