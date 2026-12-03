import { useSyncExternalStore } from "react";

const AMBIENT_KEY = "hub.ambient";
const CHANGE_EVENT = "hub-preferences";

let fallback = true;

/** Ambient motion is on unless the user turned it off in Settings. */
export function readAmbient(): boolean {
  try {
    return localStorage.getItem(AMBIENT_KEY) !== "off";
  } catch {
    // Storage can be unavailable (for example in private windows).
    return fallback;
  }
}

export function writeAmbient(on: boolean): void {
  fallback = on;
  try {
    localStorage.setItem(AMBIENT_KEY, on ? "on" : "off");
  } catch {
    // The choice then lasts until the page is reloaded.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useAmbient(): readonly [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, readAmbient, () => true);
  return [on, writeAmbient] as const;
}
