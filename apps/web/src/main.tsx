import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "@tinbox/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { browserApi } from "./api/client.ts";
import { ApiProvider } from "./app/context.tsx";
import { LanguageProvider } from "./app/language.tsx";
import { createQueries, wayBackAfterSignIn } from "./app/queries.ts";
import { createAppRouter } from "./router.tsx";
import { authedRoute } from "./routes/authed.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

const api = browserApi();
const queries = createQueries();
const router = createAppRouter({ api, queryClient: queries.client });

// A session that ends while a screen is open: forget what was read and ask to sign in again,
// with the way back. The listener lives as long as the page does.
queries.onSignedOut(() => {
  // `location` is where the browser is going, `matches` the screen that is still open.
  const { matches, location } = router.state;
  const forMembers = matches.some((match) => match.routeId === authedRoute.id);
  const next = wayBackAfterSignIn(forMembers, location);
  if (next === null) return;
  queries.client.clear();
  void router.navigate({ to: "/sign-in", search: { next } });
});

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queries.client}>
        <ApiProvider api={api}>
          <LanguageProvider>
            <RouterProvider router={router} />
          </LanguageProvider>
        </ApiProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
