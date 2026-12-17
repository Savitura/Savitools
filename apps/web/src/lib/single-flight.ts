export interface InFlightGuard {
  current: boolean;
}

/**
 * Runs `task` unless one is already in flight for this guard. Concurrent
 * callers get `undefined` and the task is not invoked again.
 */
export async function runSingleFlight<T>(
  guard: InFlightGuard,
  task: () => Promise<T>,
): Promise<T | undefined> {
  if (guard.current) return undefined;
  guard.current = true;
  try {
    return await task();
  } finally {
    guard.current = false;
  }
}
