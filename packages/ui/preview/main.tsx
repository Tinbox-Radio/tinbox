import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Alert,
  Badge,
  Brand,
  Button,
  Cell,
  ContentMark,
  EmptyState,
  FormField,
  Frame,
  HeadCell,
  Initials,
  LiveBadge,
  Menu,
  MenuChoice,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Mono,
  Nav,
  NavGroup,
  NavItem,
  Page,
  Panel,
  Progress,
  Row,
  SegmentedControl,
  SidebarFoot,
  Stage,
  Switcher,
  Table,
  TextField,
  ThemeProvider,
  TopBar,
  Trail,
  colorNames,
  colors,
  contrastPairs,
  contrastRatio,
  radius,
  size,
  space,
  type,
  useTheme,
  type ThemePreference,
} from "../src/index.ts";

function ThemeSwitch() {
  const { preference, setPreference } = useTheme();
  return (
    <SegmentedControl<ThemePreference>
      aria-label="Theme"
      value={preference}
      onValueChange={setPreference}
      options={[
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
        { value: "system", label: "System" },
      ]}
    />
  );
}

function ColorTable() {
  return (
    <Panel
      title="Colour"
      actions={<span className="pv-label">{Object.keys(colors).length} tokens</span>}
      padded={false}
    >
      <Table>
        <thead>
          <tr>
            <HeadCell>Token</HeadCell>
            <HeadCell>Light</HeadCell>
            <HeadCell>Dark</HeadCell>
            <HeadCell>Used for</HeadCell>
          </tr>
        </thead>
        <tbody>
          {colorNames.map((name) => {
            const c = colors[name];
            return (
              <Row key={name}>
                <Cell>
                  <Mono>{name}</Mono>
                </Cell>
                <Cell>
                  <span className="pv-row">
                    <span className="pv-swatch" style={{ background: c.light }} />
                    <Mono>{c.light}</Mono>
                  </span>
                </Cell>
                <Cell>
                  <span className="pv-row">
                    <span className="pv-swatch" style={{ background: c.dark }} />
                    <Mono>{c.dark}</Mono>
                  </span>
                </Cell>
                <Cell style={{ color: "var(--tb-text-secondary)" }}>{c.use}</Cell>
              </Row>
            );
          })}
        </tbody>
      </Table>
    </Panel>
  );
}

