import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Page } from "@playwright/test";

import { account, create, headers } from "./helpers";

// A phone with a camera: Chromium supplies a moving test picture.
const test = base.extend({
  launchOptions: [
    async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        args: [...(launchOptions.args ?? []), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
      }),
    { scope: "worker" }
  ]
});
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.request.post("/api/__test__/reset-rate-limits");
});
test.afterEach(() => expect(errors).toEqual([]));

const photo = readFileSync(fileURLToPath(new URL("../fixtures/vase.png", import.meta.url)));

async function itemWithPhotos(page: Page, collection: number, name: string, count: number) {
  const item = await create(page, `/collections/${collection}/items`, { name });
  for (let index = 0; index < count; index += 1) {
    const response = await page.request.post(`/api/items/${item.id}/images`, {
      headers: await headers(page),
      multipart: { file: { name: "vase.png", mimeType: "image/png", buffer: photo } }
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  return item.id as number;
}

/** Moves one or two fingers in straight lines. */
async function touch(page: Page, fingers: { from: [number, number]; to: [number, number] }[]) {
  const cdp = await page.context().newCDPSession(page);
  const at = (step: number) =>
    fingers.map(({ from, to }, id) => ({
      id,
      x: from[0] + ((to[0] - from[0]) * step) / 8,
      y: from[1] + ((to[1] - from[1]) * step) / 8
    }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("the live camera takes one photo per tap and groups them into items", async ({ page }) => {
  await account(page, "live-camera@example.com");
  const collection = await create(page, "/collections", { name: "Attic finds" });
  await page.goto(`/collections/${collection.id}`);
  await page.getByRole("link", { name: "Capture", exact: true }).first().click();

  const newItem = page.getByRole("button", { name: "New Item" });
  await expect(newItem).toBeEnabled();
  await newItem.tap();
  await expect(page.getByText("1 item · 1 photo", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Same Item" }).tap();
  await expect(page.getByText("1 item · 2 photos", { exact: true })).toBeVisible();
  await newItem.tap();
  await expect(page.getByText("2 items · 3 photos", { exact: true })).toBeVisible();

  const drafts = async () => {
    const response = await page.request.get(`/api/collections/${collection.id}/items?include_drafts=true`, { headers: await headers(page) });
    return (await response.json()).map((item: { image_count: number }) => item.image_count);
  };
  await expect.poll(drafts).toEqual([1, 2]);

  // A blurred shot can be thrown away without leaving the camera.
  await page.getByRole("button", { name: "Open photo 1" }).tap();
  await page.getByRole("button", { name: "Delete photo" }).tap();
  await expect.poll(drafts).toEqual([2]);
  await expect(page.getByText("1 item · 2 photos", { exact: true })).toBeVisible();

  // The list of finished uploads can be emptied in one go.
  await page.getByRole("button", { name: "Uploads (0)" }).tap();
  await page.getByRole("button", { name: "Clear finished" }).tap();
  await expect(page.getByRole("button", { name: "Uploads (0)" })).toHaveCount(0);

  await page.getByRole("button", { name: /Review drafts/ }).tap();
  await expect(page.getByText("Capture complete")).toBeVisible();
});

test("without a usable camera, capture falls back to choosing photos", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
  });
  await account(page, "no-camera@example.com");
  const collection = await create(page, "/collections", { name: "No camera" });
  await page.goto(`/speed-capture?collection=${collection.id}`);
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Use live camera" })).toBeVisible();
});

test("the bottom bar leads to every section and the menu signs out", async ({ page }) => {
  await account(page, "bottom-bar@example.com");
  const bar = page.getByRole("navigation", { name: "Main navigation" });
  await bar.getByRole("link", { name: "Collections" }).tap();
  await expect(page).toHaveURL(/\/collections$/);
  await expect(bar.getByRole("link", { name: "Collections" })).toHaveAttribute("aria-current", "page");
  await bar.getByRole("button", { name: "Open menu" }).tap();
  await page.getByRole("button", { name: "Log out" }).tap();
  await expect(page).toHaveURL(/3410\/$/);
});

test("photos zoom, swipe to the next one and swipe down to close", async ({ page }) => {
  await account(page, "gestures@example.com");
  const collection = await create(page, "/collections", { name: "Gestures" });
  const item = await itemWithPhotos(page, collection.id, "Vase", 2);
  await page.goto(`/collections/${collection.id}/items/${item}`);
  await page.getByRole("button", { name: "Open photo", exact: true }).tap();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("img")).toBeVisible();
  const width = async () => (await viewer.getByRole("img").boundingBox())!.width;
  // The size it has once the opening animation is over.
  const normal = await viewer.getByRole("img").evaluate((image: HTMLElement) => image.offsetWidth);

  // The full-resolution photo is only fetched once someone looks closely.
  const original = page.waitForRequest(/original\.jpg/);
  await touch(page, [{ from: [175, 420], to: [95, 420] }, { from: [215, 420], to: [295, 420] }]);
  await original;
  expect(await width()).toBeGreaterThan(normal * 2);

  // Zoomed in, a finger moves the photo instead of changing it.
  await touch(page, [{ from: [300, 420], to: [120, 420] }]);
  await expect(viewer.getByText("1 / 2")).toBeVisible();

  await page.touchscreen.tap(195, 420);
  await page.touchscreen.tap(195, 420);
  await expect.poll(width).toBeCloseTo(normal, 0);
  await touch(page, [{ from: [300, 420], to: [120, 420] }]);
  await expect(viewer.getByText("2 / 2")).toBeVisible();
  await touch(page, [{ from: [195, 300], to: [195, 560] }]);
  await expect(viewer).toHaveCount(0);
});

test("item lists remember the chosen layout and collections show a cover", async ({ page }) => {
  await account(page, "layout@example.com");
  const collection = await create(page, "/collections", { name: "Layouts" });
  await itemWithPhotos(page, collection.id, "Bowl", 1);
  await page.goto("/collections");
  await expect(page.locator(`a[href="/collections/${collection.id}"] img`)).toBeVisible();
  await page.goto(`/collections/${collection.id}`);
  const gallery = page.getByRole("button", { name: "Gallery view" });
  await expect(gallery).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Detail view" }).tap();
  await page.reload();
  await expect(gallery).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("heading", { name: "Bowl" })).toBeVisible();
});
