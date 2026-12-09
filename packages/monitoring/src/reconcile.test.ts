import { describe, expect, test } from "bun:test";
import type { AlertCode, Finding, OpenAlert, Problem, Severity } from "./model.ts";
import { reconcile, sameJson } from "./reconcile.ts";

const NOW = 1_800_000_000_000;
const ALL: ReadonlySet<AlertCode> = new Set(["box_silent", "bulletin_late", "source_failing"]);
const noSettle = (): number => 0;
const threeMinutes = (): number => 180_000;

const silent = (id: string, level: Severity, lastSeenAt = NOW - 300_000): Problem => ({
  subject: { kind: "box", id, name: `Box ${id}` },
  code: "box_silent",
  level,
  since: lastSeenAt,
  detail: { code: "box_silent", role: level === "error" ? "on_air" : "standby", lastSeenAt },
});

const fine = (id: string, level: "ok" | "unknown" = "ok"): Finding => ({
  subject: { kind: "box", id, name: `Box ${id}` },
  code: "box_silent",
  level,
});

const alertFor = (problem: Problem, over: Partial<OpenAlert> = {}): OpenAlert => ({
  id: `alr_${problem.subject.id}`,
  code: problem.code,
  subjectId: problem.subject.id,
  aspect: problem.aspect ?? "",
  subjectName: problem.subject.name,
  severity: problem.level,
  since: problem.since,
  detail: problem.detail,
  recoveringSince: null,
  ...over,
});

describe("from findings to alerts", () => {
  test("trouble without an alert opens one", () => {
    const finding = silent("a", "error");
    expect(reconcile({ open: [], findings: [finding], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([
      { kind: "open", finding },
    ]);
  });

  test("the same trouble again changes nothing", () => {
    const finding = silent("a", "error");
    const open = [alertFor(finding)];
    expect(reconcile({ open, findings: [finding], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([]);
  });

  test("the same trouble with other facts refreshes the alert", () => {
    const open = [alertFor(silent("a", "error", NOW - 900_000))];
    const finding = silent("a", "error", NOW - 300_000);
    expect(reconcile({ open, findings: [finding], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([
      { kind: "refresh", alertId: "alr_a", finding },
    ]);
  });

  test("a subject that was renamed refreshes the alert", () => {
    const finding = silent("a", "error");
    const open = [alertFor(finding, { subjectName: "Old name" })];
    expect(reconcile({ open, findings: [finding], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([
      { kind: "refresh", alertId: "alr_a", finding },
    ]);
  });

  test("a warning that became an error is worse", () => {
    const open = [alertFor(silent("a", "warning"))];
    const finding = silent("a", "error");
    expect(reconcile({ open, findings: [finding], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([
      { kind: "worse", alertId: "alr_a", finding },
    ]);
  });

  test("an error never becomes a warning again while it is open", () => {
    const was = silent("a", "error");
    const open = [alertFor(was)];
    // The same facts as a warning: nothing; other facts: a refresh that keeps the alert's severity to the writer.
    const milder: Problem = { ...was, level: "warning" };
    expect(reconcile({ open, findings: [milder], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([]);
  });

  test("found right, an alert without a settling time is over at once", () => {
    const open = [alertFor(silent("a", "error"))];
    expect(reconcile({ open, findings: [fine("a")], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([
      { kind: "resolve", alertId: "alr_a", resolution: "recovered" },
    ]);
  });

  test("with a settling time it first recovers, and is over only when it stayed right that long", () => {
    const settleMs = threeMinutes;
    const problem = silent("a", "error");
    const first = reconcile({ open: [alertFor(problem)], findings: [fine("a")], codes: ALL, now: NOW, settleMs });
    expect(first).toEqual([{ kind: "recovering", alertId: "alr_a", since: NOW }]);

    const recovering = [alertFor(problem, { recoveringSince: NOW })];
    const early = reconcile({ open: recovering, findings: [fine("a")], codes: ALL, now: NOW + 179_999, settleMs });
    expect(early).toEqual([]);
    const late = reconcile({ open: recovering, findings: [fine("a")], codes: ALL, now: NOW + 180_000, settleMs });
    expect(late).toEqual([{ kind: "resolve", alertId: "alr_a", resolution: "recovered" }]);
  });

  test("trouble again while it settles starts the wait over, and nobody is told anything new", () => {
    const problem = silent("a", "error");
    const recovering = [alertFor(problem, { recoveringSince: NOW - 60_000 })];
    expect(reconcile({ open: recovering, findings: [problem], codes: ALL, now: NOW, settleMs: threeMinutes })).toEqual([
      { kind: "refresh", alertId: "alr_a", finding: problem },
    ]);
  });

  test("a check that cannot tell changes nothing: no alert opens, none is over", () => {
    const open = [alertFor(silent("a", "error"), { recoveringSince: NOW - 10 })];
    const findings = [fine("a", "unknown"), fine("b", "unknown")];
    expect(reconcile({ open, findings, codes: ALL, now: NOW, settleMs: noSettle })).toEqual([]);
  });

  test("an alert about something no longer watched is closed as gone", () => {
    const open = [alertFor(silent("a", "error"))];
    expect(reconcile({ open, findings: [], codes: ALL, now: NOW, settleMs: threeMinutes })).toEqual([
      { kind: "resolve", alertId: "alr_a", resolution: "gone" },
    ]);
  });

  test("alerts of a kind this round did not look for are left alone", () => {
    const open = [alertFor(silent("a", "error"))];
    const codes: ReadonlySet<AlertCode> = new Set(["bulletin_late"]);
    expect(reconcile({ open, findings: [], codes, now: NOW, settleMs: noSettle })).toEqual([]);
    // And a finding of a kind outside the round is not acted on either.
    expect(reconcile({ open: [], findings: [silent("b", "error")], codes, now: NOW, settleMs: noSettle })).toEqual([]);
  });

  test("an alert of a kind this version does not know is left alone", () => {
    const open = [alertFor(silent("a", "error"), { code: "from_the_future" })];
    expect(reconcile({ open, findings: [], codes: ALL, now: NOW, settleMs: noSettle })).toEqual([]);
  });

  test("of two findings about the same thing the worse one counts", () => {
    const worse = silent("a", "error");
    const changes = reconcile({
      open: [],
      findings: [fine("a"), silent("a", "warning"), worse, fine("a", "unknown")],
      codes: ALL,
      now: NOW,
      settleMs: noSettle,
    });
    expect(changes).toEqual([{ kind: "open", finding: worse }]);
  });

  test("the same subject can have one alert per kind of trouble", () => {
    const subject = { kind: "feed", id: "fed_1", name: "News" } as const;
    const late: Problem = {
      subject,
      code: "bulletin_late",
      level: "warning",
      since: NOW,
      detail: { code: "bulletin_late", airsAt: NOW + 1, deadline: NOW, plays: "nothing" },
    };
    const failing: Problem = {
      subject,
      code: "source_failing",
      level: "warning",
      since: null,
      detail: { code: "source_failing", failures: 3, error: null },
    };
    const changes = reconcile({
      open: [alertFor(late)],
      findings: [late, failing],
      codes: ALL,
      now: NOW,
      settleMs: noSettle,
    });
    expect(changes).toEqual([{ kind: "open", finding: failing }]);
  });
});

describe("the same as JSON", () => {
  test("key order does not matter, values do", () => {
    expect(sameJson({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson([1], { 0: 1 })).toBe(false);
    expect(sameJson(null, {})).toBe(false);
    expect(sameJson("a", "a")).toBe(true);
  });
});
