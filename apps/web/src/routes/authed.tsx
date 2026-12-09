import { Outlet, createRoute, redirect } from "@tanstack/react-router";
import { isSignedOut } from "../api/client.ts";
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
  component: Outlet,
});
