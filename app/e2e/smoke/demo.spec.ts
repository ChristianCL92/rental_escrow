import { test, expect, type Page } from "@playwright/test";
import { isDemoWalletFlagOn } from "../../lib/demo";

const REAL_SITE = "https://elsolarcol.com";

const mockBookedDates = async (page: Page) => {
  await page.route("**/api/bookings/booked-dates*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ bookings: [] }),
    }),
  );
};

test.beforeEach(async ({ page }) => {
  await mockBookedDates(page);
});

test.describe("Portfolio-demo banner", () => {
  test("tells visitors it is a test-network demo and links to /demo", async ({
    page,
  }) => {
    await page.goto("/");
    const banner = page.getByRole("complementary", { name: "Portfolio demo" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Solana's test network");
    await expect(banner).toContainText("No real money");

    await banner.getByRole("link", { name: "How this demo works" }).click();
    await page.waitForURL(/\/demo$/);
    await expect(
      page.getByRole("heading", { name: "How this demo works", level: 1 }),
    ).toBeVisible();
  });

  test("offers no demo wallet while the flag is off", async ({ page }) => {
    test.skip(
      isDemoWalletFlagOn(process.env.NEXT_PUBLIC_DEMO_WALLET),
      "NEXT_PUBLIC_DEMO_WALLET is on in this environment.",
    );
    for (const path of ["/", "/properties/room-001", "/bookings", "/demo"]) {
      await page.goto(path);
      await expect(page.locator("footer")).toBeVisible();
      await expect(
        page.getByRole("button", { name: /demo wallet|try it/i }),
        path,
      ).toHaveCount(0);
      await expect(page.getByText(/demo wallet/i), path).toHaveCount(0);
    }
  });

  for (const { name, width, height } of [
    { name: "phone", width: 390, height: 844 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    test(`sits under the nav and scrolls away on ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      const nav = page.locator("nav").first();
      const banner = page.getByTestId("demo-banner");

      const navBox = (await nav.boundingBox())!;
      const bannerBox = (await banner.boundingBox())!;
      expect(Math.abs(bannerBox.y - (navBox.y + navBox.height))).toBeLessThan(
        1,
      );
      expect(bannerBox.width).toBe(width);
      // Short: one line on desktop, two on phones.
      expect(bannerBox.height).toBeLessThan(name === "phone" ? 64 : 48);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBe(0);

      await page.evaluate(() => window.scrollTo(0, 600));
      await expect(banner).not.toBeInViewport();
      // The nav, with its test-network badge, stays.
      await expect(nav).toBeInViewport();
      await expect(
        nav.getByTestId("network-badge").filter({ visible: true }),
      ).toHaveCount(1);
    });
  }

  test("is not repeated on the demo page itself", async ({ page }) => {
    await page.goto("/demo");
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  });
});

test.describe("How this demo works page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/demo");
  });

  test("has its own title and one heading", async ({ page }) => {
    await expect(page).toHaveTitle("How this demo works | El Solar");
    await expect(page.locator("h1")).toHaveText("How this demo works");
    await expect(page.getByRole("main")).toContainText(
      "El Solar is a real guesthouse in the Colombian Andes.",
    );
  });

  test("links to the real El Solar in a new tab", async ({ page }) => {
    const link = page
      .getByRole("main")
      .getByRole("link", { name: /Visit the real El Solar/ });
    await expect(link).toHaveAttribute("href", REAL_SITE);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
  });

  test("explains how to try a booking with a wallet of your own", async ({
    page,
  }) => {
    test.skip(
      isDemoWalletFlagOn(process.env.NEXT_PUBLIC_DEMO_WALLET),
      "NEXT_PUBLIC_DEMO_WALLET is on in this environment.",
    );
    const steps = page
      .getByRole("region", { name: "Try a booking" })
      .getByRole("listitem");
    await expect(steps).toHaveCount(4);
    await expect(
      steps.first().getByRole("link", { name: "Phantom" }),
    ).toBeVisible();
    await expect(
      steps.first().getByRole("link", { name: "Solflare" }),
    ).toBeVisible();
    await expect(steps.first()).toContainText("devnet");
  });

  test("says where the money goes, host side in one sentence", async ({
    page,
  }) => {
    const money = page.getByRole("region", {
      name: "What happens to the money",
    });
    await expect(money).toContainText("not to the host");
    await expect(money).toContainText("full amount comes back");
    await expect(money).toContainText(
      "After check-in, the host collects the payment from escrow.",
    );
    // No payout recording or release transaction for visitors.
    await expect(money.getByRole("link")).toHaveCount(0);
  });

  test("names the stack and links the public repo", async ({ page }) => {
    const tech = page.getByRole("region", { name: "Under the hood" });
    await expect(tech).toContainText("Next.js");
    await expect(tech).toContainText("Supabase");
    await expect(
      tech.getByRole("link", { name: "Anchor escrow program" }),
    ).toHaveAttribute(
      "href",
      /explorer\.solana\.com\/address\/.+cluster=devnet/,
    );
    await expect(tech.getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/ChristianCL92/rental_escrow",
    );
  });

  test("stays short: about one screen on desktop", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Length is judged at desktop width.");
    await page.setViewportSize({ width: 1440, height: 900 });
    const main = (await page.getByRole("main").boundingBox())!;
    expect(main.y + main.height).toBeLessThan(900 * 1.25);
  });
});

test.describe("Footer", () => {
  test("links to the real El Solar", async ({ page }) => {
    await page.goto("/");
    const link = page
      .locator("footer")
      .getByRole("link", { name: /Visit the real El Solar - elsolarcol\.com/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", REAL_SITE);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
  });
});
