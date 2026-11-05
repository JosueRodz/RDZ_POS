import { beforeEach, describe, expect, it, vi } from "vitest";

const { kv } = vi.hoisted(() => ({ kv: new Map<string, string>() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "kv_get") return kv.get(args.key as string) ?? null;
    if (command === "kv_set") {
      kv.set(args.key as string, args.value as string);
      return null;
    }
    throw new Error(`unexpected command ${command}`);
  }),
}));

import {
  DEFAULT_FLOAT_CENTS,
  DEFAULT_VARIANCE_THRESHOLD_CENTS,
  FLOAT_KEY,
  VARIANCE_THRESHOLD_KEY,
  getFloatCents,
  getVarianceThresholdCents,
  setFloatCents,
  setVarianceThresholdCents,
} from "./terminal";

beforeEach(() => {
  kv.clear();
});

describe("terminal float", () => {
  it("defaults when unset", async () => {
    expect(await getFloatCents()).toBe(DEFAULT_FLOAT_CENTS);
    expect(await getVarianceThresholdCents()).toBe(DEFAULT_VARIANCE_THRESHOLD_CENTS);
  });

  it("round-trips stored values", async () => {
    expect(await setFloatCents(20000)).toBe(20000);
    expect(kv.get(FLOAT_KEY)).toBe("20000");
    expect(await getFloatCents()).toBe(20000);
  });

  it("clamps negatives and rejects garbage", async () => {
    expect(await setFloatCents(-500)).toBe(0);
    kv.set(VARIANCE_THRESHOLD_KEY, "abc");
    expect(await getVarianceThresholdCents()).toBe(DEFAULT_VARIANCE_THRESHOLD_CENTS);
  });

  it("caps absurd values back to default", async () => {
    expect(await setVarianceThresholdCents(10 ** 9)).toBe(
      DEFAULT_VARIANCE_THRESHOLD_CENTS,
    );
  });
});
