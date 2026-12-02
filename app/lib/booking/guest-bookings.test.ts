import { describe, expect, it } from "bun:test";
import { bookingPhase } from "./escrow";
import {
  GuestBookingRecord,
  mergeGuestBookings,
  OpenEscrow,
} from "./guest-bookings";

const record = (
  overrides: Partial<GuestBookingRecord> = {},
): GuestBookingRecord => ({
  id: "00000000-0000-4000-8000-000000000001",
  apartment_id: 1,
  check_in_date: "2026-11-30",
  check_out_date: "2026-12-02",
  status: "confirmed",
  tx_signature: "payment-1",
  amount: 60_000_000,
  ...overrides,
});

const escrow = (overrides: Partial<OpenEscrow> = {}): OpenEscrow => ({
  address: "Escrow1",
  apartmentId: 1,
  amount: 60,
  checkInDate: new Date("2026-11-30T00:00:00Z"),
  ...overrides,
});

describe("mergeGuestBookings", () => {
  it("shows an open escrow with its row's check-out and payment link", () => {
    const [booking] = mergeGuestBookings(
      [escrow()],
      [record({ check_out_date: "2026-12-03" })],
    );
    expect(booking).toEqual({
      key: "escrow:Escrow1",
      apartmentId: 1,
      checkInDate: new Date("2026-11-30T00:00:00Z"),
      checkOutDate: new Date("2026-12-03T00:00:00Z"),
      nights: 3,
      amount: 60,
      txSignature: "payment-1",
      released: false,
    });
  });

  it("estimates the check-out of an escrow with no row from its amount", () => {
    const [booking] = mergeGuestBookings([escrow({ amount: 90 })], []);
    expect(booking.checkOutDate).toEqual(new Date("2026-12-03T00:00:00Z"));
    expect(booking.nights).toBe(3);
    expect(booking.txSignature).toBeNull();
  });

  it("adds a released stay from the database, keeping its payment link", () => {
    const [booking] = mergeGuestBookings([], [record({ status: "released" })]);
    expect(booking).toEqual({
      key: "booking:00000000-0000-4000-8000-000000000001",
      apartmentId: 1,
      checkInDate: new Date("2026-11-30T00:00:00Z"),
      checkOutDate: new Date("2026-12-02T00:00:00Z"),
      nights: 2,
      amount: 60,
      txSignature: "payment-1",
      released: true,
    });
  });

  it("counts nights from the dates and leaves out an unknown price", () => {
    const [booking] = mergeGuestBookings(
      [],
      [record({ status: "released", amount: null })],
    );
    expect(booking.nights).toBe(2);
    expect(booking.amount).toBeNull();
  });

  it("shows a stay once when the chain still shows its escrow after the payout", () => {
    const bookings = mergeGuestBookings(
      [escrow()],
      [record({ status: "released" })],
    );
    expect(bookings).toHaveLength(1);
    expect(bookings[0].released).toBe(true);
  });

  it("leaves out confirmed rows without an escrow and cancelled rows", () => {
    expect(
      mergeGuestBookings(
        [],
        [record(), record({ id: "2", status: "cancelled" })],
      ),
    ).toEqual([]);
  });

  it("keeps a released stay and a later open booking of the same room apart", () => {
    const bookings = mergeGuestBookings(
      [escrow({ checkInDate: new Date("2027-01-10T00:00:00Z") })],
      [
        record({ status: "released" }),
        record({
          id: "2",
          check_in_date: "2027-01-10",
          check_out_date: "2027-01-12",
          tx_signature: "payment-2",
        }),
      ],
    );
    expect(bookings.map((b) => [b.key, b.txSignature])).toEqual([
      ["escrow:Escrow1", "payment-2"],
      ["booking:00000000-0000-4000-8000-000000000001", "payment-1"],
    ]);
  });

  it("sorts by check-in, latest first, across both sources", () => {
    const bookings = mergeGuestBookings(
      [
        escrow({
          address: "A",
          apartmentId: 2,
          checkInDate: new Date("2026-12-20T00:00:00Z"),
        }),
        escrow({
          address: "B",
          apartmentId: 3,
          checkInDate: new Date("2026-11-01T00:00:00Z"),
        }),
      ],
      [
        record({
          status: "released",
          check_in_date: "2026-11-10",
          check_out_date: "2026-11-12",
        }),
      ],
    );
    expect(bookings.map((b) => b.checkInDate.toISOString())).toEqual([
      "2026-12-20T00:00:00.000Z",
      "2026-11-10T00:00:00.000Z",
      "2026-11-01T00:00:00.000Z",
    ]);
  });

  it("gives a released stay the phase of its dates", () => {
    const [booking] = mergeGuestBookings([], [record({ status: "released" })]);
    // Paid out on the first day of the stay: still active until check-out.
    expect(bookingPhase(booking, Date.parse("2026-11-30T10:00:00Z"))).toBe(
      "active",
    );
    expect(bookingPhase(booking, Date.parse("2026-12-02T00:00:00Z"))).toBe(
      "completed",
    );
  });
});
