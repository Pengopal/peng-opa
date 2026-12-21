import { focusManager } from "@tanstack/react-query";

const IDLE_MS = 5 * 60_000;
const ACTIVITY = ["pointermove", "pointerdown", "keydown", "scroll", "visibilitychange"];

/**
 * Pages refresh their numbers on a timer. In a tab left open with nobody there, that would keep the server and
 * the database awake for nothing, so timed refreshes stop after five idle minutes and resume on the next activity.
 */
export function pauseRefreshWhenIdle() {
  let timer: ReturnType<typeof setTimeout>;
  const active = () => {
    clearTimeout(timer);
    timer = setTimeout(() => focusManager.setFocused(false), IDLE_MS);
    focusManager.setFocused(undefined); // back to TanStack Query's own check: is the tab visible?
  };
  for (const type of ACTIVITY) window.addEventListener(type, active, { passive: true, capture: true });
  active();
}
