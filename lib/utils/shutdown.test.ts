import { afterEach, expect, it, vi } from "vitest";
import { exitSoonAfterSignals, SHUTDOWN_GRACE_MS } from "./shutdown";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)("ends the process a moment after %s", (signal, code) => {
  vi.useFakeTimers();
  const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
  const handlers = new Map<string | symbol, () => void>();
  vi.spyOn(process, "once").mockImplementation((name, handler) => {
    handlers.set(name, handler as () => void);
    return process;
  });

  exitSoonAfterSignals();
  handlers.get(signal)?.();
  expect(exit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(SHUTDOWN_GRACE_MS);
  expect(exit).toHaveBeenCalledWith(code);
});
