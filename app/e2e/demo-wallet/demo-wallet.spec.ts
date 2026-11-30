import { test, expect, type Page } from "@playwright/test";
import {
  createMockState,
  DEMO_FUNDING_SIGNATURE,
  ESCROW_CHECK_IN,
  lastRequest,
  mockBookingApi,
  mockDemoWalletFunding,
  mockSolanaRpc,
  type MockState,
} from "../fixtures/mocks";

/**
 * The demo wallet journey with NEXT_PUBLIC_DEMO_WALLET on (the
 * "demo-wallet" project's server): create, fund, book with the deposit
 * confirmation, cancel with the refund confirmation, forget. The Solana
 * RPC and the app's API routes are mocked; the wallet itself is the real
 * demo wallet adapter, signing in the browser.
 */

const STORAGE_KEY = "el-solar:demo-wallet:v1";

const bookingCard = (page: Page) => page.getByTestId("booking-card");

const demoAddress = (page: Page) =>
  page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { fundedSignature?: string }) : null;
  }, STORAGE_KEY);

/** Clicks "Try with a demo wallet" in the booking card and waits until ready. */
const startDemoWallet = async (page: Page) => {
  await bookingCard(page)
    .getByRole("button", { name: "Try with a demo wallet" })
    .click();
  const setup = page.getByTestId("demo-wallet-setup");
  await expect(
    setup.getByRole("heading", { name: "Your demo wallet is ready" }),
  ).toBeVisible();
  return setup;
};

/** Picks two nights, two months ahead (well inside the demo limits). */
const selectTwoNights = async (page: Page) => {
  await page.locator(".rdp-button_next").click();
  await page.locator(".rdp-button_next").click();
  const days = page.locator("td:not([data-disabled]) button[data-day]");
  await days.nth(0).click();
  await days.nth(2).click();
  await expect(page.getByText("30 USDC × 2 nights")).toBeVisible();
};

