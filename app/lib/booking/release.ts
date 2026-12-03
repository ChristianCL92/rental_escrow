import { apiError } from "./errors";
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

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Sends a payout report to PATCH /api/bookings. The server checks the payout
 * transaction on chain; sending the same report again changes nothing.
 */
export const recordRelease = async (
  report: ReleaseReport,
  fetchFn: Fetch = fetch,
): Promise<void> => {
  const response = await fetchFn("/api/bookings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!response.ok) {
    throw await apiError(response, "Could not record the payout");
  }
};

/** A payout that went through on chain but is not recorded yet. */
export interface UnrecordedPayout {
  report: ReleaseReport;
  error: Error;
}

/** The reports sent in one go, and the ones among them that failed. */
export interface Settlement {
  sent: ReleaseReport[];
  failed: UnrecordedPayout[];
}

/** Records each report; returns which were sent and which failed. */
export const recordPayouts = async (
  reports: ReleaseReport[],
  record: (report: ReleaseReport) => Promise<void>,
): Promise<Settlement> => {
  const results = await Promise.allSettled(
    reports.map((report) => record(report)),
  );
  const failed = results.flatMap((result, i) =>
    result.status === "rejected"
      ? [
          {
            report: reports[i],
            error:
              result.reason instanceof Error
                ? result.reason
                : new Error(String(result.reason)),
          },
        ]
      : [],
  );
  return { sent: reports, failed };
};

/**
 * Pays the owner out of the escrow, then records the payout. Throws only when
 * the payout itself fails; a payout that could not be recorded is returned
 * among the failed ones so it can be retried.
 */
export const releaseAndRecord = async (
  escrow: Parameters<typeof releaseReport>[0],
  pay: () => Promise<string>,
  record: (report: ReleaseReport) => Promise<void>,
): Promise<Settlement> =>
  recordPayouts([releaseReport(escrow, await pay())], record);

/** "Try again": sends every unrecorded payout's report again. */
export const retryPayouts = (
  unrecorded: UnrecordedPayout[],
  record: (report: ReleaseReport) => Promise<void>,
): Promise<Settlement> =>
  recordPayouts(
    unrecorded.map((payout) => payout.report),
    record,
  );

/**
 * The payouts still to record after a settlement: those it sent are dropped
 * unless they failed again, and every other unrecorded payout is kept, so
 * one report never hides another.
 */
export const stillUnrecorded = (
  unrecorded: UnrecordedPayout[],
  { sent, failed }: Settlement,
): UnrecordedPayout[] => {
  const done = new Set(sent.map((report) => report.txSignature));
  return [
    ...unrecorded.filter((payout) => !done.has(payout.report.txSignature)),
    ...failed,
  ];
};

/** The admin page's counts of stays the database knows past their escrow. */
export interface BookingCounts {
  /** Stays past check-out, paid out or not. */
  completed: number;
  /** Stays paid out, whose escrow is closed. */
  released: number;
}

/** Reads GET /api/bookings/counts. */
export const fetchBookingCounts = async (
  fetchFn: Fetch = fetch,
): Promise<BookingCounts> => {
  const response = await fetchFn("/api/bookings/counts");
  if (!response.ok) {
    throw await apiError(response, "Could not count completed stays");
  }
  const { completed, released } = await response.json();
  return { completed, released };
};

/** The admin page's tiles. */
export interface AdminTiles {
  /** Open escrows plus the stays already paid out. */
  total: number;
  /** Open escrows the owner can be paid out of now. */
  pendingRelease: number;
  /** Stays past check-out, from the database; undefined while unknown. */
  completed: number | undefined;
}

export const adminTiles = (
  escrows: { canRelease: boolean }[],
  counts: BookingCounts | undefined,
): AdminTiles => ({
  total: escrows.length + (counts?.released ?? 0),
  pendingRelease: escrows.filter((escrow) => escrow.canRelease).length,
  completed: counts?.completed,
});
