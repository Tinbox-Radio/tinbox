import type { HTMLAttributes } from "react";

export interface ProgressProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** How far it is, from 0 to 1. Anything outside is drawn as the nearest end. */
  value: number;
  /** Places along the way to mark, from 0 to 1: where an intro ends. */
  marks?: readonly number[];
}

const NO_MARKS: readonly number[] = [];

const share = (value: number): string => `${Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)) * 100}%`;

/**
 * How far something is: a thin track that fills from the left, with marks that stand out above
 * and below it. Decorative, like a content mark: say how far it is in words and numbers beside it.
 */
export function Progress({ value, marks = NO_MARKS, className, ...rest }: ProgressProps) {
  return (
    <div className={className ? `tb-progress ${className}` : "tb-progress"} aria-hidden="true" {...rest}>
      <div className="tb-progress-fill" style={{ width: share(value) }} />
      {marks.map((mark) => (
        <div key={mark} className="tb-progress-mark" style={{ left: share(mark) }} />
      ))}
    </div>
  );
}
