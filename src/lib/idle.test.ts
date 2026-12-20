import { describe, expect, it } from "vitest";
import { IDLE_TIMEOUT_MS, flushRegisteredTabSync, hasOpenDialog, registerTabFlush, shouldLock } from "./idle";

describe("idle lock", () => {
  it("locks only after the full timeout with staff present and no dialog", () => {
    expect(shouldLock({ now: 1000, lastActivityAt: 0, hasOpenDialog: false, hasStaff: true })).toBe(false);
    expect(
      shouldLock({ now: IDLE_TIMEOUT_MS, lastActivityAt: 0, hasOpenDialog: false, hasStaff: true }),
    ).toBe(true);
  });

  it("never locks without staff or while a dialog is open", () => {
    const base = { now: IDLE_TIMEOUT_MS + 5000, lastActivityAt: 0 };
    expect(shouldLock({ ...base, hasOpenDialog: false, hasStaff: false })).toBe(false);
    expect(shouldLock({ ...base, hasOpenDialog: true, hasStaff: true })).toBe(false);
  });

  it("detects open dialogs, selects, and idle-block overlays in the DOM", () => {
    const fakeDoc = (found: boolean) =>
      ({ querySelector: () => (found ? {} : null) }) as unknown as Document;
    expect(hasOpenDialog(fakeDoc(true))).toBe(true);
    expect(hasOpenDialog(fakeDoc(false))).toBe(false);
  });

  it("flushes the registered tab handler and tolerates absence/failure", async () => {
    registerTabFlush(null);
    await expect(flushRegisteredTabSync(10)).resolves.toBeUndefined();
    let flushed = false;
    registerTabFlush(() => {
      flushed = true;
    });
    await flushRegisteredTabSync(10);
    expect(flushed).toBe(true);
    registerTabFlush(() => {
      throw new Error("boom");
    });
    await expect(flushRegisteredTabSync(10)).resolves.toBeUndefined();
    registerTabFlush(null);
  });
});
