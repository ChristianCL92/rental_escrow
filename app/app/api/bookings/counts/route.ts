import { bookingCounts } from "@/lib/server/booking-service";
import { respond } from "@/lib/server/route";

// Read the table on every request, never at build time.
export const dynamic = "force-dynamic";

/** Public: how many stays have finished, and how many were paid out, for the admin page. */
export const GET = async () =>
  respond("Booking counts", (deps) => bookingCounts(deps));
