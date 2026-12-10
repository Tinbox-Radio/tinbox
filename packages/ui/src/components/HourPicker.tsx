import * as ToggleGroup from "@radix-ui/react-toggle-group";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const two = (hour: number): string => String(hour).padStart(2, "0");

export interface HourPickerProps {
  /** What the hours are of, said before each hour to a screen reader: "Monday", "Every day". */
  "aria-label": string;
  /** The 24 hours of a day from midnight on: whether each is chosen. */
  hours: readonly boolean[];
  /** An hour was chosen, or let go. */
  onToggle: (hour: number) => void;
  /** Hours set apart from the others for something they lack. */
  marked?: readonly boolean[];
  /** What a marked hour lacks, said after its name to a screen reader: "no break". */
  markedWords?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * The hours of a day, any of which can be chosen: 24 in a row, twelve or six where the screen
 * is narrow. Each is a button that is pressed or not; the arrow keys go from hour to hour
 * (Radix). A marked hour looks apart, and one that is chosen all the same reads as a warning:
 * say beside the picker what the marked hours lack.
 */
export function HourPicker({
  "aria-label": label,
  hours,
  onToggle,
  marked,
  markedWords,
  disabled = false,
  className,
}: HourPickerProps) {
  return (
    <ToggleGroup.Root
      type="multiple"
      className={className ? `tb-hours ${className}` : "tb-hours"}
      aria-label={label}
      disabled={disabled}
      value={HOURS.filter((hour) => hours[hour] === true).map(String)}
      onValueChange={(chosen) => {
        for (const hour of HOURS) {
          if (chosen.includes(String(hour)) !== (hours[hour] === true)) onToggle(hour);
        }
      }}
    >
      {HOURS.map((hour) => {
        const lacks = marked?.[hour] === true;
        return (
          <ToggleGroup.Item
            key={hour}
            value={String(hour)}
            className="tb-hour"
            aria-label={`${label} ${two(hour)}${lacks && markedWords !== undefined ? `, ${markedWords}` : ""}`}
            data-marked={lacks ? "" : undefined}
          >
            {two(hour)}
          </ToggleGroup.Item>
        );
      })}
    </ToggleGroup.Root>
  );
}
