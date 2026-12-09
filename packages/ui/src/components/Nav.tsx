import { Slot } from "@radix-ui/react-slot";
import type { AnchorHTMLAttributes, HTMLAttributes, ReactNode } from "react";

export function Nav({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <nav className={className ? `tb-nav ${className}` : "tb-nav"} {...rest} />;
}

export interface NavGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  /** What the items under it have in common, such as "Programming". */
  label: ReactNode;
}

/** A few nav items under one word. */
export function NavGroup({ label, className, children, ...rest }: NavGroupProps) {
  return (
    <div className={className ? `tb-nav-group ${className}` : "tb-nav-group"} {...rest}>
      <div className="tb-nav-label">{label}</div>
      {children}
    </div>
  );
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
