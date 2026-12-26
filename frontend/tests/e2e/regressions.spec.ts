import { expect, test } from "@playwright/test";

import { account, create, headers, mailbox, password } from "./helpers";

test.beforeEach(async ({ page }) => {
  expect((await page.request.post("/api/__test__/reset-rate-limits")).ok()).toBeTruthy();
});

test("sign-in never forwards to another site", async ({ page }) => {
  await account(page, "redirect@example.com");
  await page.route(url => url.hostname === "evil.example", route => route.fulfill({ status: 200, body: "Phishing page" }));
  // Browsers read a backslash as a slash and drop tabs and dot segments.
  for (const next of ["/%5Cevil.example", "/%09/evil.example", "/.//evil.example"]) {
    await page.goto(`/login?next=${next}`);
    await expect(page).toHaveURL("http://127.0.0.1:3410/dashboard");
  }
  await page.goto("/login?next=%2Fcollections%3Fview%3Dall");
  await expect(page).toHaveURL("http://127.0.0.1:3410/collections?view=all");
});

test("a reset link works while signed in and ends the old session", async ({ page }) => {
  await account(page, "signed-in-reset@example.com");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Password reset instructions are on the way.")).toBeVisible();
  await page.goto(await mailbox(page, "signed-in-reset@example.com", "reset-password"));
  await page.locator("#password").fill(`${password}-new`);
  await page.locator("#confirmPassword").fill(`${password}-new`);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("[role=status]")).toBeVisible();
  await page.goto("/login");
  await page.locator("#email").fill("signed-in-reset@example.com");
  await page.locator("#password").fill(`${password}-new`);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("saving a username confirms it, and a new avatar replaces the old one", async ({ page }) => {
  await account(page, "profile@example.com");
  await page.goto("/profile");
  await page.locator("#username").fill("collector");
  await page.getByRole("button", { name: "Save username" }).click();
  await expect(page.getByText("Username updated.")).toBeVisible();

  const colour = () => page.locator("img[alt=collector]").evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, 1, 1);
    const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
    return red > blue ? "red" : "blue";
  });
  for (const wanted of ["red", "blue"]) {
    const encoded = await page.evaluate(fill => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const context = canvas.getContext("2d")!;
      context.fillStyle = fill;
      context.fillRect(0, 0, 64, 64);
      return canvas.toDataURL("image/png").split(",")[1];
    }, wanted);
    const saved = page.waitForResponse(response =>
      response.url().endsWith("/profiles/me/avatar") && response.request().method() === "POST");
    await page.locator("input[type=file]").setInputFiles({
      name: `${wanted}.png`, mimeType: "image/png", buffer: Buffer.from(encoded, "base64")
    });
    expect((await saved).ok()).toBeTruthy();
    await expect.poll(colour).toBe(wanted);
  }
  await page.reload();
  await expect.poll(colour).toBe("blue");
});

test("deleting the account returns to the homepage", async ({ page }) => {
  await account(page, "leaver@example.com");
  await page.goto("/settings");
  await page.locator("#delete-confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page).not.toHaveURL(/settings$/);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL("http://127.0.0.1:3410/");
});

test("an unknown profile offers a visitor nothing to edit", async ({ page }) => {
  await page.goto("/profile/nobody");
  await expect(page.getByText("Profile not found").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit profile" })).toHaveCount(0);
});

test("a failed next page keeps the loaded items, and an empty search says so", async ({ page }) => {
  await account(page, "paging@example.com");
  const collection = await create(page, "/collections", { name: "Many", is_public: true });
  for (let index = 1; index <= 13; index += 1) {
    await create(page, `/collections/${collection.id}/items`, { name: `Item ${index}` });
  }
  for (const path of [`/collections/${collection.id}`, `/explore/${collection.id}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Item 13" })).toBeVisible();
    await page.route(/offset=12/, route => route.fulfill({ status: 500, json: { detail: "Storage offline" } }));
    await page.getByRole("button", { name: "Load more items" }).click();
    await expect(page.getByText("Storage offline")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Item 13" })).toBeVisible();
    await page.unroute(/offset=12/);
    await page.getByRole("button", { name: "Load more items" }).click();
    await expect(page.getByRole("heading", { name: "Item 1", exact: true })).toBeVisible();
    await page.getByPlaceholder("Search items").fill("nothing like this");
    await expect(page.getByText("No items match these filters.")).toBeVisible();
  }
});

test("a failed background refresh keeps unsaved item edits", async ({ page }) => {
  await account(page, "offline@example.com");
  const collection = await create(page, "/collections", { name: "Edits" });
  const item = await create(page, `/collections/${collection.id}/items`, { name: "Vase" });
  await page.goto(`/collections/${collection.id}/items/${item.id}`);
  await page.getByRole("button", { name: "Edit item" }).click();
  await page.getByLabel("Item name").fill("Unsaved vase");
  const failed = new RegExp(`/api/collections/${collection.id}/items/${item.id}$`);
  let failures = 0;
  await page.route(failed, route => { failures += 1; return route.fulfill({ status: 503, json: { detail: "Down" } }); });
  // Adding a photo refetches the open item in the background.
  await page.locator("input[type=file]").first().setInputFiles("tests/fixtures/vase.png");
  await expect.poll(() => failures, { timeout: 15000 }).toBe(3);
  await page.waitForTimeout(500);
  await expect(page.getByLabel("Item name")).toHaveValue("Unsaved vase");
});

test.describe("west of Greenwich", () => {
  test.use({ timezoneId: "America/New_York" });
  test("a date field shows the day that was entered", async ({ page }) => {
    await account(page, "newyork@example.com");
    const collection = await create(page, "/collections", { name: "Dates" });
    await create(page, `/collections/${collection.id}/fields`, { name: "Acquired", field_type: "date" });
    const item = await create(page, `/collections/${collection.id}/items`, {
      name: "Clock", metadata: { Acquired: "2024-01-31" }
    });
    await page.goto(`/collections/${collection.id}/items/${item.id}`);
    await expect(page.getByText("Jan 31, 2024")).toBeVisible();
    // Server times must name their zone, or browsers read them as local time.
    const saved = await page.request.get(`/api/collections/${collection.id}/items/${item.id}`, { headers: await headers(page) });
    expect(Math.abs(await page.evaluate(value => Date.parse(value), (await saved.json()).created_at) - Date.now())).toBeLessThan(600000);
  });
});
