import { Link, Outlet, createRootRouteWithContext, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Alert, Button, Stage } from "@tinbox/ui";
import type { AppContext } from "../app/context.tsx";
import { useLang, useUseLang } from "../app/language.tsx";
import { LANGUAGES, LANGUAGE_NAMES, say } from "../lib/language.ts";
import { errorWords } from "../lib/words.ts";

/** An address that leads nowhere, or to something the member may not see: the two look alike. */
export function NotFound() {
  const lang = useLang();
  return (
    <Stage
      title={say(lang, { en: "This page does not exist", nl: "Deze pagina bestaat niet" })}
      lead={say(lang, {
        en: "It may have moved, or it may be something you cannot see.",
        nl: "Misschien is ze verhuisd, of is het iets wat je niet mag zien.",
      })}
    >
      <div>
        <Button asChild variant="primary">
          <Link to="/">{say(lang, { en: "Go to the start", nl: "Naar het begin" })}</Link>
        </Button>
      </div>
    </Stage>
  );
}

/** A screen that could not be shown: what went wrong in words, and a way on. */
export function Broken({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const lang = useLang();
  return (
    <Stage title={say(lang, { en: "This did not work", nl: "Dit is niet gelukt" })}>
      <Alert tone="error" title={errorWords(error, lang)} />
      <div>
        <Button
          variant="primary"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          {say(lang, { en: "Try again", nl: "Opnieuw proberen" })}
        </Button>
      </div>
    </Stage>
  );
}

/**
 * The languages Tinbox speaks, each by its own name, for a screen before signing in: the
 * choice is this browser's until an account says another.
 */
export function LanguageSwitch() {
  const lang = useLang();
  const use = useUseLang();
  return (
    <p className="m-0 flex gap-2">
      {LANGUAGES.filter((other) => other !== lang).map((other) => (
        <Button key={other} variant="ghost" size="sm" lang={other} onClick={() => use(other)}>
          {LANGUAGE_NAMES[other]}
        </Button>
      ))}
    </p>
  );
}

export const rootRoute = createRootRouteWithContext<AppContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: Broken,
});
