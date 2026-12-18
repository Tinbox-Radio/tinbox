import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Waveform,
  type WaveLevels,
  Alert,
  Badge,
  Brand,
  Button,
  Cell,
  CheckField,
  Choice,
  ChoiceList,
  colorNames,
  colors,
  ContentMark,
  contrastPairs,
  contrastRatio,
  EmptyState,
  FileDrop,
  FileField,
  FormField,
  Frame,
  HeadCell,
  HourBar,
  HourPicker,
  Initials,
  LiveBadge,
  Menu,
  MenuChoice,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Meter,
  Mono,
  Nav,
  NavGroup,
  NavItem,
  Page,
  Panel,
  Progress,
  radius,
  Row,
  SegmentedControl,
  SelectField,
  SidebarFoot,
  MiniPlayer,
  size,
  space,
  Stage,
  Stat,
  Stats,
  Switcher,
  Tab,
  Table,
  Tabs,
  TextAreaField,
  TextField,
  ThemeProvider,
  TopBar,
  Trail,
  type,
  useTheme,
  Wall,
  WallList,
  WallPart,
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
  const [hours, setHours] = useState(() => Array.from({ length: 24 }, (_, hour) => hour >= 7 && hour <= 18));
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
      <Panel title="Hour picker">
        <div className="pv-stack">
          <HourPicker
            aria-label="Every day"
            hours={hours}
            marked={Array.from({ length: 24 }, (_, hour) => hour < 6 || hour === 18)}
            markedWords="no break"
            onToggle={(hour) => setHours((was) => was.with(hour, !(was[hour] ?? false)))}
          />
          <span className="pv-label">
            {hours.filter(Boolean).length} hours chosen · the dashed ones have no break, and 18 is chosen all the same
          </span>
        </div>
      </Panel>
      <Panel title="Waveform">
        <WaveformPreview />
      </Panel>
      <Panel title="MiniPlayer">
        <div className="pv-stack" style={{ maxWidth: 216 }}>
          <MiniPlayer
            station="Radio Dune"
            title="Listen live"
            state="idle"
            toggleLabel="Listen to Radio Dune live"
            onToggle={() => {}}
          />
          <MiniPlayer
            station="Radio Dune"
            title="Harbour Wall"
            detail="The Tidelines"
            state="playing"
            live
            toggleLabel="Stop listening"
            onToggle={() => {}}
          />
          <MiniPlayer
            station="Radio Dune"
            title="Harbour Wall"
            detail="Public stream: the box is not heard"
            state="playing"
            toggleLabel="Stop listening"
            onToggle={() => {}}
          />
          <MiniPlayer
            station="Radio Dune"
            title="Nothing to listen to"
            detail="No box is heard and no public stream plays"
            state="trouble"
            toggleLabel="Try again"
            onToggle={() => {}}
          />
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
      <Panel title="Meter">
        <div className="pv-stack">
          <div className="pv-row" style={{ justifyContent: "space-between" }}>
            <span>Main stream</span>
            <Mono>−12.2 dBFS at 14:22</Mono>
          </div>
          <Meter
            value={0.695}
            ticks={[
              { at: 0, label: "-40" },
              { at: 0.25, label: "-30" },
              { at: 0.5, label: "-20" },
              { at: 0.7, label: "-12" },
              { at: 0.85, label: "-6" },
              { at: 1, label: "0" },
            ]}
          />
          <span className="pv-label">a level that was not measured leaves the track empty</span>
          <Meter value={null} />
        </div>
      </Panel>
      <Panel title="Hour bar and stats" padded={false}>
        <Stats>
          <Stat label="Planned to" value="14:59:12" note="0:48 short" />
          <Stat label="Music" value="48:57" note="14 songs" />
          <Stat label="Breaks" value="4:00" />
          <Stat label="Rule checks" value="13 / 14" note="passed" />
        </Stats>
        <div className="pv-stack" style={{ padding: 16 }}>
          <HourBar
            now={0.385}
            parts={[
              { from: 0, to: 0.002, type: "jingles" },
              { from: 0.002, to: 0.052, type: "news" },
              { from: 0.052, to: 0.085, type: "ads" },
              { from: 0.085, to: 0.15, type: "music" },
              { from: 0.15, to: 0.22, type: "music" },
              { from: 0.22, to: 0.29, type: "music" },
              { from: 0.29, to: 0.34, type: "music" },
              { from: 0.34, to: 0.41, type: "music" },
              { from: 0.41, to: 0.48, type: "music" },
              { from: 0.48, to: 0.4925, type: "weather" },
              { from: 0.5, to: 0.502, type: "jingles" },
              { from: 0.502, to: 0.57, type: "music" },
              { from: 0.57, to: 0.64, type: null },
              { from: 0.64, to: 0.71, type: "music" },
              { from: 0.71, to: 0.79, type: "music" },
              { from: 0.79, to: 0.86, type: "music" },
              { from: 0.86, to: 0.93, type: "music" },
              { from: 0.93, to: 0.987, type: "music" },
            ]}
          />
        </div>
      </Panel>
      <Panel title="Tabs">
        <Tabs aria-label="Example pages">
          <Tab href="#" current>
            Clocks <Mono>8</Mono>
          </Tab>
          <Tab href="#">Week</Tab>
          <Tab href="#">
            Special days <Mono>2</Mono>
          </Tab>
        </Tabs>
      </Panel>
      <Panel title="Choice list" padded={false}>
        <ChoiceList aria-label="Example hours">
          <Choice href="#">
            <Mono>13:00</Mono>
            <span>Week 13</span>
          </Choice>
          <Choice href="#" chosen>
            <Mono>14:00</Mono>
            <span>Week 14</span>
            <HourBar
              compact
              style={{ width: 52, marginLeft: "auto" }}
              parts={[
                { from: 0, to: 0.05, type: "news" },
                { from: 0.05, to: 0.5, type: "music" },
                { from: 0.5, to: 0.55, type: "ads" },
                { from: 0.55, to: 1, type: "music" },
              ]}
            />
          </Choice>
          <Choice href="#">
            <Mono>15:00</Mono>
            <span>Week 15</span>
            <Badge tone="warning" style={{ marginLeft: "auto" }}>
              1 warning
            </Badge>
          </Choice>
        </ChoiceList>
      </Panel>
      <Panel title="Navigation and alert">
        <div className="pv-stack">
          <Nav aria-label="Example">
            <NavGroup label="Live">
              <NavItem href="#" icon="onAir" current>
                On air
              </NavItem>
              <NavItem href="#" icon="schedule">
                Schedule
              </NavItem>
            </NavGroup>
            <NavGroup label="Programming">
              <NavItem href="#" icon="library">
                Library
              </NavItem>
            </NavGroup>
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
          head={<Brand />}
          dock={
            <MiniPlayer
              aria-label="Live player"
              station="Radio Dune"
              title="Harbour Wall"
              detail="The Tidelines"
              state="playing"
              live
              toggleLabel="Stop listening"
              onToggle={() => {}}
            />
          }
          sidebar={
            <>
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
          <SelectField label="Model" name="model" defaultValue="ups" hint="What the box reads follows the model.">
            <option value="ups">UPS (standard UPS-MIB)</option>
            <option value="other">Any SNMP device</option>
          </SelectField>
          <FileField label="Audio file" name="bulletin" accept="audio/*" hint="MP3, WAV or FLAC, 100 MB at most." />
          <FileDrop
            label="Drop the news here"
            choose="Choose a file"
            accept="audio/*"
            hint="MP3, WAV or FLAC, 100 MB at most. It airs from 11:00 on."
            onFile={() => undefined}
          />
          <TextAreaField
            label="Address"
            name="address"
            defaultValue={"Quay 12\n8400 Seaside"}
            hint="As it goes on an invoice."
          />
          <fieldset className="pv-row">
            <legend className="pv-label">Roles at Radio Dune</legend>
            <CheckField label="Programmer" name="programmer" defaultChecked />
            <CheckField label="Ad sales" name="ad-sales" />
            <CheckField label="Viewer" name="viewer" hint="Sees the station and changes nothing." />
          </fieldset>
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

/** A wall screen, as small as this page: on a wall it fills the screen, and everything grows with it. */
function WallExample() {
  return (
    <Panel
      title="A screen for the wall"
      actions={<span className="pv-label">sized by the screen it hangs on: resize the window</span>}
      padded={false}
    >
      <div className="pv-wall">
        <Wall
          title="Radio Dune"
          lights={
            <>
              <LiveBadge>ON AIR</LiveBadge>
              <Badge tone="ok">No alerts</Badge>
            </>
          }
          clock={<Mono style={{ fontSize: "var(--tb-wall-clock-size)", lineHeight: 1 }}>14:23:07</Mono>}
          foot="Leave the wall screen"
        >
          <WallPart
            title="Now"
            aside={
              <span className="pv-row" style={{ gap: "var(--tb-wall-nudge)" }}>
                <ContentMark type="music" />
                Music · Gold
              </span>
            }
          >
            <div className="pv-row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
              <div>
                <div style={{ fontSize: "var(--tb-wall-title-size)", lineHeight: 1.1, fontWeight: 600 }}>Dreams</div>
                <div style={{ fontSize: "var(--tb-wall-lead-size)", color: "var(--tb-text-secondary)" }}>
                  Fleetwood Mac
                </div>
              </div>
              <Mono style={{ fontSize: "var(--tb-wall-count-size)", lineHeight: 1 }}>−1:33</Mono>
            </div>
            <Progress value={161 / 254} marks={[12 / 254]} />
          </WallPart>
          <WallPart title="Coming up">
            <WallList ordered>
              <li>
                <Mono>14:24:40</Mono>
                <strong>Daar gaat ze</strong>
                <span style={{ flex: 1, color: "var(--tb-text-secondary)" }}>Clouseau</span>
                <Mono>4:10</Mono>
              </li>
              <li>
                <Mono>14:28:50</Mono>
                <strong>Weerbericht</strong>
                <span style={{ flex: 1, color: "var(--tb-text-secondary)" }}>Weather</span>
                <Badge>Fixed</Badge>
                <Mono>0:45</Mono>
              </li>
            </WallList>
          </WallPart>
        </Wall>
      </div>
    </Panel>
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
      <WallExample />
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

/** Four minutes of something like a song: verses, choruses, a beat, a fade. */
const SONG_MS = 254_000;
const previewLevels = (): WaveLevels => {
  const points = SONG_MS / 20;
  const peak = new Uint8Array(points);
  const rms = new Uint8Array(points);
  for (let point = 0; point < points; point += 1) {
    const at = point * 20;
    const chorus = Math.floor(at / 24_000) % 2 === 1;
    let level = (chorus ? -9 : -13) - 5 * ((at % 500) / 500) + Math.sin(point * 1.7);
    if (at < 2500) level -= 30 * (1 - at / 2500);
    if (SONG_MS - at < 8000) level -= 50 * (1 - (SONG_MS - at) / 8000) ** 1.5;
    rms[point] = Math.max(0, Math.round(255 + 2 * level));
    peak[point] = Math.max(0, Math.min(255, Math.round(255 + 2 * (level + 7 + Math.sin(point * 3.1) * 2))));
  }
  return { pointMs: 20, peak, rms };
};

function WaveformPreview() {
  const [levels] = useState(previewLevels);
  const [cues, setCues] = useState({ in: 400, intro: 12_400, segue: 247_000, out: 252_000 });
  const [chosen, setChosen] = useState<string | null>(null);
  const names: Record<string, [string, string]> = {
    in: ["In", "Cue in"],
    intro: ["Intro", "End of the intro"],
    segue: ["Segue", "Segue"],
    out: ["Out", "Cue out"],
  };
  const marks = Object.entries(cues).map(([key, atMs]) => ({
    key,
    atMs,
    label: names[key]?.[0] ?? key,
    name: names[key]?.[1] ?? key,
  }));
  return (
    <div className="pv-stack">
      <Waveform
        aria-label="A song and its cue points"
        levels={levels}
        durationMs={SONG_MS}
        type="music"
        aired={{ fromMs: cues.in, toMs: cues.out }}
        marks={marks}
        chosen={chosen}
        headMs={161_000}
        onMarkChoose={setChosen}
        onMarkMove={(key, atMs) => setCues((was) => ({ ...was, [key]: atMs }))}
        scale
      />
      <span className="pv-label">Drag a flag, or take it with Tab and move it with the arrow keys.</span>
      <Waveform
        aria-label="On air"
        levels={levels}
        durationMs={SONG_MS}
        type="music"
        size="small"
        playedMs={161_000}
        headMs={161_000}
        live
      />
    </div>
  );
}
