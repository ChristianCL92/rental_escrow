import { Redis } from "@upstash/redis";

/**
 * Server state for funding demo wallets: one record per funded address and
 * the per-IP and daily counters. Kept in the Upstash Redis the rate limiter
 * already uses. Every call throws when Upstash cannot be reached, and the
 * funding service refuses to send anything in that case.
 */
export interface FundingStore {
  get(key: string): Promise<string | null>;
  /** Sets `key` unless it exists; false when it already did. */
  claim(key: string, value: string, ttlMs: number): Promise<boolean>;
  put(key: string, value: string, ttlMs: number): Promise<void>;
  remove(key: string): Promise<void>;
  /** Removes `key` only while it still holds `expected`, in one step. */
  removeIf(key: string, expected: string): Promise<void>;
  /**
   * Adds `delta` to a counter and returns the new value. A new counter
   * expires `ttlMs` after its first count.
   */
  add(key: string, delta: number, ttlMs: number): Promise<number>;
}

const PREFIX = "el-solar:demo-wallet:";

/** INCRBY plus an expiry on first use, in one atomic step. */
const ADD = `
local count = redis.call("INCRBY", KEYS[1], ARGV[1])
if redis.call("PTTL", KEYS[1]) < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return count
`;

/** DEL only while the value is unchanged, in one atomic step. */
const REMOVE_IF = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

export const createUpstashFundingStore = (): FundingStore => {
  const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    automaticDeserialization: false,
  });
  return {
    get: (key) => redis.get<string>(PREFIX + key),
    claim: async (key, value, ttlMs) =>
      (await redis.set(PREFIX + key, value, { nx: true, px: ttlMs })) === "OK",
    put: async (key, value, ttlMs) => {
      await redis.set(PREFIX + key, value, { px: ttlMs });
    },
    remove: async (key) => {
      await redis.del(PREFIX + key);
    },
    removeIf: async (key, expected) => {
      await redis.eval(REMOVE_IF, [PREFIX + key], [expected]);
    },
    add: async (key, delta, ttlMs) =>
      Number(
        await redis.eval(ADD, [PREFIX + key], [String(delta), String(ttlMs)]),
      ),
  };
};
