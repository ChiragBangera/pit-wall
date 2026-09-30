import { useSyncExternalStore } from "react";
import type { Theme } from "./colors";

type Preference = "system" | "light" | "dark";
const KEY = "pitwall.theme";
const listeners = new Set<() => void>();

function readPreference(): Preference {
  try {
    const value = localStorage.getItem(KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolve(): Theme {
  const pref = readPreference();
  return pref === "system" ? systemTheme() : pref;
}

export function applyTheme(): void {
  const pref = readPreference();
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
  listeners.forEach((l) => l());
}

export function cycleTheme(): Preference {
  const order: Preference[] = ["system", "light", "dark"];
  const next = order[(order.indexOf(readPreference()) + 1) % order.length] ?? "system";
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    /* storage unavailable */
  }
  applyTheme();
  return next;
}

export function themePreference(): Preference {
  return readPreference();
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => {
    listeners.delete(callback);
    media.removeEventListener("change", callback);
  };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, resolve, () => "light" as Theme);
}

export function usePreference(): Preference {
  return useSyncExternalStore(subscribe, readPreference, () => "system" as Preference);
}
