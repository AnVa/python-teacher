// `next start` answers Ctrl+C by waiting until every connection is closed, and an open lesson page never closes its live log stream: the server
// would not stop while a browser tab is open. It gets a moment to finish what it is saving, then the process ends.
export const SHUTDOWN_GRACE_MS = 1000;
// What a shell reports for a program ended by the signal.
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const;

export function exitSoonAfterSignals(): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => setTimeout(() => process.exit(EXIT_CODES[signal]), SHUTDOWN_GRACE_MS));
  }
}
