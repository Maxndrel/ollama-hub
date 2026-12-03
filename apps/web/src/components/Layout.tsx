import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useRunNotifications } from "../lib/run-notifications";
import { useNotificationPermission } from "../lib/useNotificationPermission";
import { GatewayBanner } from "./GatewayBanner";

const LINKS = [
  { to: "/", label: "Status", end: true },
  { to: "/chat", label: "Chat", end: false },
  { to: "/models", label: "Models", end: false },
  { to: "/agents", label: "Agents", end: false },
  { to: "/runs", label: "Runs", end: false },
  { to: "/settings", label: "Settings", end: false },
] as const;

export function Layout(): React.ReactNode {
  const { logout } = useAuth();
  const { permission, request } = useNotificationPermission();
  useRunNotifications(permission === "granted");

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <header className="flex items-center gap-4 border-b border-slate-800 bg-slate-900 px-4 py-3 md:w-56 md:flex-col md:items-stretch md:border-r md:border-b-0">
        <span className="font-semibold">Ollama Hub</span>
        <nav className="flex flex-1 gap-1 overflow-x-auto md:flex-col">
          {LINKS.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                `rounded px-3 py-1.5 text-sm whitespace-nowrap ${
                  isActive ? "bg-slate-700 text-white" : "text-slate-300 hover:bg-slate-800"
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        {permission === "default" ? (
          <button
            type="button"
            onClick={() => {
              void request();
            }}
            className="rounded px-3 py-1.5 text-sm whitespace-nowrap text-slate-300 hover:bg-slate-800"
          >
            Enable notifications
          </button>
        ) : null}
        <button
          type="button"
          onClick={logout}
          className="rounded px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
        >
          Log out
        </button>
      </header>
      <main className="flex-1 p-4 md:p-8">
        <GatewayBanner />
        <Outlet />
      </main>
    </div>
  );
}
