import { describe, expect, it } from "vitest";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  startOfDayInTimezone,
  zonedMidnightForKey,
} from "./locationTz";
import { dayBounds, todayBusinessDate } from "@/lib/closeout/preview";

describe("location timezone helpers", () => {
  it("keys dates by zone, not device zone", () => {
    // 2026-12-28T02:30Z is still Dec 27 in Puerto Rico (UTC-4).
    const instant = new Date("2026-12-28T02:30:00.000Z");
    expect(dateKeyInTimezone(instant, "America/Puerto_Rico")).toBe("2026-12-27");
    expect(dateKeyInTimezone(instant, "UTC")).toBe("2026-12-28");
  });

  it("computes zoned midnight instants", () => {
    const start = zonedMidnightForKey("2026-12-27", "America/Puerto_Rico");
    expect(start.toISOString()).toBe("2026-12-27T04:00:00.000Z");
    expect(startOfDayInTimezone(new Date("2026-12-28T02:30:00.000Z"), "America/Puerto_Rico").toISOString())
      .toBe("2026-12-27T04:00:00.000Z");
  });

  it("handles DST offsets (America/New_York winter vs summer)", () => {
    expect(zonedMidnightForKey("2026-01-15", "America/New_York").toISOString())
      .toBe("2026-01-15T05:00:00.000Z"); // EST UTC-5
    expect(zonedMidnightForKey("2026-07-15", "America/New_York").toISOString())
      .toBe("2026-07-15T04:00:00.000Z"); // EDT UTC-4
  });

  it("shifts date keys across month/year bounds", () => {
    expect(addDaysToDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDateKey("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("falls back to local behavior without a zone", () => {
    const instant = new Date(2026, 11, 27, 15, 30);
    expect(dateKeyInTimezone(instant)).toBe("2026-12-27");
    expect(zonedMidnightForKey("2026-12-27").getTime()).toBe(new Date(2026, 11, 27).getTime());
  });

  it("drives closeout business dates and bounds in the location zone", () => {
    const instant = new Date("2026-12-28T02:30:00.000Z");
    expect(todayBusinessDate(instant, "America/Puerto_Rico")).toBe("2026-12-27");
    const bounds = dayBounds("2026-12-27", "America/Puerto_Rico");
    expect(bounds.start.toISOString()).toBe("2026-12-27T04:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2026-12-28T04:00:00.000Z");
    expect(bounds.start.getTime()).toBeLessThan(instant.getTime());
  });
});
