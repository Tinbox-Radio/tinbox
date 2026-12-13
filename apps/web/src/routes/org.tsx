import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  createRoute,
  notFound,
  redirect,
  useLocation,
  useMatches,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import {
  Brand,
  Button,
  Frame,
  Menu,
  MenuChoice,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Nav,
  NavGroup,
  NavItem,
  SidebarFoot,
  Stage,
  Switcher,
  useTheme,
  type ThemePreference,
} from "@tinbox/ui";
import type { OrgHome, Station } from "../api/orgs.ts";
import { signOut, type Me, type OrgOfMine } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { LiveDock, LivePlayerProvider } from "./live-player.tsx";
import { FIRST_PAGE, WALL_PAGE, currentPage, pagesFor } from "../app/pages.ts";
import { orgQuery } from "../app/queries.ts";
import { pickOrg, rememberOrg, rememberedOrg } from "../app/remember.ts";
import { counted } from "../lib/words.ts";
import { authedRoute } from "./authed.tsx";

/** "/": on to the organisation looked at last, or the first one. */
export const homeRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: "/",
  beforeLoad: ({ context }) => {
    const org = pickOrg(context.me.orgs, rememberedOrg());
    if (org !== null) throw redirect({ to: "/o/$org", params: { org: org.slug } });
  },
  component: NoOrganisation,
});

/** Signed in, and a member of nothing: an account whose organisation took its membership away. */
function NoOrganisation() {
  const { me } = authedRoute.useRouteContext();
  const leave = useSignOut();
  return (
    <Stage
      title="No organisation yet"
      lead={`You are signed in as ${me.user.email}, and that address is not a member of an organisation. Ask whoever runs your station to invite it.`}
    >
      <div>
        <Button disabled={leave.isPending} onClick={() => leave.mutate()}>
          Sign out
        </Button>
      </div>
    </Stage>
  );
}

/** Everything of one organisation: the frame with its sidebar, and a screen inside it. */
export const orgRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: "/o/$org",
  beforeLoad: ({ context, params }) => {
    const org = context.me.orgs.find((mine) => mine.slug === params.org);
    // Not a member, or no such organisation: the two look alike.
    if (org === undefined) throw notFound();
    return { org };
  },
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(orgQuery(context.api, context.org.id));
    rememberOrg(context.org.slug);
  },
  component: OrgFrame,
});

/** The organisation of the screen that is open, as the API last told it. */
export function useOrgHome(): OrgHome {
  const api = useApi();
  const { org } = orgRoute.useRouteContext();
  return useSuspenseQuery(orgQuery(api, org.id)).data;
}

function useSignOut() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => signOut(api),
    onSuccess: async () => {
      queryClient.clear();
      await navigate({ to: "/sign-in", search: { note: "signed-out" } });
    },
  });
}

function OrgFrame() {
  const { me } = authedRoute.useRouteContext();
  const { org } = orgRoute.useRouteContext();
  const home = useOrgHome();
  const params = useParams({ strict: false });
  const station = home.stations.find((one) => one.slug === params.station) ?? null;
  // On a phone the menu is folded away, and folds again on the screen a link of it led to.
  const at = useLocation({ select: (location) => location.pathname });
  // A wall screen is all of its screen: it stands without the frame.
  const onTheWall = useMatches({ select: (matches) => matches.some((match) => match.fullPath === WALL_PAGE) });
  // The player stays while a person goes from screen to screen, the wall included.
  if (onTheWall) {
    return (
      <LivePlayerProvider>
        <Outlet />
      </LivePlayerProvider>
    );
  }

  return (
    <LivePlayerProvider>
      <Frame
        at={at}
        head={<Brand />}
        dock={<LiveDock open={station === null ? null : { orgId: org.id, id: station.id, name: station.name }} />}
        sidebar={
          <>
            <StationSwitcher home={home} station={station} />
            <Nav aria-label="Main">
              {station === null ? (
                <NavItem asChild icon="stations">
                  <Link
                    to="/o/$org"
                    params={{ org: org.slug }}
                    activeOptions={{ exact: true }}
                    activeProps={{ "aria-current": "page" }}
                  >
                    Stations
                  </Link>
                </NavItem>
              ) : (
                pagesFor(station.permissions).map(({ group, pages }) => (
                  <NavGroup key={group} label={group}>
                    {pages.map((page) => (
                      <NavItem key={page.id} asChild icon={page.icon}>
                        <Link
                          to={page.to}
                          params={{ org: org.slug, station: station.slug }}
                          activeProps={{ "aria-current": "page" }}
                        >
                          {page.label}
                        </Link>
                      </NavItem>
                    ))}
                  </NavGroup>
                ))
              )}
            </Nav>
            <SidebarFoot>
              <UserMenu me={me} org={org} />
            </SidebarFoot>
          </>
        }
      >
        <Outlet />
      </Frame>
    </LivePlayerProvider>
  );
}

