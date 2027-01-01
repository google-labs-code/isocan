import { DatabaseSync } from "node:sqlite";

/** How long a second build waits for the first. A build takes under a minute. */
export const WAIT_MS = 10 * 60_000;

/**
 * **One builder at a time, with a lock the operating system lets go of.**
 *
 * Holds an exclusive SQLite transaction on `file` until the returned function
 * is called or the process ends, however it ends. That last part is why this
 * is not a pid file: a build killed halfway leaves nothing to find, judge
 * stale and delete, and deleting a stale lock is itself a race.
 *
 * Waits up to `waitMs` for another holder, calling `onWait` once if it has to,
 * and throws when the wait runs out. The wait blocks the process on purpose:
 * there is nothing else for it to do.
 */
export function acquireBuildLock(file, { waitMs = WAIT_MS, onWait = () => {} } = {}) {
  const db = new DatabaseSync(file);
  const take = (ms) => {
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(ms))}`);
    try {
      db.exec("BEGIN EXCLUSIVE");
      return true;
    } catch (err) {
      if (err.errcode === 5) return false; // SQLITE_BUSY: somebody else has it
      db.close();
      throw err;
    }
  };
  if (!take(0)) {
    onWait();
    if (!take(waitMs)) {
      db.close();
      throw new Error(`another build still holds ${file} after ${Math.round(waitMs / 1000)}s`);
    }
  }
  return () => {
    if (db.isOpen) db.close();
  };
}
