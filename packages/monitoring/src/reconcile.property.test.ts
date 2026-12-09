import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { isWorse, type AlertCode, type Change, type Finding, type OpenAlert, type Severity } from "./model.ts";
import { reconcile } from "./reconcile.ts";

/**
 * A store of open alerts as the database keeps it, and rounds of findings played against it.
 * Whatever the checks say, in whatever order, the rules of `reconcile` must hold.
 */

const CODES = ["box_silent", "bulletin_late", "source_failing"] as const satisfies readonly AlertCode[];
const SETTLE = 100;
const settleMs = (code: AlertCode): number => (code === "box_silent" ? SETTLE : 0);

interface Stored extends OpenAlert {
  opened: number;
}

/** What the writer does with each change. */
function apply(store: Map<string, Stored>, changes: readonly Change[], counter: { next: number }): void {
  for (const change of changes) {
    if (change.kind === "open") {
      counter.next += 1;
      const id = `alr_${counter.next}`;
      store.set(id, {
        id,
        code: change.finding.code,
        subjectId: change.finding.subject.id,
        aspect: change.finding.aspect ?? "",
        subjectName: change.finding.subject.name,
        severity: change.finding.level,
        since: change.finding.since,
        detail: change.finding.detail,
        recoveringSince: null,
        opened: counter.next,
      });
      continue;
    }
    const alert = store.get(change.alertId);
    if (alert === undefined) throw new Error(`a change names an alert that is not open: ${change.alertId}`);
    if (change.kind === "resolve") {
      store.delete(change.alertId);
    } else if (change.kind === "recovering") {
      alert.recoveringSince = change.since;
    } else {
      // worse and refresh: the facts of now, and never a milder severity than it had.
      if (change.kind === "worse") alert.severity = change.finding.level;
      alert.subjectName = change.finding.subject.name;
      alert.since = change.finding.since;
      alert.detail = change.finding.detail;
      alert.recoveringSince = null;
    }
  }
}

const finding = fc
  .record({
    code: fc.constantFrom(...CODES),
    subject: fc.constantFrom("a", "b", "c"),
    level: fc.constantFrom<Finding["level"]>("ok", "unknown", "warning", "error"),
    failures: fc.integer({ min: 1, max: 4 }),
  })
  .map(({ code, subject, level, failures }): Finding => {
    const about = { kind: "feed", id: subject, name: `Feed ${subject}` } as const;
    if (level === "ok" || level === "unknown") return { subject: about, code, level };
    return { subject: about, code, level, since: null, detail: { code: "source_failing", failures, error: null } };
  });

const round = fc.record({
  findings: fc.array(finding, { maxLength: 8 }),
  codes: fc.subarray([...CODES], { minLength: 1 }),
  wait: fc.integer({ min: 0, max: 150 }),
});

describe("whatever the checks say", () => {
  test("alerts stay one per thing, only get worse, and a round played twice changes nothing more", () => {
    fc.assert(
      fc.property(fc.array(round, { maxLength: 12 }), (rounds) => {
        const store = new Map<string, Stored>();
        const counter = { next: 0 };
        let now = 1_000_000;
        for (const { findings, codes, wait } of rounds) {
          now += wait;
          const before = new Map([...store].map(([id, alert]) => [id, { ...alert }]));
          const input = { findings, codes: new Set(codes), now, settleMs };
          const changes = reconcile({ ...input, open: [...store.values()] });
          apply(store, changes, counter);

          // One open alert per subject and kind of trouble.
          const keys = [...store.values()].map((alert) => `${alert.code} ${alert.subjectId}`);
          expect(new Set(keys).size).toBe(keys.length);

          const said = new Map<string, Set<Finding["level"]>>();
          for (const found of findings) {
            const key = `${found.code} ${found.subject.id}`;
            said.set(key, (said.get(key) ?? new Set()).add(found.level));
          }
          const inRound = (code: string): boolean => codes.some((candidate) => candidate === code);

          for (const [id, was] of before) {
            const is = store.get(id);
            const levels = said.get(`${was.code} ${was.subjectId}`);
            if (is !== undefined) {
              // Never milder than it was.
              expect(isWorse(was.severity, is.severity)).toBe(false);
              continue;
            }
            // It was closed: its kind was looked for, and nothing said it is wrong or not known.
            expect(inRound(was.code)).toBe(true);
            expect(levels?.has("warning") ?? false).toBe(false);
            expect(levels?.has("error") ?? false).toBe(false);
            expect(levels?.has("unknown") ?? false).toBe(false);
            // Found right, it stayed right for its settling time first.
            if (levels?.has("ok") && settleMs(CODES.find((code) => code === was.code) ?? "bulletin_late") > 0) {
              expect(was.recoveringSince).not.toBeNull();
              expect(now - (was.recoveringSince ?? now)).toBeGreaterThanOrEqual(SETTLE);
            }
          }

          for (const alert of store.values()) {
            if (before.has(alert.id)) continue;
            // It was opened: its kind was looked for and something said it is wrong, at this severity.
            const levels = said.get(`${alert.code} ${alert.subjectId}`);
            expect(inRound(alert.code)).toBe(true);
            const worst: Severity | undefined = levels?.has("error")
              ? "error"
              : levels?.has("warning")
                ? "warning"
                : undefined;
            expect(alert.severity).toBe(worst ?? "error");
            expect(worst).toBeDefined();
          }

          // The same round again, at the same moment: nothing left to do.
          expect(reconcile({ ...input, open: [...store.values()] })).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });

  test("a round in which no check can tell changes nothing at all", () => {
    fc.assert(
      fc.property(fc.array(round, { maxLength: 6 }), fc.array(finding, { maxLength: 8 }), (rounds, last) => {
        const store = new Map<string, Stored>();
        const counter = { next: 0 };
        let now = 1_000_000;
        for (const { findings, codes, wait } of rounds) {
          now += wait;
          apply(
            store,
            reconcile({ open: [...store.values()], findings, codes: new Set(codes), now, settleMs }),
            counter,
          );
        }
        // Every subject with an alert is answered "unknown"; nothing else is said.
        const unknown: Finding[] = [...store.values()].flatMap((alert) =>
          CODES.filter((code) => code === alert.code).map((code) => ({
            subject: { kind: "feed", id: alert.subjectId, name: alert.subjectName },
            code,
            level: "unknown",
          })),
        );
        const extra = last.map((found): Finding => ({ subject: found.subject, code: found.code, level: "unknown" }));
        const changes = reconcile({
          open: [...store.values()],
          findings: [...unknown, ...extra],
          codes: new Set(CODES),
          now: now + 10_000,
          settleMs,
        });
        expect(changes).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
