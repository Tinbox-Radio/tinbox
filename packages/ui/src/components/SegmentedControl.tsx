import * as ToggleGroup from "@radix-ui/react-toggle-group";
import type { ReactNode } from "react";

export interface SegmentedOption<V extends string> {
  value: V;
  label: ReactNode;
}

export interface SegmentedControlProps<V extends string> {
  options: ReadonlyArray<SegmentedOption<V>>;
  value: V;
  onValueChange: (value: V) => void;
  "aria-label": string;
}

/** One-of-many filter (e.g. All / Music / Breaks). Keyboard and screen-reader support from Radix. */
export function SegmentedControl<V extends string>({
  options,
  value,
  onValueChange,
  "aria-label": ariaLabel,
}: SegmentedControlProps<V>) {
  return (
    <ToggleGroup.Root
      type="single"
      className="tb-segmented"
      value={value}
      aria-label={ariaLabel}
      onValueChange={(v) => {
        // Radix sends "" when the active item is clicked again; a segmented control always has a value.
        const next = options.find((o) => o.value === v);
        if (next) onValueChange(next.value);
      }}
    >
      {options.map((o) => (
        <ToggleGroup.Item key={o.value} value={o.value} className="tb-segmented-item">
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
