import { getPriceByApartmentId } from "@/lib/properties";
import { stayDay, stayInstant, USDC_DECIMALS } from "./escrow";

/**
 * What My Bookings shows: the guest's open escrows, read from the chain, and
 * their paid-out stays, read from the database. A payout closes the escrow,
 * so a paid-out stay is only in the database, marked "released".
 */

/** A booking as GET /api/bookings/guest returns it. */
export interface GuestBookingRecord {
  id: string;
  apartment_id: number;
  check_in_date: string;
  check_out_date: string;
  status: string;
  tx_signature: string | null;
  /** USDC base units; null for bookings confirmed before it was stored. */
  amount: number | null;
}

/** One of the guest's escrows that is still open on chain. */
export interface OpenEscrow {
  /** The escrow account's address. */
  address: string;
  apartmentId: number;
  /** USDC held. */
  amount: number;
  /** The escrow's `rent_time`: midnight UTC of the check-in day. */
  checkInDate: Date;
}

export interface GuestBooking {
  /** Unique among the guest's bookings. */
  key: string;
  apartmentId: number;
  /** Midnight UTC of the check-in day. */
  checkInDate: Date;
  /** Midnight UTC of the check-out day. */
  checkOutDate: Date;
  nights: number;
  /** USDC paid, or null when it is not known. */
  amount: number | null;
  /** The payment into escrow. */
  txSignature: string | null;
  /** The owner was paid out, so the escrow is closed. */
  released: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const nightsBetween = (checkIn: Date, checkOut: Date): number =>
  Math.round((checkOut.getTime() - checkIn.getTime()) / DAY_MS);

const usdc = (baseUnits: number): number => baseUnits / 10 ** USDC_DECIMALS;

const fromRecord = (record: GuestBookingRecord): GuestBooking => {
  const checkInDate = stayInstant(record.check_in_date);
  const checkOutDate = stayInstant(record.check_out_date);
  return {
    key: `booking:${record.id}`,
    apartmentId: record.apartment_id,
    checkInDate,
    checkOutDate,
    nights: nightsBetween(checkInDate, checkOutDate),
    amount: record.amount === null ? null : usdc(record.amount),
    txSignature: record.tx_signature,
    released: record.status === "released",
  };
};

const sameStay = (record: GuestBookingRecord, escrow: OpenEscrow) =>
  record.apartment_id === escrow.apartmentId &&
  record.check_in_date === stayDay(escrow.checkInDate);

/**
 * The guest's bookings, latest check-in first. An open escrow takes its
 * check-out and payment link from its database row; one with no row (its
 * confirmation was never recorded) gets its check-out from what it holds
 * and the room's price. Released rows are added once each: if the chain
 * still shows their escrow open, it was read just before the payout.
 */
export const mergeGuestBookings = (
  open: OpenEscrow[],
  records: GuestBookingRecord[],
): GuestBooking[] => {
  const released = records.filter((record) => record.status === "released");
  const onChain = open
    .filter((escrow) => !released.some((record) => sameStay(record, escrow)))
    .map((escrow): GuestBooking => {
      const record = records.find(
        (r) => r.status !== "cancelled" && sameStay(r, escrow),
      );
      const checkOutDate = record
        ? stayInstant(record.check_out_date)
        : new Date(
            escrow.checkInDate.getTime() +
              Math.round(
                escrow.amount / getPriceByApartmentId(escrow.apartmentId),
              ) *
                DAY_MS,
          );
      return {
        key: `escrow:${escrow.address}`,
        apartmentId: escrow.apartmentId,
        checkInDate: escrow.checkInDate,
        checkOutDate,
        nights: nightsBetween(escrow.checkInDate, checkOutDate),
        amount: escrow.amount,
        txSignature: record?.tx_signature ?? null,
        released: false,
      };
    });
  return [...onChain, ...released.map(fromRecord)].sort(
    (a, b) => b.checkInDate.getTime() - a.checkInDate.getTime(),
  );
};
