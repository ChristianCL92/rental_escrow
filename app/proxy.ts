import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "./lib/client-ip";
import {
  demoWalletRatelimit,
  marketingRatelimit,
  ratelimit,
} from "./lib/ratelimit";

export const config = {
  matcher: "/api/:path*",
};

export async function proxy(req: NextRequest) {
  const ip = clientIp(req.headers);

  // Marketing generation and demo wallet funding are metered separately and
  // do not also draw on the booking budget, so a burst of either cannot lock
  // a guest out of checking availability.
  const { pathname } = req.nextUrl;
  const limiter = pathname.startsWith("/api/marketing")
    ? marketingRatelimit
    : pathname.startsWith("/api/demo-wallet")
      ? demoWalletRatelimit
      : ratelimit;

  let result;
  try {
    result = await limiter.limit(ip);
  } catch (error) {
    // Fail open. An Upstash outage taking down bookings would be worse than
    // the traffic an outage lets through, the marketing route still has the
    // provider spend cap behind it, and demo wallet funding refuses on its
    // own without Upstash.
    console.error("rate limit check failed, allowing request:", error);
    return NextResponse.next();
  }

  const { success, limit, remaining, reset } = result;

  if (!success) {
    return NextResponse.json(
      { text: "Too many requests" },
      {
        status: 429,
        headers: {
          "X-RateLimit-Limit": limit.toString(),
          "X-RateLimit-Remaining": remaining.toString(),
          "X-RateLimit-Reset": reset.toString(),
        },
      },
    );
  }

  const response = NextResponse.next();
  response.headers.set("X-RateLimit-Limit", limit.toString());
  response.headers.set("X-RateLimit-Remaining", remaining.toString());
  response.headers.set("X-RateLimit-Reset", reset.toString());

  return response;
}
