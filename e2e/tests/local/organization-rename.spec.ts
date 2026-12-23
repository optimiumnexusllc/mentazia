import type { Page } from "@playwright/test";
import { expect, test } from "../../test";
import { RENAMEABLE_BRAND_ID, RENAMEABLE_BRAND_SLUG, TEST_BRAND_NAME, TEST_ORG_SLUG, brandUrl, organizationUrl } from "../../fixtures";
import { fillUntilSaveable } from "../../interactions";

/** Long enough for a save and its move; a save that kept the brand in place is retried. */
const SAVE_ATTEMPT = 15_000;
const SAVE_TIMEOUT = 50_000;

test.describe("Organization rename", () => {
  test("the slug is a field of the same form, with no save of its own", async ({ page }) => {
    await page.goto(`${organizationUrl()}/settings`);

    const slugField = page.getByLabel("Organization Slug", { exact: true });
    await expect(slugField).toHaveValue(TEST_ORG_SLUG, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Change URL" })).toHaveCount(0);

    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();

    await fillUntilSaveable(slugField, `${TEST_ORG_SLUG}-elsewhere`, save);
  });

  test("a name padded with spaces can still be saved, and settles trimmed", async ({ page }) => {
    await page.goto(`${organizationUrl()}/settings`);

    const nameField = page.getByLabel("Organization Name", { exact: true });
    await expect(nameField).toHaveValue(TEST_BRAND_NAME, { timeout: 30_000 });

    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();

    await fillUntilSaveable(nameField, `  ${TEST_BRAND_NAME}  `, save);

    await save.click();
    await expect(nameField).toHaveValue(TEST_BRAND_NAME);
    await expect(save).toBeDisabled();
  });

  test("a name of nothing but spaces cannot be saved", async ({ page }) => {
    await page.goto(`${organizationUrl()}/settings`);

    const nameField = page.getByLabel("Organization Name", { exact: true });
    await expect(nameField).toHaveValue(TEST_BRAND_NAME, { timeout: 30_000 });

    await nameField.fill("   ");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  });
});

test.describe("Brand rename", () => {
  const moved = `${RENAMEABLE_BRAND_SLUG}-moved`;
  const settingsAt = (slug: string) => `${brandUrl(slug)}/settings/brand`;
  // The test and its clean-up each move the brand once, and share one timeout.
  test.describe.configure({ timeout: 2 * SAVE_TIMEOUT + 30_000 });

  /**
   * The field is a controlled input: typed before React attaches, the page shows the new
   * slug while the form still holds the old one, and the save keeps the brand where it is.
   * Such a save changes nothing, so it is safe to repeat until one moves the page.
   */
  async function moveSlug(page: Page, to: string): Promise<void> {
    const field = page.getByLabel("Brand Slug", { exact: true });
    await expect(async () => {
      await field.fill(to);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.waitForURL(new RegExp(`${settingsAt(to)}$`), { timeout: SAVE_ATTEMPT });
    }).toPass({ timeout: SAVE_TIMEOUT });
  }

  test.afterEach(async ({ page }) => {
    await page.goto(settingsAt(moved));
    const field = page.getByLabel("Brand Slug", { exact: true });
    if (!(await field.isVisible().catch(() => false))) return;
    await moveSlug(page, RENAMEABLE_BRAND_SLUG);
  });

  test("moving a brand's slug moves the page, and the new address resolves", async ({ page }) => {
    await page.goto(settingsAt(RENAMEABLE_BRAND_SLUG));

    const slugField = page.getByLabel("Brand Slug", { exact: true });
    await expect(slugField).toHaveValue(RENAMEABLE_BRAND_SLUG, { timeout: 30_000 });

    await moveSlug(page, moved);
    await expect(page.getByLabel("Brand Slug", { exact: true })).toHaveValue(moved);

    await page.goto(brandUrl(RENAMEABLE_BRAND_ID));
    await expect(page).toHaveURL(new RegExp(`${brandUrl(moved)}$`), { timeout: 30_000 });
  });
});
