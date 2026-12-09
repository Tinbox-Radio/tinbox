import type { HTMLAttributes, ReactNode } from "react";

/** A row of figures about one thing, such as an hour: each a `Stat`. It wraps where it has to. */
export function Stats({ className, ...rest }: HTMLAttributes<HTMLDListElement>) {
  return <dl className={className ? `tb-stats ${className}` : "tb-stats"} {...rest} />;
}

export interface StatProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** What the figure is, in a word or two. */
  label: ReactNode;
  /** The figure itself: a time, a length, a count. */
  value: ReactNode;
  /** A few words after it, such as "14 songs". */
  note?: ReactNode;
}

/** One figure with its label above it. */
export function Stat({ label, value, note, className, ...rest }: StatProps) {
  return (
    <div className={className ? `tb-stat ${className}` : "tb-stat"} {...rest}>
      <dt className="tb-stat-label">{label}</dt>
      <dd className="tb-stat-value">
        <span className="tb-mono tb-stat-figure">{value}</span>
        {note !== undefined && note !== null && note !== false && <span className="tb-stat-note">{note}</span>}
      </dd>
    </div>
  );
}
