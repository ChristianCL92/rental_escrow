import { describe, expect, it } from "bun:test";
import {
  bookingPhase,
  stayCalendarDate,
  escrowCheckInTime,
  escrowRentTime,
  formatDeadline,
  rentTimeForDay,
  stayDay,
  stayInstant,
} from "./escrow";

describe("escrowCheckInTime", () => {
  it("is midnight UTC on the picked calendar day, whatever the local zone", () => {
    const picked = new Date(2026, 10, 20); // local Nov 20
    expect(escrowCheckInTime(picked).toISOString()).toBe(
      "2026-11-20T00:00:00.000Z",
    );
    expect(escrowRentTime(picked)).toBe(Date.UTC(2026, 10, 20) / 1000);
  });

  it("ignores the time of day of the picked date", () => {
    const picked = new Date(2026, 10, 20, 23, 59);
    expect(escrowCheckInTime(picked).toISOString()).toBe(
      "2026-11-20T00:00:00.000Z",
    );
  });
});

describe("stayCalendarDate", () => {
  it("round-trips the picked calendar day through the on-chain instant", () => {
    const picked = new Date(2026, 10, 20);
    const day = stayCalendarDate(escrowCheckInTime(picked));
    expect([day.getFullYear(), day.getMonth(), day.getDate()]).toEqual([
      2026, 10, 20,
    ]);
  });
});

describe("formatDeadline", () => {
  const deadline = new Date(Date.UTC(2026, 10, 20));

  it("shows a Colombian guest the evening before, with the zone named", () => {
    expect(formatDeadline(deadline, "en-US", "America/Bogota")).toMatch(
      /^Nov 19, 7:00\sPM GMT-5$/,
    );
  });

  it("shows a UTC guest midnight on the check-in day", () => {
    expect(formatDeadline(deadline, "en-US", "UTC")).toMatch(
      /^Nov 20, 12:00\sAM UTC$/,
    );
  });
});

describe("bookingPhase", () => {
  const checkInDate = new Date(Date.UTC(2026, 10, 20));
  const checkOutDate = new Date(Date.UTC(2026, 10, 23));
  const stay = { checkInDate, checkOutDate };

  it("is upcoming before check-in", () => {
    expect(bookingPhase(stay, Date.UTC(2026, 10, 19, 23, 59))).toBe("upcoming");
  });

  it("is active from the check-in instant, as the program allows release", () => {
    expect(bookingPhase(stay, checkInDate.getTime())).toBe("active");
    expect(bookingPhase(stay, Date.UTC(2026, 10, 22, 23, 59))).toBe("active");
  });

  it("is completed from check-out on, whether or not it was paid out", () => {
    expect(bookingPhase(stay, checkOutDate.getTime())).toBe("completed");
    expect(bookingPhase(stay, Date.UTC(2027, 0, 1))).toBe("completed");
  });
});

describe("stayInstant and stayDay", () => {
  it("place a stay day at midnight UTC and back", () => {
    const instant = stayInstant("2026-11-20");
    expect(instant.toISOString()).toBe("2026-11-20T00:00:00.000Z");
    expect(instant.getTime() / 1000).toBe(rentTimeForDay("2026-11-20"));
    expect(stayDay(instant)).toBe("2026-11-20");
  });

  it("give an on-chain check-in its booked day, not the guest's local day", () => {
    // 7 PM on Nov 19 in Colombia is check-in on Nov 20.
    const escrowCheckIn = new Date(Date.UTC(2026, 10, 20));
    expect(stayDay(escrowCheckIn)).toBe("2026-11-20");
  });
});
