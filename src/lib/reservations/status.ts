import type { ReservationRecord } from "@/lib/types";

/** Overdue reservations stay `booked` until manually changed (plan §3.8);
 * this helper only drives the badge, never a status transition. */
export function isReservationOverdue(
  reservation: ReservationRecord,
  now: Date = new Date(),
): boolean {
  if (reservation.status !== "booked") return false;
  const time = new Date(reservation.reservedAt).getTime();
  return Number.isFinite(time) && time < now.getTime();
}
