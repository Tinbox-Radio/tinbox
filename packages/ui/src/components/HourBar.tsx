import type { HTMLAttributes } from "react";
import type { ContentType } from "../tokens.ts";

export interface HourPart {
  /** Where it starts in the hour, from 0 to 1. */
  from: number;
  /** Where it ends, from 0 to 1. */
  to: number;
  /** What it sounds like; null for what has no colour of its own. */
  type: ContentType | null;
}

export interface HourBarProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  parts: readonly HourPart[];
  /** How far the hour is, from 0 to 1, for an hour on air: what is over fades and a line marks the moment. */
  now?: number | undefined;
  /** The small bar of a row in a list: no scale under it. */
  compact?: boolean;
}

const SCALE = [":00", ":15", ":30", ":45", ":60"] as const;

const within = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const share = (value: number): string => `${Math.round(value * 100_000) / 1000}%`;

/**
 * An hour as a strip: every part in the colour of what it sounds like, as wide as the time it
 * takes. Decorative, like a content mark: the table beside it says the same in words and times.
 */
export function HourBar({ parts, now, compact = false, className, ...rest }: HourBarProps) {
  const moment = now === undefined ? undefined : within(now);
  return (
    <div
      className={className ? `tb-hour-bar ${className}` : "tb-hour-bar"}
      data-compact={compact ? "" : undefined}
      aria-hidden="true"
      {...rest}
    >
      <div className="tb-hour-bar-track">
        {parts.map((part) => {
          const from = within(part.from);
          const to = within(part.to);
          // What takes no time has no place on the strip.
          if (to <= from) return null;
          return (
            <span
              key={`${from}-${to}`}
              className="tb-hour-bar-part"
              data-type={part.type ?? undefined}
              data-over={moment !== undefined && to <= moment ? "" : undefined}
              style={{ left: share(from), width: share(to - from) }}
            />
          );
        })}
        {moment !== undefined && <span className="tb-hour-bar-now" style={{ left: share(moment) }} />}
      </div>
      {!compact && (
        <div className="tb-hour-bar-scale">
          {SCALE.map((label, index) => (
            <span key={label} style={{ left: share(index / (SCALE.length - 1)) }}>
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
