import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch, getAccessToken, setAccessToken } from "@/lib/api";
import { formatMetadataDate } from "@/lib/format";
import { resolveRedirectPath } from "@/lib/redirect-path";

const KEY = "antique_access_token";
const token = (name: string, exp = 4102444800) => `${name}.${btoa(JSON.stringify({ exp }))}.x`;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

describe("one session in several tabs", () => {
  const authorization = (init?: RequestInit) => new Headers(init?.headers).get("Authorization");
  let refresh: () => Response;

  beforeEach(() => {
    window.localStorage.clear();
    setAccessToken(token("old"));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
      url.endsWith("/auth/refresh")
        ? refresh()
        : json({}, authorization(init) === `Bearer ${token("new")}` ? 200 : 401)));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the token another tab has already renewed", async () => {
    refresh = () => { throw new Error("The refresh cookie was already used"); };
    window.localStorage.setItem(KEY, token("new"));
    expect((await apiFetch("/collections")).status).toBe(200);
  });

  it("stays signed in when another tab wins the race for the refresh cookie", async () => {
    refresh = () => {
      setTimeout(() => window.localStorage.setItem(KEY, token("new")), 50);
      return json({ detail: "Invalid refresh token" }, 401);
    };
    expect((await apiFetch("/collections")).status).toBe(200);
    expect(window.localStorage.getItem(KEY)).toBe(token("new"));
  });

  it("takes turns where the browser offers locks", async () => {
    const request = vi.fn((_name: string, run: () => Promise<unknown>) => run());
    vi.stubGlobal("navigator", { locks: { request } });
    refresh = () => json({ access_token: token("new") });
    expect((await apiFetch("/collections")).status).toBe(200);
    expect(request).toHaveBeenCalledOnce();
  });

  it("signs out when the session really has ended", async () => {
    refresh = () => json({ detail: "Invalid refresh token" }, 401);
    expect((await apiFetch("/collections")).status).toBe(401);
    expect(getAccessToken()).toBeNull();
  });
});

describe("redirect after signing in", () => {
  it.each(["/collections", "/collections?view=all#top", "/profile/a%2Fb"])("follows %s", path => {
    expect(resolveRedirectPath(path)).toBe(path);
  });

  it.each([null, "", "collections", "https://evil.example", "//evil.example", "/\\evil.example",
    "/\t/evil.example", "/.//evil.example", "/x/..//evil.example", "javascript:alert(1)"])("ignores %j", path => {
    expect(resolveRedirectPath(path)).toBe("/dashboard");
  });
});

it("shows a date-only value as the same day everywhere", () => {
  expect(formatMetadataDate("en", "2024-01-31")).toBe("Jan 31, 2024");
  expect(formatMetadataDate("en", "unknown")).toBe("unknown");
});
