import type { HTMLAttributes } from "react";

export type BadgeTone = "neutral" | "ok" | "warning" | "error" | "selected";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

/** Status badge. Colour carries meaning: ok, warning, error; selected uses the link colour. */
export function Badge({ tone = "neutral", className, ...rest }: BadgeProps) {
  return <span className={className ? `tb-badge ${className}` : "tb-badge"} data-tone={tone} {...rest} />;
}

/** The LIVE badge: the only red in the interface. */
export function LiveBadge({ className, children = "LIVE", ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={className ? `tb-live ${className}` : "tb-live"} {...rest}>
      {children}
    </span>
  );
}
