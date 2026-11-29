import { rmSync } from "node:fs";

/**
 * Removes a throwaway directory a test created.
 *
 * Windows keeps a directory busy for a moment after the last process that used it
 * exits, so a plain `rmSync` on a fixture that just ran Git fails with `EBUSY` even
 * though nothing is wrong with the test: measured under two suites running at once,
 * five to six tests per run failed in `afterEach` alone. `rmSync` retries `EBUSY`,
 * `EMFILE`, `ENFILE`, `ENOTEMPTY` and `EPERM` on a linear backoff, which outlasts the
 * handle release, and the directory is disposable either way, so a cleanup that still
 * cannot remove it never fails a green run.
 */
export function removeTempTree(directory: string): void {
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {
    // Best effort: the OS reclaims the system temp directory on its own.
  }
}
