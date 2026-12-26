import { expect, type Page } from "@playwright/test";

export const password = "Test-collector-password-42";

export async function mailbox(page: Page, email: string, route = "verify") {
  const messages = await (await page.request.get("/api/__test__/mailbox")).json();
  const message = messages.filter((m: { to: string[]; body: string }) => m.to.includes(email) && m.body.includes(`/${route}?`)).at(-1);
  expect(message).toBeTruthy();
  return message.body.match(new RegExp(`http://127\\.0\\.0\\.1:3410/${route}\\?token=[^\\s]+`))[0] as string;
}

export async function account(page: Page, email: string, resend = false) {
  await page.goto("/register");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#confirmPassword").fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Check your email", exact: true })).toBeVisible();
  if (resend) {
    await page.goto("/verify");
    await page.locator("#resend-email").fill(email);
    await page.getByRole("button", { name: "Resend verification email", exact: true }).click();
    await expect(page.locator("#resend-verification [role=status]")).toBeVisible();
  }
  await page.goto(await mailbox(page, email));
  await page.getByRole("button", { name: "Verify email", exact: true }).click();
  await expect(page.getByRole("button", { name: "Email verified", exact: true })).toBeVisible();
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function headers(page: Page) {
  const token = await page.evaluate(() => localStorage.getItem("antique_access_token"));
  return { Authorization: `Bearer ${token}` };
}

export async function create(page: Page, route: string, data: object) {
  const response = await page.request.post(`/api${route}`, { headers: await headers(page), data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
