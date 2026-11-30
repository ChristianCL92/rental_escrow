/**
 * The caller's IP for rate limits: the first `x-forwarded-for` entry, which
 * Vercel's edge sets. Without a trusted proxy in front the header is
 * client-supplied, so the limits it keys are only as strong as that proxy.
 */
export const clientIp = (headers: Headers): string =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
