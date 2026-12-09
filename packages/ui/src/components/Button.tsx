import { Slot } from "@radix-ui/react-slot";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is for the one main action on a screen. Default `secondary`. */
  variant?: ButtonVariant;
  size?: "md" | "sm";
  /** Square button holding only an icon; give it an aria-label. */
  iconOnly?: boolean;
  /** Render the child element (e.g. a router link) with button styling. */
  asChild?: boolean;
  children?: ReactNode;
}

export function Button({
  variant = "secondary",
  size = "md",
  iconOnly = false,
  asChild = false,
  className,
  type,
  ...rest
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={className ? `tb-button ${className}` : "tb-button"}
      data-variant={variant}
      data-size={size === "md" ? undefined : size}
      data-icon-only={iconOnly ? "" : undefined}
      type={asChild ? undefined : (type ?? "button")}
      {...rest}
    />
  );
}
