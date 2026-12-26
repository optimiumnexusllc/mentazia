import { answerCookieBanner, expect, test } from "../../test";
import { brandUrl } from "../../fixtures";
import { openAccountMenu } from "../../interactions";
import { deleteUsers, ensureOrgMembership, ensureUser, issueSessionCookie, sessionCookie, withDb } from "../../session";

const BRAND_URL = brandUrl();

test.describe("Overview Page", () => {
  test("home page lands on the directory and the default brand is reachable", async ({ page }) => {
    await page.goto("/");
    await page.waitForURL(/\/app$/, { timeout: 30_000 });
    const brandLink = page.locator(`a[href="${BRAND_URL}"]`).first();
    await expect(brandLink).toBeVisible({ timeout: 15_000 });
    await brandLink.click();
    await page.waitForURL(new RegExp(`${BRAND_URL}$`));
    expect(page.url()).toContain(`${BRAND_URL}`);
  });

  test("dashboard page loads and shows sidebar", async ({ page }) => {
    await page.goto(`${BRAND_URL}`);

    await expect(page.locator(`a[href="${BRAND_URL}"][data-sidebar="menu-button"]`)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(`a[href="${BRAND_URL}/visibility"][data-sidebar="menu-button"]`)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(`a[href="${BRAND_URL}/citations"][data-sidebar="menu-button"]`)).toBeVisible({ timeout: 15_000 });
  });

  test("dashboard shows brand content (not onboarding wizard)", async ({ page }) => {
    await page.goto(`${BRAND_URL}`);

    const mainContent = page.locator("main, [class*='SidebarInset'], [class*='flex-1']").first();
    await expect(mainContent).toBeVisible({ timeout: 15_000 });
  });

  test("sidebar navigation links work", async ({ page }) => {
    // Leaving a page mid-hydration trips a TanStack Router race: React re-renders
    // the departing route after the router has dropped its match, and logs the
    // recovered errors #520/#422. The links are what's under test, not that race.
    await page.goto(`${BRAND_URL}`, { waitUntil: "networkidle" });

    const visibilityLink = page.locator(`a[href="${BRAND_URL}/visibility"][data-sidebar="menu-button"]`);
    await expect(visibilityLink).toBeVisible({ timeout: 15_000 });

    await visibilityLink.click();
    await page.waitForURL(/\/visibility/);
    expect(page.url()).toContain("/visibility");

    const citationsLink = page.locator(`a[href="${BRAND_URL}/citations"][data-sidebar="menu-button"]`);
    await expect(citationsLink).toBeVisible({ timeout: 15_000 });
    await citationsLink.click();
    await page.waitForURL(/\/citations/);
    expect(page.url()).toContain("/citations");

    const overviewLink = page.locator(`a[href="${BRAND_URL}"][data-sidebar="menu-button"]`);
    await expect(overviewLink).toBeVisible({ timeout: 15_000 });
    await overviewLink.click();
    await page.waitForURL(new RegExp(`${BRAND_URL}$`));
  });

  test("an admin whose session passed the second factor reaches the admin console from the account menu", async ({
    browser,
    baseURL,
    clientHeaders,
  }) => {
    const admin = { email: `mfa-admin-${Date.now()}@test.local`, name: "MFA Admin" };
    // Its own account: turning the factor on for the shared one would put a code in front of every other spec's sign-in.
    const cookie = await withDb(async (client) => {
      const userId = await ensureUser(client, admin);
      await client.query(`UPDATE "user" SET two_factor_enabled = true WHERE id = $1`, [userId]);
      await ensureOrgMembership(client, userId);
      const value = await issueSessionCookie(userId);
      await client.query(
        `INSERT INTO mfa_sessions (session_id, user_id) SELECT id, user_id FROM session WHERE token = $1`,
        [value.split(".")[0]],
      );
      return value;
    });
    const context = await browser.newContext({ storageState: undefined, extraHTTPHeaders: clientHeaders });
    try {
      await answerCookieBanner(context);
      await context.addCookies([sessionCookie(cookie, baseURL!)]);
      const page = await context.newPage();
      await page.goto(`${BRAND_URL}`);

      await expect(page.locator(`a[href="${BRAND_URL}"][data-sidebar="menu-button"]`)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('a[href="/admin"][data-sidebar="menu-button"]')).toHaveCount(0);

      const adminLink = (await openAccountMenu(page)).locator('a[href="/admin"]');
      await expect(adminLink).toBeVisible({ timeout: 15_000 });
      await adminLink.click();
      await page.waitForURL(/\/admin$/);

      await expect(page.locator('a[href="/admin/workflows"][data-sidebar="menu-button"]')).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await context.close();
      await deleteUsers([admin.email]);
    }
  });

  test("an admin with no second factor is sent to turn one on before the console", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "whitelabel", "the identity provider owns the second factor there");
    await page.goto(`${BRAND_URL}`);

    const adminLink = (await openAccountMenu(page)).locator('a[href="/admin"]');
    await expect(adminLink).toBeVisible({ timeout: 15_000 });
    await adminLink.click();

    await page.waitForURL(/\/auth\/security\?admin=true$/);
    await expect(page.getByText("Required for the Admin Console")).toBeVisible();
  });

  test("settings pages are accessible", async ({ page }) => {
    await page.goto(`${BRAND_URL}/settings/brand`);
    await expect(page.getByText(/brand/i).first()).toBeVisible({ timeout: 15_000 });
  });
});
