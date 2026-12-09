import type { HTMLAttributes } from "react";

const SIGN = /[\p{L}\p{N}]/u;
const SIGNS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The letters and digits of a word, each as a reader sees it: an accent stays on its letter. */
const signsOf = (word: string): string[] =>
  Array.from(SIGNS.segment(word), (part) => part.segment).filter((sign) => SIGN.test(sign));

/**
 * The two letters that stand for a name where there is no picture: "Radio Beach" is RB, a
 * single word gives its first two letters, and a name without a letter or digit a question mark.
 */
export function initialsOf(name: string): string {
  const words = name
    .split(/[\s\-_/]+/u)
    .map(signsOf)
    .filter((signs) => signs.length > 0);
  const [first, second] = words;
  if (first === undefined) return "?";
  const letters = second === undefined ? first.slice(0, 2) : [first[0] ?? "", second[0] ?? ""];
  return letters.join("").toUpperCase();
}

export interface InitialsProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  /** The full name; its initials are shown. */
  name: string;
  /** `square` for a station or an organisation, `round` for a person. Default `square`. */
  shape?: "square" | "round";
}

/** A name's initials in a small block. Decorative: the name itself stands beside it. */
export function Initials({ name, shape = "square", className, ...rest }: InitialsProps) {
  return (
    <span
      className={className ? `tb-initials ${className}` : "tb-initials"}
      data-shape={shape}
      aria-hidden="true"
      {...rest}
    >
      {initialsOf(name)}
    </span>
  );
}
