import { focusManager } from "@tanstack/react-query";
import { pauseRefreshWhenIdle } from "./idle";

test("timed refreshes pause after five idle minutes and resume on activity", () => {
  vi.useFakeTimers();
  try {
    pauseRefreshWhenIdle();
    vi.advanceTimersByTime(4 * 60_000);
    window.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(4 * 60_000);
    expect(focusManager.isFocused()).toBe(true);

    vi.advanceTimersByTime(60_000);
    expect(focusManager.isFocused()).toBe(false);
    window.dispatchEvent(new Event("pointermove"));
    expect(focusManager.isFocused()).toBe(true);
  } finally {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  }
});
