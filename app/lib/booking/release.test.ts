import { describe, expect, it } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { bookingCounts, updateBooking } from "@/lib/server/booking-service";
import { setup, STAY } from "@/lib/server/test-fixtures";
import { ApiError } from "./errors";
import { stayInstant } from "./escrow";
import {
  fetchBookingCounts,
  recordPayouts,
  recordRelease,
  releaseAndRecord,
  releaseReport,
  stillUnrecorded,
} from "./release";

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

/**
 * The admin page against the real booking service: each request the browser
 * sends is answered the way the route files answer it.
 */
const adminPage = () => {
  const env = setup();
  const requests: {
    url: string;
    method: string;
    body?: Record<string, unknown>;
  }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    requests.push({ url, method, body });
    const result =
      url === "/api/bookings" && method === "PATCH"
        ? await updateBooking(body, env.deps)
        : url === "/api/bookings/counts" && method === "GET"
          ? await bookingCounts(env.deps)
          : { status: 404, body: { error: "Not found" } };
    return Response.json(result.body, { status: result.status });
  };
  const record = (report: Parameters<typeof recordRelease>[0]) =>
    recordRelease(report, fetchFn);

  /** A guest's confirmed stay in `apartmentId`, as the admin list shows it. */
  const stay = (apartmentId: number) => {
    const guest = Keypair.generate();
    const row = env.repo.seed({
      apartment_id: apartmentId,
      check_in_date: STAY.checkInDate,
      check_out_date: STAY.checkOutDate,
      guest_wallet: guest.publicKey.toBase58(),
      status: "confirmed",
    });
    const escrow = {
      guestAddress: guest.publicKey,
      apartmentId,
      checkInDate: stayInstant(STAY.checkInDate),
    };
    const pay = async () =>
      env.rpc.release(guest.publicKey, apartmentId, {
        blockTime: Date.parse(`${STAY.checkInDate}T10:00:00Z`) / 1000,
      });
    return {
      row,
      escrow,
      pay,
      status: () => env.repo.rows.get(row.id)!.status,
    };
  };

  return { env, requests, fetchFn, record, stay };
};

describe("releasing a payment on the admin page", () => {
  it("reports the payout to PATCH /api/bookings, which marks the stay released", async () => {
    const page = adminPage();
    const { escrow, pay, status } = page.stay(1);
    const unrecorded = await releaseAndRecord(escrow, pay, page.record);

    expect(unrecorded).toEqual([]);
    expect(page.requests).toEqual([
      {
        url: "/api/bookings",
        method: "PATCH",
        body: expect.objectContaining({
          status: "released",
          txSignature: expect.any(String),
          apartmentId: 1,
          checkInDate: STAY.checkInDate,
        }),
      },
    ]);
    const payout = page.requests[0].body!.txSignature as string;
    expect(page.env.rpc.transactions.has(payout)).toBe(true);
    expect(status()).toBe("released");
  });

  it("sends no report when the payout itself fails", async () => {
    const page = adminPage();
    const { escrow, status } = page.stay(1);
    const pay = async (): Promise<string> => {
      throw new Error("User rejected the request");
    };
    await expect(releaseAndRecord(escrow, pay, page.record)).rejects.toThrow(
      "User rejected the request",
    );
    expect(page.requests).toEqual([]);
    expect(status()).toBe("confirmed");
  });

  it("keeps a payout the server could not record, with the server's reason", async () => {
    const page = adminPage();
    const { escrow, pay, status } = page.stay(1);
    page.env.rpc.failing = true;
    const unrecorded = await releaseAndRecord(escrow, pay, page.record);

    expect(unrecorded).toHaveLength(1);
    expect(unrecorded[0].report.apartmentId).toBe(1);
    expect(unrecorded[0].error).toBeInstanceOf(ApiError);
    expect((unrecorded[0].error as ApiError).status).toBe(503);
    expect(status()).toBe("confirmed");

    page.env.rpc.failing = false;
    const sent = unrecorded.map((payout) => payout.report);
    const failed = await recordPayouts(sent, page.record);
    expect(stillUnrecorded(unrecorded, sent, failed)).toEqual([]);
    expect(status()).toBe("released");
  });

  it("recording a later payout never drops an earlier unrecorded one", async () => {
    const page = adminPage();
    const first = page.stay(1);
    const second = page.stay(2);

    page.env.rpc.failing = true;
    let unrecorded = await releaseAndRecord(
      first.escrow,
      first.pay,
      page.record,
    );
    page.env.rpc.failing = false;
    const secondFailed = await releaseAndRecord(
      second.escrow,
      second.pay,
      page.record,
    );
    unrecorded = stillUnrecorded(unrecorded, [], secondFailed);

    expect(second.status()).toBe("released");
    expect(first.status()).toBe("confirmed");
    expect(unrecorded.map((payout) => payout.report.apartmentId)).toEqual([1]);

    // "Try again" resends every unrecorded payout.
    const sent = unrecorded.map((payout) => payout.report);
    unrecorded = stillUnrecorded(
      unrecorded,
      sent,
      await recordPayouts(sent, page.record),
    );
    expect(unrecorded).toEqual([]);
    expect(first.status()).toBe("released");
  });

  it("a retry that fails again keeps the payout with the new reason", () => {
    const report = releaseReport(
      {
        guestAddress: Keypair.generate().publicKey,
        apartmentId: 1,
        checkInDate: stayInstant(STAY.checkInDate),
      },
      "payout",
    );
    const other = { ...report, txSignature: "other-payout" };
    const before = [
      { report, error: new Error("first") },
      { report: other, error: new Error("other") },
    ];
    const again = [{ report, error: new Error("second") }];
    expect(stillUnrecorded(before, [report], again)).toEqual([
      { report: other, error: new Error("other") },
      { report, error: new Error("second") },
    ]);
  });
});

describe("the admin page's counts", () => {
  it("Completed counts paid stays past check-out; paid-out stays are counted apart", async () => {
    const page = adminPage();
    const released = page.stay(1);
    page.stay(2);
    await releaseAndRecord(released.escrow, released.pay, page.record);

    // Both stays (Nov 30 - Dec 2) are paid; one has been paid out.
    page.env.clock.now = Date.parse("2026-12-01T12:00:00Z");
    expect(await fetchBookingCounts(page.fetchFn)).toEqual({
      completed: 0,
      released: 1,
    });
    page.env.clock.now = Date.parse("2026-12-02T00:00:00Z");
    expect(await fetchBookingCounts(page.fetchFn)).toEqual({
      completed: 2,
      released: 1,
    });
  });

  it("a failed count is an error, not zero", async () => {
    const failing = async () =>
      Response.json({ error: "Internal server error" }, { status: 500 });
    await expect(fetchBookingCounts(failing)).rejects.toThrow(
      "Internal server error",
    );
  });
});
