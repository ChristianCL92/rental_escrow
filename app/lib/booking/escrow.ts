/**
 * Guest-facing escrow rules, mirroring programs/rental_escrow:
 * - initialize stores `rent_time` = 00:00 UTC on the check-in calendar date;
 * - cancel_booking refunds the full amount only while now < rent_time;
 * - release_payment lets the host collect only once now >= rent_time.
 * Keep the wording in the UI tied to these helpers so it cannot drift from
 * what the program enforces.
 */

/**
 * The on-chain check-in instant for a date picked in the calendar: midnight
 * UTC of the guest's chosen calendar day. This is both the refund deadline and
 * the earliest moment the host can collect the payment.
 */
export const escrowCheckInTime = (checkIn: Date): Date =>
  new Date(
    Date.UTC(checkIn.getFullYear(), checkIn.getMonth(), checkIn.getDate()),
  );

/**
 * The reverse of escrowCheckInTime: the guest's calendar day for an
 * on-chain `rent_time` (or any stay instant at midnight UTC, such as a
 * check-out from stayInstant), as a local date. Formatting the raw instant
 * instead would show the previous day to guests west of UTC (e.g. Colombia).
 */
export const stayCalendarDate = (stayInstant: Date): Date =>
  new Date(
    stayInstant.getUTCFullYear(),
    stayInstant.getUTCMonth(),
    stayInstant.getUTCDate(),
  );

/**
 * A stay day sent as "yyyy-mm-dd" (the database's check-in and check-out)
 * as an instant: midnight UTC of that day, like the escrow's `rent_time`.
 */
export const stayInstant = (day: string): Date =>
  new Date(rentTimeForDay(day) * 1000);

/** The reverse of stayInstant: the "yyyy-mm-dd" day of a stay instant. */
export const stayDay = (instant: Date): string =>
  instant.toISOString().slice(0, 10);

/** Unix seconds for the program's `rent_time` argument. */
export const escrowRentTime = (checkIn: Date): number =>
  Math.floor(escrowCheckInTime(checkIn).getTime() / 1000);

/**
 * Formats the refund deadline in the guest's own time zone, with the zone
 * named, e.g. "Nov 19, 7:00 PM GMT-5". The deadline is midnight UTC, which
 * for a guest in Colombia is the evening before check-in, so the time and
 * zone must both be shown.
 */
export const formatDeadline = (
  deadline: Date,
  locale?: string,
  timeZone?: string,
): string =>
  new Intl.DateTimeFormat(locale ?? "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(deadline);

export type BookingPhase = "upcoming" | "active" | "completed";

/**
 * Where a stay stands at time `now`: upcoming before check-in, active from
 * check-in (when the program lets the owner collect) until check-out, and
 * completed from check-out on. Whether the owner has been paid out yet does
 * not change it. Both dates are stay instants, midnight UTC of their day.
 */
export const bookingPhase = (
  booking: { checkInDate: Date; checkOutDate: Date },
  now: number,
): BookingPhase => {
  if (now < booking.checkInDate.getTime()) return "upcoming";
  return now < booking.checkOutDate.getTime() ? "active" : "completed";
};

/** USDC has 6 decimals: 1 USDC = 1_000_000 base units. */
export const USDC_DECIMALS = 6;

/**
 * The program's `rent_time` for a check-in day sent as "yyyy-mm-dd": midnight
 * UTC of that calendar day, in Unix seconds. The server-side twin of
 * escrowRentTime, which starts from a date picked in the guest's calendar.
 */
export const rentTimeForDay = (day: string): number =>
  Date.parse(`${day}T00:00:00Z`) / 1000;
