import { isWorse, type AlertCode, type Change, type Finding, type OpenAlert, type Problem } from "./model.ts";

/**
 * From what the checks found to what happens to the stored alerts.
 *
 * - One alert per subject and kind of trouble (and `aspect`, where a check has several findings
 *   about one subject): trouble with an alert already open changes that alert, it never opens
 *   a second.
 * - An alert only gets worse: a warning that became an error stays an error until it is over, so
 *   nobody is told "error" and then left guessing.
 * - An alert is over when its check finds the subject right again, and has kept finding it right
 *   for the settling time of its kind (`settleMs`): a line that comes and goes is one alert, not
 *   a mail every few minutes.
 * - A check that cannot tell (`unknown`) changes nothing.
 * - An open alert whose check ran (`codes`) and said nothing about its subject is about something
 *   that is no longer watched: it is closed as `gone`, and nobody is told.
 */

export interface ReconcileInput {
  /** Every alert that is open at the station. */
  open: readonly OpenAlert[];
  findings: readonly Finding[];
  /** The kinds of trouble this round looked for. Open alerts of other kinds are left alone. */
  codes: ReadonlySet<AlertCode>;
  now: number;
  /** How long a subject must stay right before its alert of this kind is over; 0 for at once. */
  settleMs: (code: AlertCode) => number;
}

const keyOf = (code: string, subjectId: string, aspect: string): string => `${code}\n${subjectId}\n${aspect}`;

/** Which of two findings about the same thing counts: the worse one; `unknown` before `ok`. */
const RANK: Record<Finding["level"], number> = { ok: 0, unknown: 1, warning: 2, error: 3 };

const isProblem = (finding: Finding): finding is Problem => finding.level === "warning" || finding.level === "error";

/** Two values that say the same as JSON, whatever order their keys come in. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => sameJson(value, b[index]));
  }
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  if (left.length !== right.size) return false;
  return left.every(([key, value]) => right.has(key) && sameJson(value, right.get(key)));
}

export function reconcile(input: ReconcileInput): Change[] {
  const found = new Map<string, Finding>();
  for (const finding of input.findings) {
    if (!input.codes.has(finding.code)) continue;
    const key = keyOf(finding.code, finding.subject.id, finding.aspect ?? "");
    const other = found.get(key);
    if (other === undefined || RANK[finding.level] > RANK[other.level]) found.set(key, finding);
  }

  const changes: Change[] = [];
  const answered = new Set<string>();
  for (const alert of input.open) {
    const key = keyOf(alert.code, alert.subjectId, alert.aspect);
    // Two open alerts for one thing cannot be (the database refuses it); the first one counts.
    if (answered.has(key)) continue;
    answered.add(key);
    const code = [...input.codes].find((candidate) => candidate === alert.code);
    if (code === undefined) continue;
    const finding = found.get(key);
    if (finding === undefined) {
      changes.push({ kind: "resolve", alertId: alert.id, resolution: "gone" });
    } else if (isProblem(finding)) {
      if (isWorse(finding.level, alert.severity)) {
        changes.push({ kind: "worse", alertId: alert.id, finding });
      } else if (
        alert.recoveringSince !== null ||
        alert.subjectName !== finding.subject.name ||
        alert.since !== finding.since ||
        !sameJson(alert.detail, finding.detail)
      ) {
        changes.push({ kind: "refresh", alertId: alert.id, finding });
      }
    } else if (finding.level === "ok") {
      const since = alert.recoveringSince ?? input.now;
      if (input.now - since >= input.settleMs(code)) {
        changes.push({ kind: "resolve", alertId: alert.id, resolution: "recovered" });
      } else if (alert.recoveringSince === null) {
        changes.push({ kind: "recovering", alertId: alert.id, since });
      }
    }
  }

  for (const [key, finding] of found) {
    if (!answered.has(key) && isProblem(finding)) changes.push({ kind: "open", finding });
  }
  return changes;
}
