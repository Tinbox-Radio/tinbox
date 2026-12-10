import { Slot } from "@radix-ui/react-slot";
import type { AnchorHTMLAttributes, HTMLAttributes } from "react";

/**
 * The pages of one screen, side by side under its title (a station's clocks and its week): each
 * is a `Tab`. They are links, not a tab list: every page has an address of its own.
 */
export function Tabs({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <nav className={className ? `tb-tabs ${className}` : "tb-tabs"} {...rest} />;
}

export interface TabProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  /** This is the page that shows. A router's link says so itself, with `aria-current="page"`. */
  current?: boolean;
  /** Render the child (e.g. a TanStack Router <Link>) with the tab's styling. */
  asChild?: boolean;
}

/** One page of a `Tabs` row: a link, underlined when it is the page that shows. */
export function Tab({ current = false, asChild = false, className, ...rest }: TabProps) {
  const Comp = asChild ? Slot : "a";
  return (
    <Comp
      className={className ? `tb-tab ${className}` : "tb-tab"}
      aria-current={current ? "page" : undefined}
      {...rest}
    />
  );
}
