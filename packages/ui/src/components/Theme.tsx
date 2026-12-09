import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Mode } from "../tokens.ts";

/** A user's choice: a fixed mode, or follow the operating system. */
export type ThemePreference = Mode | "system";

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const storageKey = "tinbox.theme";

function readStored(): ThemePreference {
  if (typeof localStorage === "undefined") return "system";
  const v = localStorage.getItem(storageKey);
  return v === "light" || v === "dark" ? v : "system";
}

/**
 * Sets data-theme on <html>. With "system" the attribute is removed and the
 * prefers-color-scheme media query in tokens.css decides.
 */
export function ThemeProvider({ children, initial }: { children: ReactNode; initial?: ThemePreference }) {
  const [preference, setPref] = useState<ThemePreference>(() => initial ?? readStored());

  useEffect(() => {
    const root = document.documentElement;
    if (preference === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", preference);
  }, [preference]);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p);
    if (p === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, p);
  }, []);

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
