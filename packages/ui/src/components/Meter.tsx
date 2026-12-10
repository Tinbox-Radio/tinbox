import type { HTMLAttributes } from "react";

export interface MeterTick {
  /** Where on the scale it stands, from 0 to 1. */
  at: number;
  label: string;
}

export interface MeterProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** How high the level stands on its scale, from 0 to 1; null when nothing was measured. */
  value: number | null;
  /** The scale under the track; none when left out. */
  ticks?: readonly MeterTick[];
}

const NO_TICKS: readonly MeterTick[] = [];

const within = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const share = (value: number): string => `${Math.round(within(value) * 100_000) / 1000}%`;

/**
 * A level on a scale: a track that is filled as high as the level stands, with the scale's
 * numbers under it. A level that was not measured leaves the track empty. Decorative, like
 * `Progress`: say the level as a number beside it, with when it was measured.
 */
export function Meter({ value, ticks = NO_TICKS, className, ...rest }: MeterProps) {
  return (
    <div className={className ? `tb-meter ${className}` : "tb-meter"} aria-hidden="true" {...rest}>
      <div className="tb-meter-track">
        {value !== null && <div className="tb-meter-fill" style={{ width: share(value) }} />}
      </div>
      {ticks.length > 0 && (
        <div className="tb-meter-scale">
          {ticks.map((tick) => (
            <span
              key={tick.label}
              data-end={within(tick.at) === 0 ? "first" : within(tick.at) === 1 ? "last" : undefined}
              style={{ left: share(tick.at) }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
