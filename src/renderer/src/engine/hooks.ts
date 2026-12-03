import { useEffect, useState } from 'react';
import type { DocSession, SessionEvent } from './session';

/** Re-render when the session emits one of `events` (pixel events are throttled). */
export function useSessionTick(s: DocSession | null, events: SessionEvent[] = ['structure', 'meta', 'history', 'selection'], throttleMs = 0): number {
  const [tick, setTick] = useState(0);
  const key = events.join(',');
  useEffect(() => {
    if (!s) return;
    let last = 0;
    let timer: number | null = null;
    const evs = key.split(',');
    return s.subscribe((e) => {
      if (!evs.includes(e)) return;
      if (!throttleMs) return setTick((t) => t + 1);
      const now = performance.now();
      if (now - last >= throttleMs) {
        last = now;
        setTick((t) => t + 1);
      } else if (timer === null) {
        timer = window.setTimeout(() => {
          timer = null;
          last = performance.now();
          setTick((t) => t + 1);
        }, throttleMs);
      }
    });
  }, [s, key, throttleMs]);
  return tick;
}
