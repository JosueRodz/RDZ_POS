import { describe, expect, it } from "vitest";
import type { ReservationRecord } from "@/lib/types";
import { isReservationOverdue } from "./status";

function reservation(
  status: ReservationRecord["status"],
  reservedAt: string,
): ReservationRecord {
  return {
    id: "res-1",
    tableNumber: 2,
    guestName: "Marta",
    partySize: 4,
    reservedAt,
    notes: null,
    status,
    createdBy: "s1",
    updatedBy: "s1",
    createdAt: reservedAt,
    updatedAt: reservedAt,
  };
}

const NOW = new Date("2026-11-05T18:00:00.000Z");

describe("isReservationOverdue", () => {
  it("flags booked reservations in the past", () => {
    expect(
      isReservationOverdue(reservation("booked", "2026-11-05T17:00:00.000Z"), NOW),
    ).toBe(true);
  });

  it("leaves future booked reservations alone", () => {
    expect(
      isReservationOverdue(reservation("booked", "2026-11-05T19:00:00.000Z"), NOW),
    ).toBe(false);
  });

  it("never flags seated, cancelled, or no-show reservations", () => {
    const past = "2026-11-05T12:00:00.000Z";
    expect(isReservationOverdue(reservation("seated", past), NOW)).toBe(false);
    expect(isReservationOverdue(reservation("cancelled", past), NOW)).toBe(false);
    expect(isReservationOverdue(reservation("no-show", past), NOW)).toBe(false);
  });

  it("handles malformed timestamps", () => {
    expect(isReservationOverdue(reservation("booked", "garbage"), NOW)).toBe(false);
  });
});
