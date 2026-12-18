import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Alert,
  Badge,
  Brand,
  Button,
  CheckField,
  FileDrop,
  FileField,
  Choice,
  ChoiceList,
  ContentMark,
  EmptyState,
  FormField,
  Frame,
  MiniPlayer,
  HourBar,
  HourPicker,
  Initials,
  LiveBadge,
  Menu,
  MenuTrigger,
  Meter,
  Nav,
  NavGroup,
  NavItem,
  Page,
  Panel,
  Progress,
  Row,
  SegmentedControl,
  SelectField,
  SidebarFoot,
  Stage,
  Stat,
  Stats,
  Switcher,
  Tab,
  Table,
  Tabs,
  TextAreaField,
  Waveform,
  levelBytes,
  scaleTicks,
  flagPlaces,
  waveColumns,
  waveHeight,
  TopBar,
  Trail,
  Wall,
  WallList,
  WallPart,
  initialsOf,
} from "./index.ts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("components", () => {
  test("Button defaults to a secondary type=button", () => {
    const out = html(<Button>Regenerate</Button>);
    expect(out).toContain('class="tb-button"');
    expect(out).toContain('data-variant="secondary"');
    expect(out).toContain('type="button"');
  });

  test("Button asChild passes styling to the child and adds no type", () => {
    const out = html(
      <Button asChild variant="primary">
        <a href="/publish">Publish to box</a>
      </Button>,
    );
    expect(out).toStartWith("<a ");
    expect(out).toContain('class="tb-button"');
    expect(out).toContain('data-variant="primary"');
    expect(out).not.toContain("type=");
  });

  test("Badge tone and LiveBadge", () => {
    expect(html(<Badge tone="warning">Stale</Badge>)).toContain('data-tone="warning"');
    expect(html(<LiveBadge />)).toBe('<span class="tb-live">LIVE</span>');
  });

  test("Panel renders a header only when it has a title or actions", () => {
    expect(html(<Panel>x</Panel>)).not.toContain("tb-panel-header");
    expect(html(<Panel title="System health">x</Panel>)).toContain('<h2 class="tb-panel-title">System health</h2>');
  });

  test("Table row state", () => {
    const out = html(
      <Table>
        <tbody>
          <Row state="live">
            <td>Dreams</td>
          </Row>
        </tbody>
      </Table>,
    );
    expect(out).toContain('<tr data-state="live">');
  });

  test("ContentMark is decorative", () => {
    expect(html(<ContentMark type="news" />)).toContain('aria-hidden="true"');
  });

  test("Progress is decorative, filled as far as it is and marked where asked", () => {
    const out = html(<Progress value={0.25} marks={[0.05]} />);
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain('<div class="tb-progress-fill" style="width:25%"></div>');
    expect(out).toContain('<div class="tb-progress-mark" style="left:5%"></div>');
  });

  test("Progress never draws past its ends, whatever it is given", () => {
    expect(html(<Progress value={1.4} />)).toContain("width:100%");
    expect(html(<Progress value={-1} />)).toContain("width:0%");
    expect(html(<Progress value={Number.NaN} />)).toContain("width:0%");
    expect(html(<Progress value={0.5} />)).not.toContain("tb-progress-mark");
  });

  test("HourBar is decorative: every part where it lies in the hour, in the colour of what it is", () => {
    const out = html(
      <HourBar
        parts={[
          { from: 0, to: 0.05, type: "news" },
          { from: 0.05, to: 0.125, type: "music" },
          { from: 0.125, to: 0.25, type: null },
        ]}
      />,
    );
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain('<span class="tb-hour-bar-part" data-type="news" style="left:0%;width:5%"></span>');
    expect(out).toContain('<span class="tb-hour-bar-part" data-type="music" style="left:5%;width:7.5%"></span>');
    expect(out).toContain('<span class="tb-hour-bar-part" style="left:12.5%;width:12.5%"></span>');
    expect(out).toContain('<span style="left:25%">:15</span>');
    expect(out).not.toContain("tb-hour-bar-now");
    expect(out).not.toContain("data-over");
  });

  test("HourBar of an hour on air fades what is over and marks the moment", () => {
    const out = html(
      <HourBar
        now={0.4}
        parts={[
          { from: 0, to: 0.3, type: "music" },
          { from: 0.3, to: 0.5, type: "music" },
        ]}
      />,
    );
    expect(out).toContain('data-type="music" data-over="" style="left:0%;width:30%"');
    expect(out).toContain('data-type="music" style="left:30%;width:20%"');
    expect(out).toContain('<span class="tb-hour-bar-now" style="left:40%"></span>');
  });

  test("HourBar never draws outside the hour, and leaves out what takes no time", () => {
    const out = html(
      <HourBar
        compact
        parts={[
          { from: -0.2, to: 0.1, type: "ads" },
          { from: 0.5, to: 0.5, type: "jingles" },
          { from: 0.9, to: 1.4, type: "music" },
          { from: Number.NaN, to: Number.NaN, type: "news" },
        ]}
      />,
    );
    expect(out).toContain('data-type="ads" style="left:0%;width:10%"');
    expect(out).toContain('data-type="music" style="left:90%;width:10%"');
    expect(out).not.toContain("jingles");
    expect(out).not.toContain("news");
    // The small bar of a list has no scale.
    expect(out).toContain('data-compact=""');
    expect(out).not.toContain("tb-hour-bar-scale");
  });

  test("Stats is a list of figures, each with its label and the words after it", () => {
    const out = html(
      <Stats>
        <Stat label="Music" value="48:57" note="14 songs" />
        <Stat label="Breaks" value="4:00" />
      </Stats>,
    );
    expect(out).toContain('<dl class="tb-stats">');
    expect(out).toContain('<dt class="tb-stat-label">Music</dt>');
    expect(out).toContain(
      '<span class="tb-mono tb-stat-figure">48:57</span><span class="tb-stat-note">14 songs</span>',
    );
    expect(out).toContain('<span class="tb-mono tb-stat-figure">4:00</span></dd>');
  });

  test("ChoiceList marks the one that is chosen, also when a router link is the row", () => {
    const out = html(
      <ChoiceList aria-label="Hours">
        <Choice href="/13">13:00</Choice>
        <Choice asChild chosen>
          <a href="/14">14:00</a>
        </Choice>
      </ChoiceList>,
    );
    expect(out).toContain('<ul class="tb-choices" aria-label="Hours">');
    expect(out).toContain('<li><a class="tb-choice" href="/13">13:00</a></li>');
    expect(out).toContain('<li><a href="/14" class="tb-choice" data-chosen="" aria-current="true">14:00</a></li>');
  });

  test("Tabs are links, and the page that shows says so, also when a router link is the tab", () => {
    const out = html(
      <Tabs aria-label="Programming">
        <Tab href="/clocks" current>
          Clocks
        </Tab>
        <Tab asChild>
          <a href="/week" aria-current="page">
            Week
          </a>
        </Tab>
        <Tab href="/rules">Rules</Tab>
      </Tabs>,
    );
    expect(out).toContain('<nav class="tb-tabs" aria-label="Programming">');
    expect(out).toContain('<a class="tb-tab" aria-current="page" href="/clocks">Clocks</a>');
    // A router's link says itself that it is the page that shows.
    expect(out).toContain('<a href="/week" aria-current="page" class="tb-tab">Week</a>');
    expect(out).toContain('<a class="tb-tab" href="/rules">Rules</a>');
  });

  test("Alert uses role=alert only for errors", () => {
    expect(html(<Alert tone="error" title="Dead air" />)).toContain('role="alert"');
    expect(html(<Alert tone="warning" title="Weather bulletin is stale" />)).toContain('role="status"');
    // One of a list is read, not announced.
    expect(html(<Alert tone="error" quiet title="The box is silent" />)).not.toContain("role=");
  });

  test("SegmentedControl marks the current value", () => {
    const out = html(
      <SegmentedControl
        aria-label="Filter"
        value="music"
        onValueChange={() => {}}
        options={[
          { value: "all", label: "All" },
          { value: "music", label: "Music" },
        ]}
      />,
    );
    expect(out).toMatch(/data-state="on"[^>]*>Music</);
  });

  test("HourPicker is 24 buttons, each pressed or not, named by what the hours are of", () => {
    const hours = Array.from({ length: 24 }, (_, hour) => hour === 7 || hour === 23);
    const marked = Array.from({ length: 24 }, (_, hour) => hour < 6 || hour === 23);
    const out = html(
      <HourPicker aria-label="Monday" hours={hours} marked={marked} markedWords="no break" onToggle={() => {}} />,
    );
    // Radix calls a group of toggles a toolbar: the arrow keys go from one to the next.
    expect(out).toStartWith('<div dir="ltr" role="toolbar" class="tb-hours" aria-label="Monday"');
    expect(out.match(/class="tb-hour"/g)).toHaveLength(24);
    expect(out).toMatch(/<button[^>]*aria-pressed="true"[^>]*data-state="on"[^>]*aria-label="Monday 07"[^>]*>07</);
    expect(out).toMatch(/<button[^>]*aria-pressed="false"[^>]*data-state="off"[^>]*aria-label="Monday 08"[^>]*>08</);
    expect(out).toMatch(
      /<button[^>]*aria-pressed="false"[^>]*aria-label="Monday 00, no break"[^>]*data-marked=""[^>]*>00</,
    );
    expect(out).toMatch(
      /<button[^>]*aria-pressed="true"[^>]*aria-label="Monday 23, no break"[^>]*data-marked=""[^>]*>23</,
    );
    expect(out.match(/data-marked=""/g)).toHaveLength(7);

    const plain = html(<HourPicker aria-label="Every day" hours={[]} onToggle={() => {}} disabled />);
    expect(plain).not.toContain('aria-pressed="true"');
    expect(plain).not.toContain("data-marked");
    expect(plain.match(/ disabled=""/g)).toHaveLength(24);
  });

  test("NavItem draws its icon before the words, also inside the link it is given", () => {
    const own = html(
      <NavItem href="/alerts" icon="alerts">
        Alerts
      </NavItem>,
    );
    expect(own).toMatch(
      /^<a class="tb-nav-item" href="\/alerts"><svg class="tb-icon" width="16"[^>]*><path d="[^"]+"><\/path><\/svg>Alerts<\/a>$/,
    );
    const child = html(
      <NavItem asChild icon="devices" current>
        <a href="/devices">Devices</a>
      </NavItem>,
    );
    expect(child).toMatch(
      /^<a href="\/devices" class="tb-nav-item" aria-current="page"><svg class="tb-icon"[^>]*>.*<\/svg>Devices<\/a>$/,
    );
    expect(html(<NavItem href="/log">Log</NavItem>)).toBe('<a class="tb-nav-item" href="/log">Log</a>');
  });

  test("Frame keeps a dock out of what folds away: between the head and the body", () => {
    const out = html(
      <Frame head={<Brand />} sidebar={<SidebarFoot>Station admin</SidebarFoot>} dock={<p>Player</p>}>
        <Page>Now playing</Page>
      </Frame>,
    );
    expect(out).toMatch(
      /<\/button><\/div><div class="tb-sidebar-dock"><p>Player<\/p><\/div><div id="[^"]+" class="tb-sidebar-body">/,
    );
    const without = html(
      <Frame head={<Brand />} sidebar={<SidebarFoot>Station admin</SidebarFoot>}>
        <Page>Now playing</Page>
      </Frame>,
    );
    expect(without).not.toContain("tb-sidebar-dock");
  });

  test("MiniPlayer is a region with one named button: play when still, pause while it goes", () => {
    const still = html(<MiniPlayer station="Radio Dune" state="idle" toggleLabel="Listen live" onToggle={() => {}} />);
    expect(still).toStartWith(
      '<section class="tb-mini-player" data-state="idle"><button type="button" class="tb-mini-player-toggle" aria-label="Listen live">',
    );
    expect(still).toContain("M7 4.5v15l12-7.5z");
    expect(still).not.toContain("tb-mini-player-bars");
    expect(still).not.toContain("tb-mini-player-title");

    const playing = html(
      <MiniPlayer
        station="Radio Dune"
        title="Harbour Wall"
        detail="The Tidelines"
        state="playing"
        live
        toggleLabel="Stop listening"
        onToggle={() => {}}
        aria-label="Live player"
      />,
    );
    expect(playing).toContain('aria-label="Live player"');
    expect(playing).toContain("M8.5 5v14M15.5 5v14");
    expect(playing).toContain('<span class="tb-mini-player-dot" aria-hidden="true"></span>');
    expect(playing).toContain('<span class="tb-mini-player-bars" aria-hidden="true">');
    expect(playing).toContain('<div class="tb-mini-player-title">Harbour Wall</div>');
    expect(playing).toContain('<div class="tb-mini-player-detail">The Tidelines</div>');
    // A stand-in for the station on air has no red dot.
    const stream = html(<MiniPlayer station="Radio Dune" state="playing" toggleLabel="Stop" onToggle={() => {}} />);
    expect(stream).not.toContain("tb-mini-player-dot");
  });

  test("Frame puts the sidebar beside the top bar and the page, folded behind a button for a narrow screen", () => {
    const out = html(
      <Frame
        head={<Brand />}
        sidebar={
          <>
            <Nav aria-label="Main">
              <NavGroup label="Live">
                <NavItem href="/on-air" current>
                  On air
                </NavItem>
              </NavGroup>
            </Nav>
            <SidebarFoot>Station admin</SidebarFoot>
          </>
        }
      >
        <TopBar trail={<Trail steps={["Radio Beach", "On air"]} />} actions={<Button>Insert item</Button>} />
        <Page>Now playing</Page>
      </Frame>,
    );
    expect(out).toStartWith(
      '<div class="tb-frame"><aside class="tb-sidebar"><div class="tb-sidebar-head"><div class="tb-brand">',
    );
    // The button says that the rest is folded away, and names what it opens.
    const opens =
      /<button class="tb-button tb-sidebar-toggle" data-variant="secondary" type="button" aria-expanded="false" aria-controls="([^"]+)">Menu<svg class="tb-icon"/.exec(
        out,
      );
    expect(opens).not.toBeNull();
    expect(out).toContain(`</button></div><div id="${opens?.[1]}" class="tb-sidebar-body"><nav class="tb-nav"`);
    // A group is named by its word, which is a heading of the sidebar and no item of it.
    const group =
      /<div role="group" aria-labelledby="([^"]+)" class="tb-nav-group"><div id="([^"]+)" class="tb-nav-label">Live<\/div>/.exec(
        out,
      );
    expect(group?.[1]).toBe(group?.[2] ?? "missing");
    expect(out).toContain('<div class="tb-sidebar-foot">Station admin</div></div></aside><div class="tb-frame-main">');
    expect(out).toContain('<header class="tb-topbar"><nav aria-label="You are here">');
    expect(out).toContain('<main class="tb-page">Now playing</main>');
  });

  test("Trail makes its last step the heading of the page, and only that one", () => {
    const out = html(<Trail steps={["Radio Horizon", "Radio Beach", "Alerts"]} />);
    expect(out).toContain("<li>Radio Horizon</li><li>Radio Beach</li>");
    expect(out).toContain('<li aria-current="page"><h1>Alerts</h1></li>');
    expect(out.match(/<h1>/g)).toHaveLength(1);
  });

  test("TopBar leaves the actions out when there are none", () => {
    expect(html(<TopBar trail={<Trail steps={["On air"]} />} />)).not.toContain("tb-topbar-actions");
  });

  test("Stage is a page of its own with the brand, one heading and a lead", () => {
    const out = html(
      <Stage title="Sign in" lead="Use the address you were invited on.">
        <form />
      </Stage>,
    );
    expect(out).toStartWith('<main class="tb-stage"><div class="tb-stage-box"><div class="tb-brand">');
    expect(out).toContain("<h1>Sign in</h1><p>Use the address you were invited on.</p>");
    expect(html(<Stage title="Sign in" />)).not.toContain("<p>");
  });

  test("initialsOf: two words give their first letters, one word its first two", () => {
    expect(initialsOf("Radio Beach")).toBe("RB");
    expect(initialsOf("station admin")).toBe("SA");
    expect(initialsOf("Tinbox")).toBe("TI");
    expect(initialsOf("  Radio   Noordzee  Nationaal ")).toBe("RN");
    expect(initialsOf("106.1 FM")).toBe("1F");
    expect(initialsOf("Émile Zola")).toBe("ÉZ");
    // An accent written as a sign of its own stays on its letter.
    expect(initialsOf("E\u0301mile Zola")).toBe("E\u0301Z");
    expect(initialsOf("x")).toBe("X");
    expect(initialsOf("")).toBe("?");
    expect(initialsOf(" - ")).toBe("?");
  });

  test("Initials are decorative: the name stands beside them", () => {
    expect(html(<Initials name="Radio Beach" />)).toBe(
      '<span class="tb-initials" data-shape="square" aria-hidden="true">RB</span>',
    );
    expect(html(<Initials name="Station admin" shape="round" />)).toContain('data-shape="round"');
  });

  test("FormField ties its label, its help and what is wrong to the input", () => {
    const plain = html(<FormField label="Email" id="email" type="email" hint="The address you were invited on." />);
    expect(plain).toContain('<label class="tb-form-label" for="email">Email</label>');
    expect(plain).toContain('<input id="email" aria-describedby="email-note" type="email"/>');
    expect(plain).toContain('<p class="tb-form-hint" id="email-note">The address you were invited on.</p>');
    expect(plain).not.toContain("aria-invalid");

    const wrong = html(<FormField label="Password" id="pw" hint="Ten characters or more." error="Too short." />);
    expect(wrong).toContain('<div class="tb-field" data-invalid="">');
    expect(wrong).toContain('aria-invalid="true"');
    expect(wrong).toContain('<p class="tb-form-error" id="pw-note" role="alert">Too short.</p>');
    expect(wrong).not.toContain("Ten characters or more.");

    const bare = html(<FormField label="Name" id="name" error="" />);
    expect(bare).not.toContain("aria-describedby");
    expect(bare).not.toContain("data-invalid");
  });

  test("SelectField ties its label, its help and what is wrong to the select", () => {
    const plain = html(
      <SelectField label="Model" id="model" hint="As it says on the device." defaultValue="ups">
        <option value="ups">UPS</option>
        <option value="other">Any SNMP device</option>
      </SelectField>,
    );
    expect(plain).toContain('<label class="tb-form-label" for="model">Model</label>');
    expect(plain).toContain('<div class="tb-field tb-field-select">');
    expect(plain).toContain('<select id="model" aria-describedby="model-note">');
    expect(plain).toContain('<option value="ups" selected="">UPS</option>');
    expect(plain).toContain('<p class="tb-form-hint" id="model-note">As it says on the device.</p>');
    // The arrow is drawn beside the select, for the eye only.
    expect(plain).toContain('<svg class="tb-icon"');
    expect(plain).toContain('aria-hidden="true"');

    const wrong = html(
      <SelectField label="Model" id="model" hint="As it says on the device." error="Pick a model.">
        <option value="">Pick one</option>
      </SelectField>,
    );
    expect(wrong).toContain('<div class="tb-field tb-field-select" data-invalid="">');
    expect(wrong).toContain('aria-invalid="true"');
    expect(wrong).toContain('<p class="tb-form-error" id="model-note" role="alert">Pick a model.</p>');
    expect(wrong).not.toContain("As it says on the device.");
  });

  test("TextAreaField ties its label, its help and what is wrong to a text of several lines", () => {
    const plain = html(
      <TextAreaField label="Address" id="address" hint="As it goes on an invoice." defaultValue="Quay 1" />,
    );
    expect(plain).toContain('<label class="tb-form-label" for="address">Address</label>');
    expect(plain).toContain('<div class="tb-field tb-field-text">');
    expect(plain).toContain('<textarea id="address" rows="3" aria-describedby="address-note">Quay 1</textarea>');
    expect(plain).toContain('<p class="tb-form-hint" id="address-note">As it goes on an invoice.</p>');

    const wrong = html(
      <TextAreaField label="Notes" id="notes" rows={5} hint="For the station only." error="Too long." />,
    );
    expect(wrong).toContain('<div class="tb-field tb-field-text" data-invalid="">');
    expect(wrong).toContain('<textarea id="notes" rows="5" aria-invalid="true" aria-describedby="notes-note">');
    expect(wrong).toContain('<p class="tb-form-error" id="notes-note" role="alert">Too long.</p>');
    expect(wrong).not.toContain("For the station only.");
  });

  test("FileDrop says everything in the app's words, the browser's input out of sight but tied to them", () => {
    const plain = html(
      <FileDrop
        id="news"
        label="Drop the audio file here"
        choose="Choose a file"
        hint="100 MB at most."
        accept="audio/*"
        onFile={() => undefined}
      />,
    );
    expect(plain).toContain('<div class="tb-file-drop">');
    expect(plain).toContain('<span class="tb-file-drop-label">Drop the audio file here</span>');
    expect(plain).toContain('<label class="tb-button" data-size="sm" for="news">Choose a file</label>');
    expect(plain).toContain('<input type="file" id="news" accept="audio/*" aria-describedby="news-note"/>');
    expect(plain).toContain('<p class="tb-form-hint" id="news-note">100 MB at most.</p>');

    const wrong = html(
      <FileDrop id="news" label="Drop" choose="Choose" error="This file is empty." disabled onFile={() => undefined} />,
    );
    expect(wrong).toContain('<div class="tb-file-drop" data-invalid="" data-disabled="">');
    expect(wrong).toContain('aria-invalid="true"');
    expect(wrong).toContain('<p class="tb-form-error" id="news-note" role="alert">This file is empty.</p>');
  });

  test("FileField is the browser's own file input as a field, with its help and what is wrong tied to it", () => {
    const plain = html(<FileField label="Audio file" id="audio" accept="audio/*" hint="100 MB at most." />);
    expect(plain).toContain('<label class="tb-form-label" for="audio">Audio file</label>');
    expect(plain).toContain('<div class="tb-field tb-field-file">');
    expect(plain).toContain('<input type="file" id="audio" aria-describedby="audio-note" accept="audio/*"/>');
    expect(plain).toContain('<p class="tb-form-hint" id="audio-note">100 MB at most.</p>');

    const wrong = html(<FileField label="Audio file" id="audio" hint="100 MB at most." error="This file is empty." />);
    expect(wrong).toContain('<div class="tb-field tb-field-file" data-invalid="">');
    expect(wrong).toContain('aria-invalid="true"');
    expect(wrong).toContain('<p class="tb-form-error" id="audio-note" role="alert">This file is empty.</p>');
    expect(wrong).not.toContain("100 MB at most.");
  });

  test("CheckField is the browser's own checkbox with a label that ticks it, and its hint tied to it", () => {
    const plain = html(<CheckField label="Programmer" id="programmer" defaultChecked />);
    expect(plain).toBe(
      '<div class="tb-check"><input type="checkbox" id="programmer" checked=""/><label for="programmer">Programmer</label></div>',
    );
    const hinted = html(<CheckField label="Viewer" id="viewer" hint="Changes nothing." disabled />);
    expect(hinted).toContain('<input type="checkbox" id="viewer" aria-describedby="viewer-note" disabled=""/>');
    expect(hinted).toContain('<span class="tb-check-hint" id="viewer-note">Changes nothing.</span>');
    // Without an id it makes one, so the label still ticks the box.
    const made = html(<CheckField label="Ad sales" />);
    const id = /<input type="checkbox" id="([^"]+)"/.exec(made)?.[1];
    expect(id).toBeDefined();
    expect(made).toContain(`<label for="${id}">Ad sales</label>`);
  });

  test("FormField makes an id of its own when it is given none", () => {
    const out = html(<FormField label="Name" />);
    const id = /<label class="tb-form-label" for="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeDefined();
    expect(out).toContain(`<input id="${id}"`);
  });

  test("Switcher is a button that names what is chosen, and opens a menu", () => {
    const out = html(
      <Menu>
        <MenuTrigger asChild>
          <Switcher name="Radio Beach" note="2 stations" />
        </MenuTrigger>
      </Menu>,
    );
    expect(out).toStartWith('<button type="button" class="tb-switcher"');
    expect(out).toContain('aria-haspopup="menu"');
    expect(out).toContain('<span class="tb-switcher-name">Radio Beach</span>');
    expect(out).toContain('<span class="tb-switcher-note">2 stations</span>');
    expect(html(<Switcher name="Station admin" shape="round" plain />)).toContain('data-plain=""');
  });

  test("Meter is decorative: filled as high as the level stands, with its scale under it", () => {
    const out = html(
      <Meter
        value={0.695}
        ticks={[
          { at: 0, label: "-40" },
          { at: 0.5, label: "-20" },
          { at: 1, label: "0" },
        ]}
      />,
    );
    expect(out).toStartWith('<div class="tb-meter" aria-hidden="true">');
    expect(out).toContain('<div class="tb-meter-fill" style="width:69.5%"></div>');
    expect(out).toContain('<span data-end="first" style="left:0%">-40</span>');
    expect(out).toContain('<span style="left:50%">-20</span>');
    expect(out).toContain('<span data-end="last" style="left:100%">0</span>');
  });

  test("Meter of a level that was not measured is an empty track, and never draws past its ends", () => {
    const unmeasured = html(<Meter value={null} />);
    expect(unmeasured).toBe('<div class="tb-meter" aria-hidden="true"><div class="tb-meter-track"></div></div>');
    expect(html(<Meter value={1.7} />)).toContain("width:100%");
    expect(html(<Meter value={-0.2} />)).toContain("width:0%");
    expect(html(<Meter value={Number.NaN} />)).toContain("width:0%");
  });

  test("Wall is a page of its own: one heading for what it is of, lights, a clock, and a foot", () => {
    const out = html(
      <Wall title="Radio Beach" lights={<LiveBadge>ON AIR</LiveBadge>} clock="14:23:07" foot="Leave">
        <p>parts</p>
      </Wall>,
    );
    expect(out).toStartWith('<main class="tb-wall"><header class="tb-wall-head">');
    expect(out.match(/<h1>/g)).toHaveLength(1);
    expect(out).toContain("<h1>Radio Beach</h1>");
    expect(out).toContain('<div class="tb-wall-lights"><span class="tb-live">ON AIR</span></div>');
    expect(out).toContain('<div class="tb-wall-clock">14:23:07</div>');
    expect(out).toContain('</header><p>parts</p><footer class="tb-wall-foot">Leave</footer></main>');
    const bare = html(<Wall title="Radio Beach" />);
    expect(bare).not.toContain("tb-wall-lights");
    expect(bare).not.toContain("tb-wall-clock");
    expect(bare).not.toContain("<footer");
  });

  test("WallPart is named by its title, which is no heading", () => {
    const out = html(
      <WallPart title="Coming up" aside="5 entries">
        x
      </WallPart>,
    );
    const id = /aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeDefined();
    expect(out).toContain(`<span id="${id}" class="tb-wall-part-title">Coming up</span>5 entries</div>x</section>`);
    expect(out).not.toMatch(/<h\d/);
    expect(html(<WallPart>x</WallPart>)).toBe('<section class="tb-wall-part">x</section>');
  });

  test("WallList is a list, ordered when its order says something", () => {
    const rows = <li>Glass Kites</li>;
    expect(html(<WallList>{rows}</WallList>)).toBe('<ul class="tb-wall-list"><li>Glass Kites</li></ul>');
    expect(html(<WallList ordered>{rows}</WallList>)).toStartWith('<ol class="tb-wall-list">');
  });

  test("EmptyState says what is missing and what to do", () => {
    const out = html(
      <EmptyState title="No stations yet" action={<Button variant="primary">Add a station</Button>}>
        A station is one programme on air.
      </EmptyState>,
    );
    expect(out).toContain('<div class="tb-empty-title">No stations yet</div>');
    expect(out).toContain('<div class="tb-empty-action"><button');
    expect(html(<EmptyState title="Nothing is wrong" />)).toBe(
      '<div class="tb-empty"><div class="tb-empty-title">Nothing is wrong</div></div>',
    );
  });

  test("Waveform is a group of sliders where its marks can move, and draws nothing it cannot measure", () => {
    const levels = { pointMs: 20, peak: new Uint8Array([0, 255, 243]), rms: new Uint8Array([0, 243, 231]) };
    const marks = [{ key: "in", atMs: 20, label: "In", name: "Cue in" }];
    const still = html(<Waveform aria-label="Harbour Wall" levels={levels} durationMs={60} marks={marks} />);
    expect(still).toStartWith('<div role="group" aria-label="Harbour Wall" class="tb-waveform" data-size="large">');
    expect(still).toContain('<div class="tb-waveform-mark" style="left:33.333%" aria-hidden="true">');
    expect(still).toContain('<svg class="tb-waveform-drawing"');
    const moving = html(
      <Waveform
        aria-label="Harbour Wall"
        levels={levels}
        durationMs={60}
        marks={marks}
        chosen="in"
        onMarkMove={() => undefined}
        timeWords={(ms) => `${ms} ms`}
        type="music"
        headMs={40}
        live
        scale
      />,
    );
    expect(moving).toContain('data-type="music"');
    expect(moving).toContain(
      'role="slider" tabindex="0" aria-label="Cue in" aria-valuemin="0" aria-valuemax="60" aria-valuenow="20" aria-valuetext="20 ms"',
    );
    expect(moving).toContain('data-chosen=""');
    expect(moving).toContain('<span class="tb-waveform-head" data-live="" style="left:66.667%">');
    expect(moving).toContain('<div class="tb-waveform-scale" aria-hidden="true">');
  });

  test("a level is drawn by its decibels from -48 dBFS, squared", () => {
    expect(waveHeight(255)).toBe(1);
    expect(waveHeight(255 - 48)).toBe(0.25);
    expect(waveHeight(255 - 96)).toBe(0);
    expect(waveHeight(0)).toBe(0);
    expect([...levelBytes("AP8=")]).toEqual([0, 255]);
  });

  test("waveform columns take the loudest peak and the mean level of the points they cover", () => {
    const levels = { pointMs: 10, peak: new Uint8Array([255, 207, 0, 0]), rms: new Uint8Array([255, 207, 0, 0]) };
    expect(waveColumns(levels, 0, 40, 2)).toEqual([
      { fromMs: 0, toMs: 20, peak: 1, rms: 0.625 },
      { fromMs: 20, toMs: 40, peak: 0, rms: 0 },
    ]);
    // A column narrower than a point shows the point it lies in.
    expect(waveColumns(levels, 0, 10, 4).map((column) => column.peak)).toEqual([1, 1, 1, 1]);
    expect(waveColumns(levels, 0, 0, 4)).toEqual([]);
  });

  test("a scale of times goes by a round step", () => {
    expect(scaleTicks(0, 254_000, 8)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
    expect(scaleTicks(197_000, 203_000, 8)).toEqual([197_000, 198_000, 199_000, 200_000, 201_000, 202_000, 203_000]);
    expect(scaleTicks(0, 0, 8)).toEqual([]);
  });

  test("flags that would cover each other take a second row, and one at the right edge hangs left", () => {
    const marks = [
      { key: "in", atMs: 0, label: "Start" },
      { key: "intro", atMs: 12_000, label: "Intro" },
      { key: "next", atMs: 250_000, label: "Next" },
      { key: "out", atMs: 254_000, label: "End" },
    ];
    const places = flagPlaces(marks, 0, 257_000, 1000);
    expect(places.get("in")).toEqual({ row: 0, left: false });
    expect(places.get("intro")).toEqual({ row: 1, left: false });
    expect(places.get("next")).toEqual({ row: 0, left: true });
    expect(places.get("out")).toEqual({ row: 1, left: true });
    // Far apart, they all keep the first row.
    expect([...flagPlaces(marks, 0, 257_000, 10_000).values()].map((place) => place.row)).toEqual([0, 0, 0, 0]);
  });
});
