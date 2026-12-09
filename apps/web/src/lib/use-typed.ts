import { useEffect, useRef, useState } from "react";

/**
 * A text somebody types, asked for a moment after they stop typing. `asked` is what is asked
 * for now (the address says so) and `ask` asks for another text. When the address changes by
 * another way than typing (a link, the way back), the field follows it.
 *
 * The timer belongs to this hook: it is taken away with every keystroke and when the screen goes.
 */
export function useTyped(asked: string, ask: (text: string) => void, afterMs = 300): [string, (text: string) => void] {
  const [typed, setTyped] = useState(asked);
  /** What this hook asked for last, or was told is asked for. */
  const sent = useRef(asked);
  const asking = useRef(ask);
  useEffect(() => {
    asking.current = ask;
  }, [ask]);
  useEffect(() => {
    if (asked === sent.current) return;
    sent.current = asked;
    setTyped(asked);
  }, [asked]);
  useEffect(() => {
    const wanted = typed.trim();
    // What is typed is what is asked for already: nothing to wait for.
    const timer =
      wanted === sent.current
        ? null
        : setTimeout(() => {
            sent.current = wanted;
            asking.current(wanted);
          }, afterMs);
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [typed, afterMs]);
  return [typed, setTyped];
}
