const state = globalThis as typeof globalThis & { ledgerUploadsLock?: Promise<unknown> };

// A backup archives the database snapshot and uploads as two steps. Removing a file
// in between would leave the archive incomplete or make tar fail, so they take turns.
export function withUploadsLock<T>(work: () => Promise<T>): Promise<T> {
  const run = (state.ledgerUploadsLock ?? Promise.resolve()).then(work);
  state.ledgerUploadsLock = run.catch(() => undefined);
  return run;
}
