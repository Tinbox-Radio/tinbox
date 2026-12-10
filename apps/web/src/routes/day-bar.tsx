import { Link } from "@tanstack/react-router";
import { Badge, Button, Icon } from "@tinbox/ui";
import { dayFrom, dayWords, nearWords } from "../lib/schedule-words.ts";
import { stationRoute } from "./station.tsx";

/** The day in the address: today is not written, so the plain address always opens today. */
export const dayInAddress = (day: string, today: string): string | undefined => (day === today ? undefined : day);

/**
 * Which day a screen shows, and the way to the days around it. For every screen of a station
 * whose address names a day: it leads to the same screen on another day, and to today.
 */
export function DayBar({
  day,
  today,
  to,
}: {
  day: string;
  today: string;
  to: "/o/$org/s/$station/schedule" | "/o/$org/s/$station/log" | "/o/$org/s/$station/ads";
}) {
  const params = stationRoute.useParams();
  const near = nearWords(day, today);
  const on = (other: string) => ({ day: dayInAddress(other, today) });
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild iconOnly aria-label="The day before">
          <Link to={to} params={params} search={on(dayFrom(day, -1))}>
            <Icon name="chevronLeft" />
          </Link>
        </Button>
        <Button asChild iconOnly aria-label="The day after">
          <Link to={to} params={params} search={on(dayFrom(day, 1))}>
            <Icon name="chevronRight" />
          </Link>
        </Button>
        <h2 className="m-0 ml-2 text-title">{dayWords(day)}</h2>
        {near !== null && <Badge>{near}</Badge>}
      </div>
      {day !== today && (
        <Button asChild>
          <Link to={to} params={params} search={{}}>
            Today
          </Link>
        </Button>
      )}
    </div>
  );
}
