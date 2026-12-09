import { Slot } from "@radix-ui/react-slot";
import type { AnchorHTMLAttributes, HTMLAttributes } from "react";

export function Nav({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <nav className={className ? `tb-nav ${className}` : "tb-nav"} {...rest} />;
}

export interface NavItemProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  current?: boolean;
  /** Render the child (e.g. a TanStack Router <Link>) with nav-item styling. */
  asChild?: boolean;
}

export function NavItem({ current = false, asChild = false, className, ...rest }: NavItemProps) {
  const Comp = asChild ? Slot : "a";
  return (
    <Comp
      className={className ? `tb-nav-item ${className}` : "tb-nav-item"}
      aria-current={current ? "page" : undefined}
      {...rest}
    />
  );
}