function ContrastTable() {
  return (
    <Panel
      title="Text contrast"
      actions={<span className="pv-label">WCAG AA, 4.5:1, checked in CI</span>}
      padded={false}
    >
      <Table>
        <thead>
          <tr>
            <HeadCell>Text on background</HeadCell>
            <HeadCell align="right">Light</HeadCell>
            <HeadCell align="right">Dark</HeadCell>
          </tr>
        </thead>
        <tbody>
          {contrastPairs.map(([fg, bg]) => (
            <Row key={`${fg}-${bg}`}>
              <Cell>
                <Mono>
                  {fg} / {bg}
                </Mono>
              </Cell>
              {(["light", "dark"] as const).map((m) => (
                <Cell key={m} align="right">
                  <Mono>{contrastRatio(colors[fg][m], colors[bg][m]).toFixed(2)}</Mono>
                </Cell>
              ))}
            </Row>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

function TypeAndShape() {
  return (
    <div className="pv-grid">
      <Panel title="Type" actions={<span className="pv-label">Inter · JetBrains Mono</span>}>
        {Object.entries(type).map(([k, t]) => (
          <div key={k} className="pv-type-row">
            <span
              style={{
                fontSize: t.size,
                lineHeight: `${t.lineHeight}px`,
                fontWeight: t.weight,
                fontFamily: k === "mono" ? "var(--tb-font-mono)" : undefined,
              }}
            >
              {k === "mono"
                ? "14:23:07 −1:33 −12.4 dBFS"
                : k === "display"
                  ? "Dreams"
                  : "Weerbericht 1 plays its fallback"}
            </span>
            <span className="pv-label">
              {k} · {t.size}/{t.weight}
            </span>
          </div>
        ))}
      </Panel>
      <Panel title="Shape and density">
        <div className="pv-stack">
          <div className="pv-row">
            {Object.entries(radius).map(([k, r]) => (
              <div key={k} className="pv-stack" style={{ alignItems: "center", gap: 4 }}>
                <div className="pv-shape" style={{ borderRadius: r }} />
                <span className="pv-label">
                  {k} {r} px
                </span>
              </div>
            ))}
          </div>
          <div className="pv-row" style={{ alignItems: "flex-end" }}>
            {space.slice(1).map((s) => (
              <div key={s} className="pv-stack" style={{ alignItems: "center", gap: 4 }}>
                <div className="pv-space" style={{ width: s, height: s }} />
                <span className="pv-label">{s}</span>
              </div>
            ))}
          </div>
          <span className="pv-label">
            Rows {size.row} px · controls {size.control} px · badges {size.badge} px · borders, never shadows
          </span>
        </div>
      </Panel>
    </div>
  );
}

function Components() {
  const [filter, setFilter] = useState<"all" | "music" | "breaks">("all");
  return (
    <div className="pv-grid">
      <Panel title="Buttons">
        <div className="pv-row">
          <Button variant="primary">Publish to box</Button>
          <Button>Regenerate</Button>
          <Button variant="ghost">Undo</Button>
          <Button size="sm">Small</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Panel>
      <Panel title="Status">
        <div className="pv-row">
          <LiveBadge />
          <Badge tone="ok">OK</Badge>
          <Badge tone="warning">Stale</Badge>
          <Badge tone="error">Offline</Badge>
          <Badge>Standby</Badge>
          <Badge tone="selected">Selected</Badge>
        </div>
      </Panel>
      <Panel title="Controls">
        <div className="pv-stack">
          <SegmentedControl
            aria-label="Filter items"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "all", label: "All 22" },
              { value: "music", label: "Music 14" },
              { value: "breaks", label: "Breaks 3" },
            ]}
          />
          <TextField placeholder="Search the library" trailing={<Mono>⌘K</Mono>} />
        </div>
      </Panel>
      <Panel title="Progress">
        <div className="pv-stack">
          <Progress value={161 / 254} marks={[12 / 254]} />
          <div className="pv-row" style={{ justifyContent: "space-between" }}>
            <Mono>2:41</Mono>
            <Mono>4:14</Mono>
          </div>
        </div>
      </Panel>
      <Panel title="Navigation and alert">
        <div className="pv-stack">
          <Nav aria-label="Example">
            <NavItem href="#" current>
              On air
            </NavItem>
            <NavItem href="#">Schedule</NavItem>
            <NavItem href="#">Library</NavItem>
          </Nav>
          <Alert tone="warning" title="Weather bulletin is stale">
            The fallback plays at <Mono>14:28:50</Mono>.
          </Alert>
        </div>
      </Panel>
    </div>
  );
}

const STATIONS = ["Radio Dune", "Radio Polder"] as const;

function StationMenu({ fill = false }: { fill?: boolean }) {
  const [station, setStation] = useState<(typeof STATIONS)[number]>("Radio Dune");
  return (
    <Menu>
      <MenuTrigger asChild>
        <Switcher name={station} note="Horizon Media" aria-label={`${station}: choose another station`} />
      </MenuTrigger>
      <MenuContent fill={fill} aria-label="Stations">
        <MenuItem>All stations</MenuItem>
        <MenuSeparator />
        {STATIONS.map((name) => (
          <MenuItem key={name} onSelect={() => setStation(name)}>
            {name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function AccountMenu() {
  const { preference, setPreference } = useTheme();
  return (
    <Menu>
      <MenuTrigger asChild>
        <Switcher name="Noor Peeters" note="noor@horizon.test" shape="round" plain aria-label="Your account" />
      </MenuTrigger>
      <MenuContent side="top" fill aria-label="Your account">
        <MenuLabel>Look</MenuLabel>
        <MenuChoice<ThemePreference>
          value={preference}
          onValueChange={setPreference}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "system", label: "As the device" },
          ]}
        />
        <MenuSeparator />
        <MenuItem>Sign out</MenuItem>
        <MenuItem disabled>Delete my account</MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** The frame around every screen, at a size that fits this page. */
function FrameExample() {
  return (
    <Panel
      title="Frame"
      actions={
        <span className="pv-label">
          sidebar {size.sidebar} px · top bar {size.topBar} px
        </span>
      }
      padded={false}
    >
      <div className="pv-frame">
        <Frame
          sidebar={
            <>
              <Brand />
              <StationMenu fill />
              <Nav aria-label="Example of a sidebar">
                <NavGroup label="Live">
                  <NavItem href="#" current>
                    On air
                  </NavItem>
                  <NavItem href="#">Schedule</NavItem>
                </NavGroup>
                <NavGroup label="System">
                  <NavItem href="#">Alerts</NavItem>
                  <NavItem href="#">Devices</NavItem>
                </NavGroup>
              </Nav>
              <SidebarFoot>
                <AccountMenu />
              </SidebarFoot>
            </>
          }
        >
          <TopBar
            trail={<Trail steps={["Horizon Media", "Radio Dune", "On air"]} />}
            actions={
              <span className="pv-row">
                <span className="pv-label">Tue 8 Dec</span>
                <Mono>14:23:07</Mono>
              </span>
            }
          />
          <Page>
            <EmptyState
              title="Nothing is planned for this hour"
              action={<Button variant="primary">Generate the day</Button>}
            >
              A station without a schedule plays its emergency list.
            </EmptyState>
          </Page>
        </Frame>
      </div>
    </Panel>
  );
}

function Forms() {
  return (
    <div className="pv-grid">
      <Panel title="Form fields">
        <form className="pv-stack" onSubmit={(event) => event.preventDefault()}>
          <FormField label="Email" type="email" name="email" autoComplete="off" defaultValue="noor@horizon.test" />
          <FormField
            label="Password"
            type="password"
            name="password"
            autoComplete="off"
            hint="10 characters or more."
          />
          <FormField
            label="Station name"
            name="station"
            autoComplete="off"
            defaultValue="Radio Dune"
            error="Another station is called this already."
          />
          <div className="pv-row">
            <Button variant="primary" type="submit">
              Save
            </Button>
          </div>
        </form>
      </Panel>
      <Panel title="Switcher, menu and initials">
        <div className="pv-stack">
          <StationMenu />
          <div className="pv-row">
            <Initials name="Radio Dune" />
            <Initials name="106.1 FM" />
            <Initials name="Noor Peeters" shape="round" />
            <Initials name="Élodie" shape="round" />
            <span className="pv-label">square for a station, round for a person</span>
          </div>
        </div>
      </Panel>
      <Panel title="A screen that stands alone" padded={false}>
        <div className="pv-stage">
          <Stage title="Sign in" lead="Tinbox is by invitation: your station's owner sends you one.">
            <Button variant="primary">Sign in</Button>
          </Stage>
        </div>
      </Panel>
    </div>
  );
}

function HourLog() {
  const rows = [
    { start: "14:20:19", title: "Jingles Middag", cat: "Jingles", type: "jingles", state: "past" },
    { start: "14:20:26", title: "Dreams", cat: "Anderstalig 1970–1979", type: "music", state: "live" },
    { start: "14:24:40", title: "Daar gaat ze", cat: "Nederlandstalig", type: "music", state: undefined },
    { start: "14:28:50", title: "Weerbericht 1", cat: "Weather", type: "weather", state: "selected" },
    { start: "14:30:00", title: "Reclameblok 14:30", cat: "Ads · 3 spots", type: "ads", state: undefined },
  ] as const;
  return (
    <Panel title="This hour" actions={<Badge tone="ok">Box in sync</Badge>} padded={false}>
      <Table>
        <thead>
          <tr>
            <HeadCell style={{ width: 110 }}>Start</HeadCell>
            <HeadCell>Title</HeadCell>
            <HeadCell>Category</HeadCell>
            <HeadCell align="right">State</HeadCell>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row key={r.start} state={r.state}>
              <Cell>
                <Mono>{r.start}</Mono>
              </Cell>
              <Cell>
                <span className="pv-row">
                  <ContentMark type={r.type} />
                  {r.title}
                </span>
              </Cell>
              <Cell style={{ color: "var(--tb-text-secondary)" }}>{r.cat}</Cell>
              <Cell align="right">
                {r.state === "live" ? (
                  <LiveBadge />
                ) : r.state === "past" ? (
                  <Badge>Played</Badge>
                ) : (
                  <Badge>Queued</Badge>
                )}
              </Cell>
            </Row>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

function App() {
  return (
    <main className="pv">
      <header className="pv-head">
        <div>
          <span className="pv-label">Tinbox design system</span>
          <h1>Grid</h1>
          <p className="pv-muted">
            Precise and neutral: hairlines, square corners, black type on white, with a dark mode. Colour only where it
            means something. Every value here comes from packages/ui/src/tokens.ts.
          </p>
        </div>
        <ThemeSwitch />
      </header>
      <HourLog />
      <Components />
      <Forms />
      <FrameExample />
      <TypeAndShape />
      <ColorTable />
      <ContrastTable />
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
