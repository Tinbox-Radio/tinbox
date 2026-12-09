import { Link, Outlet, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { Badge, Nav, NavItem, Panel } from "@tinbox/ui";

function Shell() {
  return (
    <div className="grid min-h-screen grid-cols-[220px_1fr]">
      <aside className="border-r border-line bg-subtle p-3">
        <div className="px-2 pb-4 text-title">Tinbox</div>
        <Nav aria-label="Main">
          <NavItem asChild>
            <Link to="/" activeProps={{ "aria-current": "page" }}>
              On air
            </Link>
          </NavItem>
        </Nav>
      </aside>
      <main className="p-6">
        <Outlet />
      </main>
    </div>
  );
}

function OnAir() {
  return (
    <Panel title="On air" actions={<Badge tone="ok">Scaffold</Badge>}>
      <p className="text-text-secondary">The web app shell. Screens arrive in their own pull requests.</p>
    </Panel>
  );
}

const rootRoute = createRootRoute({ component: Shell });
const onAirRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: OnAir });

export const router = createRouter({ routeTree: rootRoute.addChildren([onAirRoute]) });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
