import { describe, expect, it } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { releaseReport } from "./release";

describe("releaseReport", () => {
  it("names the payout, the guest, the room and the booked check-in day", () => {
    const guest = Keypair.generate().publicKey;
    expect(
      releaseReport(
        {
          guestAddress: guest,
          apartmentId: 3,
          checkInDate: new Date("2026-11-30T00:00:00Z"),
        },
        "payout-signature",
      ),
    ).toEqual({
      status: "released",
      txSignature: "payout-signature",
      guestWallet: guest.toBase58(),
      apartmentId: 3,
      checkInDate: "2026-11-30",
    });
  });
});
