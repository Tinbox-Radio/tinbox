import { Outlet, createRoute, redirect } from "@tanstack/react-router";
import { useCallback } from "react";
import { isSignedOut } from "../api/client.ts";
import { chooseLanguage } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { useAccountLang } from "../app/language.tsx";
import type { Lang } from "../lib/language.ts";
import { meQuery } from "../app/queries.ts";
import { rootRoute } from "./root.tsx";

/**
 * Everything that needs someone signed in hangs under this route. Nobody signed in: off to the
 * sign-in screen, which leads back here afterwards.
 */
export const authedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "authed",
  beforeLoad: async ({ context, location }) => {
    try {
      return { me: await context.queryClient.ensureQueryData(meQuery(context.api)) };
    } catch (error) {
      if (isSignedOut(error)) throw redirect({ to: "/sign-in", search: { next: location.href } });
      throw error;
    }
  },
  component: Authed,
});

/**
 * Somebody signed in reads Tinbox in the language their account says; an account that says none
 * yet keeps the one they signed in with.
 */
function Authed() {
  const api = useApi();
  const { me } = authedRoute.useRouteContext();
  // Best effort: an account that could not keep it now is given it at the next sign-in.
  const keep = useCallback(
    (lang: Lang) => {
      void chooseLanguage(api, lang).catch(() => undefined);
    },
    [api],
  );
  useAccountLang(me.language, keep);
  return <Outlet />;
}
