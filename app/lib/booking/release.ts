import { stayDay } from "./escrow";

/**
 * What the admin page sends to PATCH /api/bookings once the owner's payout
 * of an escrow went through, so the booking is recorded as released. The
 * server checks the payout transaction on chain before it records anything.
 */
export interface ReleaseReport {
  status: "released";
  txSignature: string;
  guestWallet: string;
  apartmentId: number;
  /** The booked check-in day, "yyyy-mm-dd". */
  checkInDate: string;
}

export const releaseReport = (
  escrow: {
    guestAddress: { toBase58(): string };
    apartmentId: number;
    /** The escrow's `rent_time`: midnight UTC of the check-in day. */
    checkInDate: Date;
  },
  txSignature: string,
): ReleaseReport => ({
  status: "released",
  txSignature,
  guestWallet: escrow.guestAddress.toBase58(),
  apartmentId: escrow.apartmentId,
  // The UTC day, not the admin's local one: west of UTC the escrow's
  // check-in instant falls on the evening before.
  checkInDate: stayDay(escrow.checkInDate),
});
