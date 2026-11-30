import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

export const ratelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, "10 s"),
  prefix: "el-solar",
  // analytics: true, // Enable on paid tier for monitoring dashboard
});

export const marketingRatelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(4, "1 h"),
  prefix: "el-solar-marketing",
  // analytics: true, // Enable on paid tier for monitoring dashboard
});

// Demo wallet funding gives something away, so it gets its own tight burst
// limit before the route's per-IP and daily caps are even consulted.
export const demoWalletRatelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(5, "1 m"),
  prefix: "el-solar-demo-wallet",
});