test.describe("Demo wallet", () => {
  let state: MockState;

  test.beforeEach(async ({ page }) => {
    state = createMockState();
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
    await mockDemoWalletFunding(page, state);
  });

  test("no key exists until the visitor asks for a demo wallet", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    await expect(
      bookingCard(page).getByRole("button", { name: "Try with a demo wallet" }),
    ).toBeVisible();
    await page.reload();
    expect(await demoAddress(page)).toBeNull();
    expect(state.calls).not.toContain("POST /api/demo-wallet/fund");
  });

  test("is created on click, funded once and kept across reloads", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    const setup = await startDemoWallet(page);

    await expect(
      setup.getByText("Wallet created in this browser"),
    ).toBeVisible();
    await expect(
      setup.getByText("0.03 test SOL and 500 test USDC added"),
    ).toBeVisible();
    await expect(
      setup.getByRole("link", { name: /View the transaction/ }),
    ).toHaveAttribute(
      "href",
      `https://explorer.solana.com/tx/${DEMO_FUNDING_SIGNATURE}?cluster=devnet`,
    );

    // The funding request carries the demo key's signed "fund" message.
    const fund = lastRequest(state, "POST", "/api/demo-wallet/fund")!;
    const address = fund.body!.address as string;
    expect(fund.body).toMatchObject({ auth: { wallet: address } });
    expect((await demoAddress(page))?.fundedSignature).toBe(
      DEMO_FUNDING_SIGNATURE,
    );

    await setup.getByRole("button", { name: "Pick your dates" }).click();
    await expect(setup).toBeHidden();
    const trigger = page.getByTestId("wallet-menu-trigger");
    await expect(trigger).toContainText("Demo");
    await expect(trigger).toContainText(address.slice(0, 4));
    await expect(bookingCard(page).getByTestId("demo-stay-limits")).toHaveText(
      "Demo wallets can book up to 7 nights, checking in within the next 90 days.",
    );

    // A reload reconnects the same wallet quietly, without funding again.
    await page.reload();
    await expect(page.getByTestId("wallet-menu-trigger")).toContainText(
      address.slice(0, 4),
    );
    await expect(page.getByTestId("demo-wallet-setup")).toHaveCount(0);
    expect(
      state.calls.filter((c) => c === "POST /api/demo-wallet/fund"),
    ).toHaveLength(1);
  });

  test("the banner offers it, then slims down once it is in use", async ({
    page,
  }) => {
    await page.goto("/");
    const banner = page.getByTestId("demo-banner");
    await expect(banner).toContainText(
      "Book a stay with a free demo wallet - no crypto or app needed.",
    );
    await banner
      .getByRole("button", { name: "Try with a demo wallet" })
      .click();
    const setup = page.getByTestId("demo-wallet-setup");
    await expect(
      setup.getByRole("heading", { name: "Your demo wallet is ready" }),
    ).toBeVisible();
    await setup.getByRole("button", { name: "Pick your dates" }).click();
    await expect(banner).toContainText("Demo wallet active - test money only.");
    await expect(banner.getByRole("button")).toHaveCount(0);
  });

  test("books with the in-app deposit confirmation", async ({ page }) => {
    await page.goto("/properties/room-001");
    await (await startDemoWallet(page))
      .getByRole("button", { name: "Pick your dates" })
      .click();
    await selectTwoNights(page);
    await bookingCard(page)
      .getByRole("button", { name: "Book for 60 USDC" })
      .click();

    const approval = page.getByTestId("demo-approval");
    await expect(
      approval.getByRole("heading", { name: "Confirm payment" }),
    ).toBeVisible();
    await expect(approval.getByTestId("demo-approval-amount")).toHaveText(
      "60 test USDC",
    );
    await expect(approval).toContainText("Room 01");
    await expect(approval).toContainText("2 nights");
    await expect(approval).toContainText("Escrow account, not the host");
    await expect(approval).toContainText(/Until \w{3} \d+, \d+:\d{2}/);
    await expect(approval).toContainText("0.00001 test SOL in fees");
    // The free steps went through silently; only the payment asks.
    const progress = bookingCard(page).getByTestId("booking-progress");
    await expect(progress).toContainText("Reserve your dates (automatic)");
    await expect(progress).toContainText(
      "Prepare the escrow account (automatic)",
    );
    expect(state.sent).toHaveLength(1);

    await approval.getByRole("button", { name: "Pay 60 test USDC" }).click();
    await expect(page.getByTestId("booking-confirmation")).toContainText(
      "Booking confirmed",
    );
    expect(state.sent).toHaveLength(2);
    expect(lastRequest(state, "PATCH", "/api/bookings")!.body).toMatchObject({
      status: "confirmed",
      txSignature: state.sent[1],
    });
  });

  test("cancelling the deposit confirmation charges nothing and frees the dates", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    await (await startDemoWallet(page))
      .getByRole("button", { name: "Pick your dates" })
      .click();
    await selectTwoNights(page);
    await bookingCard(page)
      .getByRole("button", { name: "Book for 60 USDC" })
      .click();
    await page
      .getByTestId("demo-approval")
      .getByRole("button", { name: "Cancel" })
      .click();

    const error = page.getByTestId("booking-error");
    await expect(error).toContainText(
      "You cancelled the payment - no test USDC was charged",
    );
    await expect(error).not.toContainText("in your wallet");
    expect(state.sent).toHaveLength(1);
    await expect.poll(() => state.calls).toContain("DELETE /api/bookings");
  });

  test("My Bookings signs in by itself and cancels with the refund confirmation", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    await (await startDemoWallet(page))
      .getByRole("button", { name: "Pick your dates" })
      .click();
    const address = lastRequest(state, "POST", "/api/demo-wallet/fund")!.body!
      .address as string;
    state.escrowGuest = address;

    await page.goto("/bookings");
    await expect(page.getByText("Room 01")).toBeVisible();
    expect(
      lastRequest(state, "POST", "/api/bookings/session")!.body,
    ).toMatchObject({ auth: { wallet: address } });
    await expect(
      page.getByRole("button", { name: "Sign in with wallet" }),
    ).toHaveCount(0);

    // Keeping the booking changes nothing.
    await page.getByRole("button", { name: "Cancel Booking" }).click();
    const approval = page.getByTestId("demo-approval");
    await expect(
      approval.getByRole("heading", { name: "Cancel booking and refund?" }),
    ).toBeVisible();
    await expect(approval).toContainText("90 test USDC to your demo wallet");
    await approval.getByRole("button", { name: "Keep booking" }).click();
    await expect(page.getByTestId("booking-error")).toContainText(
      "You kept your booking - nothing changed",
    );
    expect(state.sent).toHaveLength(0);

    await page
      .getByTestId("booking-error")
      .getByRole("button", { name: "Dismiss" })
      .click();
    await page.getByRole("button", { name: "Cancel Booking" }).click();
    await approval.getByRole("button", { name: "Cancel and refund" }).click();
    await expect.poll(() => state.calls).toContain("PATCH /api/bookings");
    expect(state.sent).toHaveLength(1);
    expect(lastRequest(state, "PATCH", "/api/bookings")!.body).toMatchObject({
      status: "cancelled",
      apartmentId: 1,
      checkInDate: ESCROW_CHECK_IN.toISOString().slice(0, 10),
      auth: { wallet: address },
    });
  });

  test("My Bookings signs in again by itself when the session ends", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    await (await startDemoWallet(page))
      .getByRole("button", { name: "Pick your dates" })
      .click();
    state.escrowGuest = lastRequest(state, "POST", "/api/demo-wallet/fund")!
      .body!.address as string;

    await page.goto("/bookings");
    await expect(page.getByText("Room 01")).toBeVisible();
    const signIns = () =>
      state.calls.filter((call) => call === "POST /api/bookings/session")
        .length;
    expect(signIns()).toBe(1);

    // The server ends the session on the next load.
    await page.route(
      "**/api/bookings/guest*",
      (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Session expired." }),
        }),
      { times: 1 },
    );
    await page.getByRole("button", { name: "Refresh" }).click();

    await expect.poll(signIns).toBe(2);
    await expect(page.getByText("Opening your bookings...")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Sign in with wallet" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
  });

  test("the menu shows balances and forgets the wallet after a warning", async ({
    page,
  }) => {
    await page.goto("/properties/room-001");
    await (await startDemoWallet(page))
      .getByRole("button", { name: "Pick your dates" })
      .click();
    const address = lastRequest(state, "POST", "/api/demo-wallet/fund")!.body!
      .address as string;

    await page.getByTestId("wallet-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(menu.getByTestId("demo-wallet-balances")).toContainText(
      "500 test USDC",
    );
    await expect(menu.getByTestId("demo-wallet-balances")).toContainText(
      "0.03 test SOL",
    );
    await expect(
      menu.getByRole("menuitem", { name: /View on Solana Explorer/ }),
    ).toHaveAttribute(
      "href",
      `https://explorer.solana.com/address/${address}?cluster=devnet`,
    );
    await expect(
      menu.getByRole("menuitem", { name: "How this demo works" }),
    ).toHaveAttribute("href", "/demo");

    // With an upcoming booking, forgetting warns first.
    state.escrowGuest = address;
    await menu.getByRole("menuitem", { name: "Forget demo wallet" }).click();
    const forget = page.getByTestId("demo-wallet-forget");
    await expect(forget).toContainText("You have 1 upcoming booking.");
    await expect(
      forget.getByRole("link", { name: "Go to My Bookings" }),
    ).toBeVisible();
    await forget.getByRole("button", { name: "Forget wallet" }).click();

    await expect(forget).toBeHidden();
    await expect(
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Connect wallet" }),
    ).toBeVisible();
    expect(await demoAddress(page)).toBeNull();
    await page.reload();
    await expect(
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Connect wallet" }),
    ).toBeVisible();
  });

  test("is in the wallet picker, and picking it creates the wallet", async ({
    page,
  }) => {
    await page.goto("/bookings");
    await page
      .locator("main")
      .getByRole("button", { name: "Connect wallet" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /El Solar demo wallet/ })
      .click();
    await expect(
      page
        .getByTestId("demo-wallet-setup")
        .getByRole("heading", { name: "Your demo wallet is ready" }),
    ).toBeVisible();
    expect(await demoAddress(page)).not.toBeNull();
  });

  test("a resting funding wallet is explained, with a way to reach the owner", async ({
    page,
  }) => {
    state.demoFundStatus = 503;
    await page.goto("/properties/room-001");
    await bookingCard(page)
      .getByRole("button", { name: "Try with a demo wallet" })
      .click();
    const setup = page.getByTestId("demo-wallet-setup");
    await expect(
      setup.getByRole("heading", { name: "Demo wallets are resting" }),
    ).toBeVisible();
    await expect(
      setup.getByRole("link", { name: /Message me on LinkedIn/ }),
    ).toBeVisible();

    // Trying again once the wallet is topped up works.
    state.demoFundStatus = 200;
    await setup.getByRole("button", { name: "Try again" }).click();
    await expect(
      setup.getByRole("heading", { name: "Your demo wallet is ready" }),
    ).toBeVisible();
  });

  test("a slow funding (202) waits for the money to land", async ({ page }) => {
    state.demoFundStatus = 202;
    await page.goto("/properties/room-001");
    await startDemoWallet(page);
    expect(state.calls).toContain("rpc:getBalance");
  });
});

test.describe("Demo wallet in a browser that blocks storage", () => {
  test("says the demo wallet is unavailable instead of breaking", async ({
    page,
  }) => {
    const state = createMockState();
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
    await mockDemoWalletFunding(page, state);
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.goto("/properties/room-001");
    await bookingCard(page)
      .getByRole("button", { name: "Try with a demo wallet" })
      .click();
    await expect(
      page.getByTestId("demo-wallet-setup").getByRole("heading", {
        name: "Demo wallet unavailable in this browser",
      }),
    ).toBeVisible();
    expect(state.calls).not.toContain("POST /api/demo-wallet/fund");
  });
});

test.describe("How this demo works, with the demo wallet on", () => {
  test("its steps start with a demo wallet and mention your own as an option", async ({
    page,
  }) => {
    await page.goto("/demo");
    const steps = page.getByRole("region", { name: "Try a booking" });
    await expect(steps.getByRole("listitem").first()).toContainText(
      "Get a demo wallet",
    );
    await expect(page.getByTestId("own-wallet-note")).toContainText(
      "Prefer your own wallet?",
    );
    await expect(
      page.getByRole("button", { name: "Start with a demo wallet" }),
    ).toBeVisible();
  });
});
