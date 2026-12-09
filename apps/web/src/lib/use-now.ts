import { useEffect, useState } from "react";

/**
 * The time, again every `everyMs`. The timer belongs to the component that asks: it is made when
 * the component appears and taken away when it goes.
 */
export function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
