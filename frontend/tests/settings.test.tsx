import { act, fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import SettingsPage from "@/app/(app)/settings/page";
import { I18nProvider } from "@/components/i18n-provider";
import { ThemeProvider } from "@/components/theme-provider";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}));
vi.mock("@/components/auth-provider", () => {
  const auth = { user: { id: 1, email: "me@example.com", username: "me1" }, status: "authenticated" };
  return { useAuth: () => auth };
});

it("lets the reset address be cleared to enter another one", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const { container } = render(<ThemeProvider><I18nProvider><SettingsPage /></I18nProvider></ThemeProvider>);
  const input = container.querySelector<HTMLInputElement>("#reset-email")!;
  expect(input.value).toBe("me@example.com");
  await act(async () => { fireEvent.change(input, { target: { value: "" } }); });
  expect(input.value).toBe("");
  vi.unstubAllGlobals();
});
