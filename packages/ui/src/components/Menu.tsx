import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ReactNode } from "react";

/** A menu that opens from a button. Keyboard, focus and screen-reader support from Radix. */
export const Menu = DropdownMenu.Root;

/** The button that opens the menu: `<MenuTrigger asChild><Button>…</Button></MenuTrigger>`. */
export const MenuTrigger = DropdownMenu.Trigger;

export interface MenuContentProps {
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  /** As wide as the button that opened it. */
  fill?: boolean;
  "aria-label"?: string;
  children: ReactNode;
}

export function MenuContent({ align = "start", side = "bottom", fill = false, children, ...rest }: MenuContentProps) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        className="tb-menu"
        align={align}
        side={side}
        sideOffset={4}
        collisionPadding={8}
        data-fill={fill ? "" : undefined}
        {...rest}
      >
        {children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}

export interface MenuItemProps {
  onSelect?: () => void;
  disabled?: boolean;
  /** Render the child (e.g. a router link) as the item. */
  asChild?: boolean;
  children: ReactNode;
}

export function MenuItem({ onSelect, disabled = false, asChild = false, children }: MenuItemProps) {
  return (
    <DropdownMenu.Item
      className="tb-menu-item"
      disabled={disabled}
      asChild={asChild}
      {...(onSelect ? { onSelect } : {})}
    >
      {children}
    </DropdownMenu.Item>
  );
}

export interface MenuChoiceProps<V extends string> {
  /** The one that is chosen now. */
  value: V;
  onValueChange: (value: V) => void;
  options: ReadonlyArray<{ value: V; label: ReactNode }>;
}

/** One of several, inside a menu: the chosen one carries a mark. */
export function MenuChoice<V extends string>({ value, onValueChange, options }: MenuChoiceProps<V>) {
  return (
    <DropdownMenu.RadioGroup
      value={value}
      onValueChange={(chosen) => {
        const next = options.find((option) => option.value === chosen);
        if (next) onValueChange(next.value);
      }}
    >
      {options.map((option) => (
        <DropdownMenu.RadioItem key={option.value} value={option.value} className="tb-menu-item">
          <span className="tb-menu-item-text">{option.label}</span>
          <DropdownMenu.ItemIndicator className="tb-menu-mark" aria-hidden="true" />
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <DropdownMenu.Label className="tb-menu-label">{children}</DropdownMenu.Label>;
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="tb-menu-separator" />;
}
