import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Every read and write the booking routes make on `public.bookings`. The
 * routes reach Supabase only through this, so the authorization logic can be
 * tested against an in-memory table.
 */

/**
 * pending: an unpaid hold. confirmed: paid into escrow. released: the owner
 * was paid out of the escrow, from check-in on. cancelled: refunded, or a
 * hold given up; the only status whose nights are free again.
 */
export type BookingStatus = "pending" | "confirmed" | "released" | "cancelled";

export interface BookingRow {
  id: string;
  apartment_id: number;
  check_in_date: string;
  check_out_date: string;
  guest_wallet: string;
  status: BookingStatus;
  /** The payment that funded the escrow. */
  tx_signature: string | null;
  /**
   * What that payment put in escrow, in USDC base units (1 USDC =
   * 1,000,000), stored when the booking is confirmed. Null for a hold and
   * for bookings confirmed before the column existed.
   */
  amount: number | null;
  created_at: string;
  updated_at: string;
}

export interface NewBooking {
  apartment_id: number;
  check_in_date: string;
  check_out_date: string;
  guest_wallet: string;
  status: "pending" | "confirmed";
  tx_signature?: string;
  amount?: number;
}

/** The payment columns a status change may also set. */
export type PaymentFields = Partial<
  Pick<BookingRow, "tx_signature" | "amount">
>;

/** The overlap constraint refused an insert (Postgres 23P01). */
export class OverlapError extends Error {
  constructor() {
    super("Dates overlap an existing booking");
    this.name = "OverlapError";
  }
}

export interface BookingsRepo {
  /** Bookings of a room that hold nights overlapping the stay. */
  activeOverlapping(
    apartmentId: number,
    checkInDate: string,
    checkOutDate: string,
  ): Promise<BookingRow[]>;
  /** Bookings of a room that hold nights. */
  activeForApartment(apartmentId: number): Promise<BookingRow[]>;
  /** A guest's pending holds, in any room. */
  pendingForGuest(wallet: string): Promise<BookingRow[]>;
  /** A guest's pending or confirmed booking of a room by check-in day. */
  activeStay(
    wallet: string,
    apartmentId: number,
    checkInDate: string,
  ): Promise<BookingRow | null>;
  forGuest(wallet: string): Promise<BookingRow[]>;
  byId(id: string): Promise<BookingRow | null>;
  /**
   * How many bookings have one of `statuses` (and, when given, a check-out
   * day on or before `checkedOutBy`, "yyyy-mm-dd").
   */
  count(statuses: BookingStatus[], checkedOutBy?: string): Promise<number>;
  /** Throws OverlapError when the nights are taken. */
  insert(booking: NewBooking): Promise<BookingRow>;
  /** Updates a booking that is still in one of `from`; null if it is not. */
  setStatus(
    id: string,
    from: BookingStatus[],
    status: BookingStatus,
    payment?: PaymentFields,
  ): Promise<BookingRow | null>;
  /**
   * Deletes a booking only while it is pending (and, when given, created at
   * or before `createdBefore`). False when nothing matched.
   */
  deletePending(id: string, createdBefore?: string): Promise<boolean>;
}

/** A guest's own booking that is still theirs to confirm or cancel. */
const ACTIVE: BookingStatus[] = ["pending", "confirmed"];

/**
 * Every status but cancelled holds its nights, as the overlap constraint in
 * supabase/schema.sql does: a released stay keeps its nights until check-out.
 */
export const HOLDS_NIGHTS: BookingStatus[] = [
  "pending",
  "confirmed",
  "released",
];

export const createSupabaseBookingsRepo = (
  supabase: SupabaseClient,
): BookingsRepo => {
  const table = () => supabase.from("bookings");
  const rows = <T>(result: { data: T | null; error: unknown }): T => {
    if (result.error) throw result.error;
    return result.data as T;
  };

  return {
    activeOverlapping: async (apartmentId, checkInDate, checkOutDate) =>
      rows<BookingRow[]>(
        await table()
          .select("*")
          .eq("apartment_id", apartmentId)
          .in("status", HOLDS_NIGHTS)
          .lt("check_in_date", checkOutDate)
          .gt("check_out_date", checkInDate),
      ),
    activeForApartment: async (apartmentId) =>
      rows<BookingRow[]>(
        await table()
          .select("*")
          .eq("apartment_id", apartmentId)
          .in("status", HOLDS_NIGHTS),
      ),
    pendingForGuest: async (wallet) =>
      rows<BookingRow[]>(
        await table()
          .select("*")
          .eq("guest_wallet", wallet)
          .eq("status", "pending"),
      ),
    activeStay: async (wallet, apartmentId, checkInDate) =>
      rows<BookingRow | null>(
        await table()
          .select("*")
          .eq("guest_wallet", wallet)
          .eq("apartment_id", apartmentId)
          .eq("check_in_date", checkInDate)
          .in("status", ACTIVE)
          .maybeSingle(),
      ),
    forGuest: async (wallet) =>
      rows<BookingRow[]>(
        await table()
          .select("*")
          .eq("guest_wallet", wallet)
          .order("check_in_date", { ascending: false }),
      ),
    byId: async (id) =>
      rows<BookingRow | null>(
        await table().select("*").eq("id", id).maybeSingle(),
      ),
    count: async (statuses, checkedOutBy) => {
      let query = table()
        .select("id", { count: "exact", head: true })
        .in("status", statuses);
      if (checkedOutBy) query = query.lte("check_out_date", checkedOutBy);
      const result = await query;
      if (result.error) throw result.error;
      return result.count ?? 0;
    },
    insert: async (booking) => {
      const result = await table().insert(booking).select().single();
      if (result.error?.code === "23P01") throw new OverlapError();
      return rows<BookingRow>(result);
    },
    setStatus: async (id, from, status, payment = {}) =>
      rows<BookingRow | null>(
        await table()
          .update({
            status,
            updated_at: new Date().toISOString(),
            ...payment,
          })
          .eq("id", id)
          .in("status", from)
          .select()
          .maybeSingle(),
      ),
    deletePending: async (id, createdBefore) => {
      let query = table().delete().eq("id", id).eq("status", "pending");
      if (createdBefore) query = query.lte("created_at", createdBefore);
      return rows<BookingRow[]>(await query.select()).length > 0;
    },
  };
};
