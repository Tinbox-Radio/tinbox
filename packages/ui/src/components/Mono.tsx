import type { HTMLAttributes } from "react";
import type { ContentType } from "../tokens.ts";

/** Times, lengths, bitrates and levels: always JetBrains Mono with tabular figures. */
export function Mono({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={className ? `tb-mono ${className}` : "tb-mono"} {...rest} />;
}

export interface ContentMarkProps extends HTMLAttributes<HTMLSpanElement> {
  type: ContentType;
}

/** The small square that marks a content type in logs and the hour bar. */
export function ContentMark({ type, className, ...rest }: ContentMarkProps) {
  return (
    <span
      className={className ? `tb-content-mark ${className}` : "tb-content-mark"}
      data-type={type}
      aria-hidden="true"
      {...rest}
    />
  );
}
