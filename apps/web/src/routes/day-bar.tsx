import { Link } from "@tanstack/react-router";
import { Badge, Button, Icon } from "@tinbox/ui";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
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
  const lang = useLang();
  const near = nearWords(day, today, lang);
  const on = (other: string) => ({ day: dayInAddress(other, today) });
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild iconOnly aria-label={say(lang, { en: "The day before", nl: "De dag ervoor" })}>
          <Link to={to} params={params} search={on(dayFrom(day, -1))}>
            <Icon name="chevronLeft" />
          </Link>
        </Button>
        <Button asChild iconOnly aria-label={say(lang, { en: "The day after", nl: "De dag erna" })}>
          <Link to={to} params={params} search={on(dayFrom(day, 1))}>
            <Icon name="chevronRight" />
          </Link>
        </Button>
        <h2 className="m-0 ml-2 text-title">{dayWords(day, lang)}</h2>
        {near !== null && <Badge>{near}</Badge>}
      </div>
      {day !== today && (
        <Button asChild>
          <Link to={to} params={params} search={{}}>
            {say(lang, { en: "Today", nl: "Vandaag" })}
          </Link>
        </Button>
      )}
    </div>
  );
}
