import { pos } from "@/lib/tauri";

const POLL_INTERVAL_MS = 4_000;

let timer: ReturnType<typeof setInterval> | null = null;
let draining = false;

/**
 * Claim-and-send loop. Returns false when no printer is configured (the
 * worker should stay stopped until config is saved), true otherwise.
 * Delivery errors are handled in Rust with backoff; we just stop the pass.
 */
async function runPass(): Promise<boolean> {
  if (draining) return true;
  draining = true;
  try {
    for (;;) {
      const job = await pos.printClaimNext();
      if (!job) return true;
    }
  } catch (err) {
    return !String(err).includes("No printer configured");
  } finally {
    draining = false;
  }
}

async function tick(): Promise<void> {
  const keepGoing = await runPass();
  if (!keepGoing) stopPrintWorker();
}

/** Start polling only when a printer config exists; otherwise no-op. */
export async function startPrintWorker(): Promise<void> {
  if (timer !== null) return;
  const configured = await pos.getPrinterConfig().catch(() => null);
  if (!configured) return;
  void tick();
  if (timer === null) timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
}

export function stopPrintWorker(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

/** Kick the worker after a job is enqueued or config is saved. */
export function nudgePrintWorker(): void {
  if (timer !== null) {
    void tick();
    return;
  }
  void startPrintWorker();
}

export function isPrintWorkerRunning(): boolean {
  return timer !== null;
}
