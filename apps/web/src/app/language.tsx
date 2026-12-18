import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { browserLang, isLang, type Lang } from "../lib/language.ts";

/**
 * The language a person reads Tinbox in. Signed in, it is their own setting, kept on their
 * account (`/api/me`), so it follows them to another browser. Before that, and until they
 * choose, it is the one this browser chose last, else the browser's own language.
 */
const KEY = "tinbox.language";

export function rememberedLang(): Lang | null {
  try {
    const kept = localStorage.getItem(KEY);
    return isLang(kept) ? kept : null;
  } catch {
    return null;
  }
}

function rememberLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // A browser that keeps nothing asks the account, or the browser's language, next time.
  }
}

interface LanguageState {
  lang: Lang;
  /** Reads Tinbox in this language from now on, in this browser. */
  use: (lang: Lang) => void;
}

const LanguageContext = createContext<LanguageState | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => rememberedLang() ?? browserLang(navigator.languages));
  const use = useCallback((chosen: Lang) => {
    rememberLang(chosen);
    setLang(chosen);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === "nl" ? "nl-BE" : "en-GB";
  }, [lang]);
  const state = useMemo(() => ({ lang, use }), [lang, use]);
  return <LanguageContext.Provider value={state}>{children}</LanguageContext.Provider>;
}

function useLanguageState(): LanguageState {
  const state = useContext(LanguageContext);
  if (!state) throw new Error("the language is read inside <LanguageProvider>");
  return state;
}

/** The language the screen speaks. */
export const useLang = (): Lang => useLanguageState().lang;

/** Changes the language of the screen (the account's setting is the caller's to save). */
export const useUseLang = (): ((lang: Lang) => void) => useLanguageState().use;

/**
 * Takes the language the account says, each time it says another one. An account that says
 * none yet is given the one the screen speaks (`keep`), which the person chose before signing
 * in or which their browser speaks: from then on it follows them to every browser. A choice
 * made on this screen goes to the account too, so the two meet again.
 */
export function useAccountLang(chosen: Lang | null, keep: (lang: Lang) => void): void {
  const { lang, use } = useLanguageState();
  const taken = useRef<Lang | null>(null);
  useEffect(() => {
    if (chosen === null) {
      if (taken.current === null) {
        taken.current = lang;
        keep(lang);
      }
      return;
    }
    if (chosen === taken.current) return;
    taken.current = chosen;
    use(chosen);
  }, [chosen, lang, keep, use]);
}
