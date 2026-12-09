import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./Icon.tsx";
import { Initials } from "./Initials.tsx";

export interface SwitcherProps extends Omit<ComponentProps<"button">, "children" | "name"> {
  /** What is chosen now: a station, an organisation, a person. */
  name: string;
  /** A second, quieter line under the name. */
  note?: ReactNode;
  /** `square` for a station or an organisation, `round` for a person. Default `square`. */
  shape?: "square" | "round";
  /** Without an outline, for the foot of the sidebar. */
  plain?: boolean;
}

/**
 * The button that names what you are looking at and opens the list of the others. Use it as the
 * trigger of a `Menu`: `<MenuTrigger asChild><Switcher name="Radio Beach" /></MenuTrigger>`.
 */
export function Switcher({ name, note, shape = "square", plain = false, className, type, ...rest }: SwitcherProps) {
  return (
    <button
      type={type ?? "button"}
      className={className ? `tb-switcher ${className}` : "tb-switcher"}
      data-plain={plain ? "" : undefined}
      {...rest}
    >
      <Initials name={name} shape={shape} />
      <span className="tb-switcher-text">
        <span className="tb-switcher-name">{name}</span>
        {note !== undefined && <span className="tb-switcher-note">{note}</span>}
      </span>
      <Icon name="chevronDown" size={14} />
    </button>
  );
}
