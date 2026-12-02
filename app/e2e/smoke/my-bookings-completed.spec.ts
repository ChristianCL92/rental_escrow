import { test, expect, type Locator, type Page } from "@playwright/test";
import { installFakeWallet } from "../fixtures/fake-wallet";
import {
  ESCROW_CHECK_IN,
  createMockState,
  mockBookingApi,
  mockSolanaRpc,
  type GuestBookingRow,
  type MockState,
} from "../fixtures/mocks";

const day = (offsetDays: number) => {
  const today = new Date();
  return new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + offsetDays,
    ),
  )
    .toISOString()
    .slice(0, 10);
};

const PAYMENT =
  "5Released1Payment1111111111111111111111111111111111111111111111";

/** A stay that ended last week; its payout closed the escrow. */
const releasedStay: GuestBookingRow = {
  id: "00000000-0000-4000-8000-000000000010",
  apartment_id: 2,
  check_in_date: day(-10),
  check_out_date: day(-7),
  status: "released",
  tx_signature: PAYMENT,
  amount: 90_000_000,
};

/** The open escrow's own row: 90 USDC at 30 a night is 3 nights. */
const upcomingRow = (): GuestBookingRow => ({
  id: "00000000-0000-4000-8000-000000000011",
  apartment_id: 1,
  check_in_date: ESCROW_CHECK_IN.toISOString().slice(0, 10),
  check_out_date: new Date(ESCROW_CHECK_IN.getTime() + 3 * 86_400_000)
    .toISOString()
    .slice(0, 10),
  status: "confirmed",
  tx_signature: null,
  amount: 90_000_000,
});

const card = (page: Page, name: string): Locator =>
  page
    .locator("div.rounded-lg.border")
    .filter({ has: page.getByText(name, { exact: true }) });

const counter = (page: Page, label: string): Locator =>
  page
    .locator("div.rounded-lg.p-3")
    .filter({ has: page.getByText(label, { exact: true }) });

const openMyBookings = async (page: Page, state: MockState) => {
  await page.goto("/bookings");
  await page
    .locator("main")
    .getByRole("button", { name: "Connect wallet" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Test Wallet/ })
    .click();
  state.escrowGuest = await page.evaluate(() => window.__fakeWallet.address);
  await page.getByRole("button", { name: "Sign in with wallet" }).click();
};

test.describe("Completed stays on My Bookings", () => {
  test("a paid-out stay stays listed as Completed next to an upcoming one", async ({
    page,
  }) => {
    const state = createMockState({
      guestBookings: [releasedStay, upcomingRow()],
    });
    await installFakeWallet(page, "approve");
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
    await openMyBookings(page, state);

    await expect(page.getByText("2 bookings")).toBeVisible();
    await expect(counter(page, "Upcoming")).toContainText("1");
    await expect(counter(page, "Active")).toContainText("0");
    await expect(counter(page, "Completed")).toContainText("1");

    const completed = card(page, "Room 02");
    await expect(completed.getByText("Completed")).toBeVisible();
    await expect(completed.getByText("3 nights")).toBeVisible();
    await expect(completed.getByText("90 USDC", { exact: true })).toBeVisible();
    await expect(
      completed.getByRole("link", { name: "View Transaction" }),
    ).toHaveAttribute("href", new RegExp(PAYMENT));
    await expect(
      completed.getByRole("button", { name: "Cancel Booking" }),
    ).toHaveCount(0);

    const upcoming = card(page, "Room 01");
    await expect(upcoming.getByText("Upcoming")).toBeVisible();
    await expect(upcoming.getByText("3 nights")).toBeVisible();
    await expect(
      upcoming.getByRole("button", { name: "Cancel Booking" }),
    ).toBeVisible();

    // Latest check-in first.
    const names = await page
      .locator("div.rounded-lg.border p.font-semibold")
      .allTextContents();
    expect(names).toEqual(["Room 01", "Room 02"]);
  });

  test("a stay paid out before its check-out is Active until then", async ({
    page,
  }) => {
    const state = createMockState({
      guestBookings: [
        { ...releasedStay, check_in_date: day(-1), check_out_date: day(2) },
      ],
    });
    await installFakeWallet(page, "approve");
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
    await openMyBookings(page, state);

    const stay = card(page, "Room 02");
    await expect(stay.getByText("Active")).toBeVisible();
    await expect(counter(page, "Active")).toContainText("1");
    await expect(counter(page, "Completed")).toContainText("0");
  });

  test("a stay with no recorded amount counts nights and leaves out the price", async ({
    page,
  }) => {
    const state = createMockState({
      guestBookings: [{ ...releasedStay, amount: null }],
    });
    await installFakeWallet(page, "approve");
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
    await openMyBookings(page, state);

    const stay = card(page, "Room 02");
    await expect(stay.getByText("Completed")).toBeVisible();
    await expect(stay.getByText("3 nights")).toBeVisible();
    await expect(stay.getByText("Total paid")).toHaveCount(0);
  });
});
