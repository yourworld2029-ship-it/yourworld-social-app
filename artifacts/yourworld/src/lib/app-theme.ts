import { useCallback, useEffect, useState } from "react";

export type AppTheme = "system" | "light" | "dark";

export const APP_THEME_STORAGE_KEY = "app_theme";
export const APP_THEME_EVENT = "yourworld:app-theme-change";

export function isAppTheme(value: string | null): value is AppTheme {
  return value === "system" || value === "light" || value === "dark";
}

export function resolveAppTheme(theme: AppTheme, prefersDark: boolean): "light" | "dark" {
  if (theme === "system") return prefersDark ? "dark" : "light";
  return theme;
}

function readAppTheme(): AppTheme {
  if (typeof window === "undefined") return "dark";
  try {
    const storedTheme = window.localStorage.getItem(APP_THEME_STORAGE_KEY);
    return isAppTheme(storedTheme) ? storedTheme : "dark";
  } catch {
    return "dark";
  }
}

function applyAppTheme(theme: AppTheme) {
  if (typeof window === "undefined") return;
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const appearance = resolveAppTheme(theme, prefersDark);
  const root = window.document.documentElement;
  root.dataset.appTheme = appearance;
  root.classList.toggle("dark", appearance === "dark");
  root.style.colorScheme = appearance;
}

export function useAppTheme() {
  const [theme, setThemeState] = useState<AppTheme>("dark");

  useEffect(() => {
    const syncTheme = () => {
      const nextTheme = readAppTheme();
      setThemeState(nextTheme);
      applyAppTheme(nextTheme);
    };
    syncTheme();

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemThemeChange = () => {
      if (readAppTheme() === "system") applyAppTheme("system");
    };
    window.addEventListener(APP_THEME_EVENT, syncTheme);
    window.addEventListener("storage", syncTheme);
    mediaQuery.addEventListener("change", onSystemThemeChange);
    return () => {
      window.removeEventListener(APP_THEME_EVENT, syncTheme);
      window.removeEventListener("storage", syncTheme);
      mediaQuery.removeEventListener("change", onSystemThemeChange);
    };
  }, []);

  const setTheme = useCallback((nextTheme: AppTheme) => {
    try {
      window.localStorage.setItem(APP_THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Keep the selection active for this session if storage is unavailable.
    }
    setThemeState(nextTheme);
    applyAppTheme(nextTheme);
    window.dispatchEvent(new Event(APP_THEME_EVENT));
  }, []);

  return { theme, setTheme };
}

/** Runs before stylesheets paint so a saved light preference does not flash dark. */
export const APP_THEME_BOOTSTRAP_SCRIPT =
  'try{var t=localStorage.getItem("app_theme");var d=t==="dark"||(t!=="light"&&(t!=="system"||matchMedia("(prefers-color-scheme: dark)").matches));var r=document.documentElement;r.dataset.appTheme=d?"dark":"light";r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}catch(e){}';