/** Names the station that is open and leads to the others, on the same screen where they have it. */
function StationSwitcher({ home, station }: { home: OrgHome; station: Station | null }) {
  const matches = useMatches();
  const open = currentPage(matches.map((match) => match.fullPath));
  // A station that is put away is not offered, but stays named while it is the one that is open.
  const offered = home.stations.filter((one) => !one.archived || one.id === station?.id);
  const offeredHere = (other: Station) =>
    open !== null && pagesFor(other.permissions).some(({ pages }) => pages.includes(open)) ? open.to : FIRST_PAGE;

  return (
    <Menu>
      <MenuTrigger asChild>
        <Switcher
          name={station?.name ?? home.org.name}
          note={station === null ? counted(offered.length, "station", "stations") : home.org.name}
          aria-label={
            station === null ? `${home.org.name}: choose a station` : `${station.name}: choose another station`
          }
        />
      </MenuTrigger>
      <MenuContent fill aria-label="Stations">
        <MenuItem asChild>
          <Link to="/o/$org" params={{ org: home.org.slug }} activeOptions={{ exact: true }}>
            All stations
          </Link>
        </MenuItem>
        {offered.length > 0 && <MenuSeparator />}
        {offered.map((other) => (
          <MenuItem key={other.id} asChild>
            <Link
              to={offeredHere(other)}
              params={{ org: home.org.slug, station: other.slug }}
              // The router marks a link to the open page itself; this also marks the open station
              // from a screen the link does not lead back to.
              aria-current={other.id === station?.id ? "page" : undefined}
            >
              {other.name}
            </Link>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

const THEMES: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "As the device" },
];

/** Who is signed in, with what is theirs alone: the look, their other organisations, signing out. */
function UserMenu({ me, org }: { me: Me; org: OrgOfMine }) {
  const { preference, setPreference } = useTheme();
  const leave = useSignOut();
  const others = me.orgs.filter((mine) => mine.id !== org.id);

  return (
    <Menu>
      <MenuTrigger asChild>
        <Switcher
          name={me.user.name}
          note={me.user.email}
          shape="round"
          plain
          aria-label={`${me.user.name}: your account`}
        />
      </MenuTrigger>
      <MenuContent side="top" fill aria-label="Your account">
        {others.length > 0 && (
          <>
            <MenuLabel>Organisation</MenuLabel>
            {others.map((other) => (
              <MenuItem key={other.id} asChild>
                <Link to="/o/$org" params={{ org: other.slug }}>
                  {other.name}
                </Link>
              </MenuItem>
            ))}
            <MenuSeparator />
          </>
        )}
        <MenuLabel>Look</MenuLabel>
        <MenuChoice value={preference} onValueChange={setPreference} options={THEMES} />
        <MenuSeparator />
        <MenuItem disabled={leave.isPending} onSelect={() => leave.mutate()}>
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
