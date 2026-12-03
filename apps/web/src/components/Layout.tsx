import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useRunNotifications } from "../lib/run-notifications";
import { useNotificationPermission, type NotifyPermission } from "../lib/useNotificationPermission";
import { Ambient } from "./Ambient";
import { Icon, type IconName } from "./Icon";
import { LaneMark } from "./LaneMark";
import { LaneStrip } from "./LaneStrip";

interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: IconName;
  readonly end: boolean;
}

const STATUS: NavItem = { to: "/", label: "Status", icon: "status", end: true };
const CHAT: NavItem = { to: "/chat", label: "Chat", icon: "chat", end: false };
const RUNS: NavItem = { to: "/runs", label: "Runs", icon: "runs", end: false };
const MODELS: NavItem = { to: "/models", label: "Models", icon: "models", end: false };
const AGENTS: NavItem = { to: "/agents", label: "Agents", icon: "agents", end: false };
const SETTINGS: NavItem = { to: "/settings", label: "Settings", icon: "settings", end: false };

const RAIL: readonly NavItem[] = [STATUS, CHAT, MODELS, AGENTS, RUNS, SETTINGS];
const TABS: readonly NavItem[] = [STATUS, CHAT, RUNS, MODELS];
const MORE: readonly NavItem[] = [AGENTS, SETTINGS];

const ROW =
  "flex w-full items-center gap-3 rounded-xl px-3 text-slate-300 transition hover:bg-raised/70 hover:text-paper";
const RAIL_SIZE = "min-h-10 text-sm";
const SHEET_SIZE = "min-h-12 text-base";

function rowClass(size: string): (state: { isActive: boolean }) => string {
  return ({ isActive }) =>
    `${ROW} ${size} ${isActive ? "bg-raised text-paper shadow-[inset_3px_0_0_var(--color-ember)]" : ""}`;
}

function tabClass({ isActive }: { isActive: boolean }): string {
  return `relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
    isActive ? "text-ember" : "text-slate-400"
  }`;
}

function ActiveTick(): React.ReactNode {
  return (
    <span
      aria-hidden="true"
      className="absolute top-0 h-0.5 w-8 rounded-full bg-ember shadow-[0_0_10px_var(--color-ember)]"
    />
  );
}

function NotifyControl({
  permission,
  onEnable,
  size,
}: {
  readonly permission: NotifyPermission;
  readonly onEnable: () => void;
  readonly size: string;
}): React.ReactNode {
  if (permission === "default") {
    return (
      <button type="button" onClick={onEnable} className={`${ROW} ${size}`}>
        <Icon name="bell" />
        Enable notifications
      </button>
    );
  }
  if (permission === "denied") {
    return (
      <p className="px-3 py-1 text-xs text-slate-400">
        Notifications are blocked. Allow them in the browser site settings.
      </p>
    );
  }
  return null;
}

export function Layout(): React.ReactNode {
  const { logout } = useAuth();
  const { permission, request } = useNotificationPermission();
  useRunNotifications(permission === "granted");

  const { pathname } = useLocation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const moreActive = MORE.some((item) => pathname.startsWith(item.to));

  useEffect(() => {
    if (!sheetOpen) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setSheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [sheetOpen]);

  const closeSheet = (): void => {
    setSheetOpen(false);
  };
  const enableNotifications = (): void => {
    void request();
  };

  return (
    <div className="relative isolate min-h-screen md:flex">
      <Ambient />
      <aside className="hidden w-60 shrink-0 flex-col gap-6 border-r border-rule bg-panel/50 p-4 backdrop-blur md:sticky md:top-0 md:flex md:h-screen">
        <div className="flex items-center gap-2.5 px-3 pt-2 text-ember">
          <LaneMark className="h-3.5 w-8" />
          <span className="text-lg font-semibold text-paper">Ollama Hub</span>
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
          {RAIL.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={rowClass(RAIL_SIZE)}>
              {({ isActive }) => (
                <>
                  <Icon name={item.icon} filled={isActive} className="h-5 w-5" />
                  {item.label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-1">
          <NotifyControl permission={permission} onEnable={enableNotifications} size={RAIL_SIZE} />
          <button type="button" onClick={logout} className={`${ROW} ${RAIL_SIZE}`}>
            <Icon name="logout" />
            Log out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <LaneStrip />
        <main className="flex-1 px-4 py-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:py-8 md:pb-8">
          <div key={pathname} className="page-in">
            <Outlet />
          </div>
        </main>
      </div>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-ink/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {TABS.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={tabClass}>
            {({ isActive }) => (
              <>
                {isActive ? <ActiveTick /> : null}
                <Icon name={item.icon} filled={isActive} className="h-6 w-6" />
                {item.label}
              </>
            )}
          </NavLink>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={() => {
            setSheetOpen(true);
          }}
          className={tabClass({ isActive: moreActive })}
        >
          {moreActive ? <ActiveTick /> : null}
          <Icon name="more" filled={moreActive} className="h-6 w-6" />
          More
        </button>
      </nav>

      {sheetOpen ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={closeSheet}
            className="absolute inset-0 bg-black/60"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More"
            className="sheet-in absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-rule bg-panel px-3 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-rule" />
            <div className="space-y-1">
              {MORE.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={closeSheet}
                  className={rowClass(SHEET_SIZE)}
                >
                  <Icon name={item.icon} />
                  {item.label}
                </NavLink>
              ))}
              <NotifyControl
                permission={permission}
                onEnable={() => {
                  closeSheet();
                  enableNotifications();
                }}
                size={SHEET_SIZE}
              />
              <button
                type="button"
                onClick={() => {
                  closeSheet();
                  logout();
                }}
                className={`${ROW} ${SHEET_SIZE}`}
              >
                <Icon name="logout" />
                Log out
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
