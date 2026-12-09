import { Slot } from "@radix-ui/react-slot";
import type { AnchorHTMLAttributes, HTMLAttributes } from "react";

/** A list to choose one thing from, such as the hours of a day: each row is a `Choice`. */
export function ChoiceList({ className, ...rest }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={className ? `tb-choices ${className}` : "tb-choices"} {...rest} />;
}

export interface ChoiceProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  /** This is the one that is open beside the list. */
  chosen?: boolean;
  /** Render the child (e.g. a TanStack Router <Link>) with the row's styling. */
  asChild?: boolean;
}

/** One row of a `ChoiceList`: a link as wide as the list. */
export function Choice({ chosen = false, asChild = false, className, ...rest }: ChoiceProps) {
  const Comp = asChild ? Slot : "a";
  return (
    <li>
      <Comp
        className={className ? `tb-choice ${className}` : "tb-choice"}
        data-chosen={chosen ? "" : undefined}
        aria-current={chosen ? "true" : undefined}
        {...rest}
      />
    </li>
  );
}
