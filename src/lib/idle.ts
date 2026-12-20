export const IDLE_TIMEOUT_MS = 60_000;

export interface IdleLockState {
  now: number;
  lastActivityAt: number;
  hasOpenDialog: boolean;
  hasStaff: boolean;
}

/** Pure lock decision: idle ≥60s, staff logged in, nothing modal open. */
export function shouldLock({ now, lastActivityAt, hasOpenDialog, hasStaff }: IdleLockState): boolean {
  if (!hasStaff || hasOpenDialog) return false;
  return now - lastActivityAt >= IDLE_TIMEOUT_MS;
}

/** Radix dialogs carry data-slot="dialog-content" (select dropdowns use
 * select-content); the print drawer (custom overlay) marks itself with
 * data-idle-block="true". Any of these defers the lock. */
export function hasOpenDialog(doc: Document = document): boolean {
  return (
    doc.querySelector(
      '[data-slot="dialog-content"], [data-slot="select-content"], [data-idle-block="true"]',
    ) !== null
  );
}

type TabFlushHandler = () => Promise<void> | void;

let tabFlushHandler: TabFlushHandler | null = null;

export function registerTabFlush(fn: TabFlushHandler | null): void {
  tabFlushHandler = fn;
}

export async function flushRegisteredTabSync(timeoutMs = 2000): Promise<void> {
  const fn = tabFlushHandler;
  if (!fn) return;
  await Promise.race([
    Promise.resolve().then(() => fn()),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]).catch(() => undefined);
}
