import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Alert, Badge, Button, ContentMark, LiveBadge, Panel, Row, SegmentedControl, Table } from "./index.ts";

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

  test("Alert uses role=alert only for errors", () => {
    expect(html(<Alert tone="error" title="Dead air" />)).toContain('role="alert"');
    expect(html(<Alert tone="warning" title="Weather bulletin is stale" />)).toContain('role="status"');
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
});
