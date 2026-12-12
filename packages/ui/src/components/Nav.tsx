import { Slot, Slottable } from "@radix-ui/react-slot";
import { useId, type AnchorHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.tsx";

export function Nav({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <nav className={className ? `tb-nav ${className}` : "tb-nav"} {...rest} />;
}

export interface NavGroupProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  /** What the items under it have in common, such as "Programming". */
  label: ReactNode;
}

/**
 * A few nav items under one word. The word is a heading of the sidebar, not an item: small
 * capitals that stand back, with room above them, so the groups read as groups. A screen reader
 * hears the items as a group named by it.
 */
export function NavGroup({ label, className, children, ...rest }: NavGroupProps) {
  const labelId = useId();
  return (
    <div
      // A fieldset is for a form's fields; a group of links in a nav is a div with the role.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="group"
      aria-labelledby={labelId}
      className={className ? `tb-nav-group ${className}` : "tb-nav-group"}
      {...rest}
    >
      <div id={labelId} className="tb-nav-label">
        {label}
      </div>
      {children}
    </div>
  );
}

export interface NavItemProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  current?: boolean;
  /** Render the child (e.g. a TanStack Router <Link>) with nav-item styling. */
  asChild?: boolean;
  /** A drawing before the words, the same for the screen wherever it is offered. */
  icon?: IconName;
}

export function NavItem({ current = false, asChild = false, icon, className, children, ...rest }: NavItemProps) {
  const Comp = asChild ? Slot : "a";
  return (
    <Comp
      className={className ? `tb-nav-item ${className}` : "tb-nav-item"}
      aria-current={current ? "page" : undefined}
      {...rest}
    >
      {icon !== undefined && <Icon name={icon} size={16} />}
      <Slottable>{children}</Slottable>
    </Comp>
  );
}
