import { useQuery } from "@tanstack/react-query";
import { Icon } from "../components/Icon";
import { buttonClass, PageHeader, Panel } from "../components/ui";
import { apiGet } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAmbient } from "../lib/preferences";
import { healthSchema } from "../lib/schemas";
import { currentPermission, type NotifyPermission } from "../lib/useNotificationPermission";

function describePermission(permission: NotifyPermission): string {
  switch (permission) {
    case "granted":
      return "On. You get a notification when a run needs approval, finishes or fails while this window is not in front.";
    case "denied":
      return "Blocked. Allow notifications for this address in the browser site settings, then reload.";
    case "default":
      return "Off. Choose Enable notifications in the sidebar, or in the More menu on a phone.";
    case "unsupported":
      return "This browser does not support notifications.";
  }
}

function Switch({
  checked,
  label,
  onChange,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly onChange: (next: boolean) => void;
}): React.ReactNode {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        onChange(!checked);
      }}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
        checked ? "bg-ember" : "bg-rule"
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-paper shadow transition-transform ${
          checked ? "translate-x-5" : ""
        }`}
      />
    </button>
  );
}

export function Settings(): React.ReactNode {
  const { logout } = useAuth();
  const [ambient, setAmbient] = useAmbient();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiGet("/health", healthSchema),
    refetchInterval: 10_000,
  });

  return (
    <section className="max-w-2xl space-y-5">
      <PageHeader title="Settings" icon="settings" subtitle="Preferences for this browser." />

      <Panel title="Appearance" icon="sparkles" className="rise">
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <p className="font-medium">Ambient motion</p>
            <p className="text-sm text-slate-400">
              The drifting glows and rising embers behind the app. Turn it off to save GPU power and
              battery.
            </p>
          </div>
          <Switch checked={ambient} label="Ambient motion" onChange={setAmbient} />
        </div>
      </Panel>

      <Panel title="Notifications" icon="bell" className="rise">
        <p className="text-sm text-slate-300">{describePermission(currentPermission())}</p>
      </Panel>

      <Panel title="Gateway" icon="cpu" className="rise">
        {health.isSuccess ? (
          <p className="text-sm text-slate-300">
            Version {health.data.version}, reachable at this address.
          </p>
        ) : (
          <p className="text-sm text-slate-400">
            {health.isPending ? "Checking..." : "The gateway is not reachable."}
          </p>
        )}
      </Panel>

      <Panel title="Session" icon="shield" className="rise">
        <div className="flex flex-wrap items-center gap-4">
          <p className="min-w-0 flex-1 text-sm text-slate-300">
            Your access token is kept for this browser tab only and is cleared when you close it.
          </p>
          <button type="button" onClick={logout} className={buttonClass("secondary")}>
            <Icon name="logout" className="h-4 w-4" />
            Log out
          </button>
        </div>
      </Panel>
    </section>
  );
}
