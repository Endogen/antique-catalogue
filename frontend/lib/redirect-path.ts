const DEFAULT_PATH = "/dashboard";
const BASE = "http://app.invalid";

/**
 * Where to go after signing in, from the `next` query parameter. Anyone can put
 * anything into a link, so only paths within this app are followed. The URL
 * parser decides, because browsers also read "/\host" and "/<tab>/host" as
 * another site.
 */
export const resolveRedirectPath = (raw: string | null): string => {
  if (!raw?.startsWith("/")) {
    return DEFAULT_PATH;
  }
  try {
    const url = new URL(raw, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === BASE && !path.startsWith("//") ? path : DEFAULT_PATH;
  } catch {
    return DEFAULT_PATH;
  }
};
