import { Link, Outlet, createRootRouteWithContext, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Alert, Button, Stage } from "@tinbox/ui";
import type { AppContext } from "../app/context.tsx";
import { errorWords } from "../lib/words.ts";

/** An address that leads nowhere, or to something the member may not see: the two look alike. */
export function NotFound() {
  return (
    <Stage title="This page does not exist" lead="It may have moved, or it may be something you cannot see.">
      <div>
        <Button asChild variant="primary">
          <Link to="/">Go to the start</Link>
        </Button>
      </div>
    </Stage>
  );
}

/** A screen that could not be shown: what went wrong in words, and a way on. */
export function Broken({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <Stage title="This did not work">
      <Alert tone="error" title={errorWords(error)} />
      <div>
        <Button
          variant="primary"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          Try again
        </Button>
      </div>
    </Stage>
  );
}

export const rootRoute = createRootRouteWithContext<AppContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: Broken,
});
