import { test, expect } from "@playwright/test";
import { installFakeWallet } from "../fixtures/fake-wallet";
import {
  createMockState,
  mockBookingApi,
  mockSolanaRpc,
} from "../fixtures/mocks";

/**
 * NEXT_PUBLIC_DEMO_WALLET is off on this server (the default), so nothing
 * offers or mentions a demo wallet. The "demo-wallet" project covers it on.
 */
test.describe("With the demo wallet off", () => {
  test.beforeEach(async ({ page }) => {
    const state = createMockState();
    await installFakeWallet(page, "approve");
    await mockSolanaRpc(page, state);
    await mockBookingApi(page, state);
  });

  test("no page offers a demo wallet", async ({ page }) => {
    for (const path of ["/", "/properties/room-001", "/bookings", "/demo"]) {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.getByText(/demo wallet/i)).toHaveCount(0);
      await expect(page.getByTestId("try-demo-wallet")).toHaveCount(0);
    }
    await page.goto("/demo");
    await expect(page.getByText("Get a Solana wallet.")).toBeVisible();
  });

  test("the wallet picker lists only installed wallets", async ({ page }) => {
    await page.goto("/bookings");
    await page
      .locator("main")
      .getByRole("button", { name: "Connect wallet" })
      .click();
    const picker = page.getByRole("dialog");
    await expect(
      picker.getByRole("button", { name: /Test Wallet/ }),
    ).toBeVisible();
    await expect(picker.getByText(/El Solar demo wallet/)).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.localStorage.getItem("el-solar:demo-wallet:v1"),
      ),
    ).toBeNull();
  });
});
