import { describe, expect, test } from "bun:test";
import type { SignedAuth } from "@/lib/booking/auth-message";
import { POLL_LIMIT_MS, prepareDemoWallet, PrepareDeps } from "./funding";

const AUTH: SignedAuth = {
  wallet: "demo",
  issuedAt: "2026-11-30T12:00:00.000Z",
  nonce: "00",
  signature: "c2ln",
};

const deps = (
  reply: { status: number; body: unknown },
  balances: number[] = [0],
): PrepareDeps & { posted: unknown[]; slept: number } => {
  const env = {
    posted: [] as unknown[],
    slept: 0,
    address: "Demo1111",
    signFund: async () => AUTH,
    post: async (body: unknown) => {
      env.posted.push(body);
      return reply;
    },
    balance: async () =>
      balances.length > 1 ? balances.shift()! : balances[0],
    sleep: async (ms: number) => {
      env.slept += ms;
    },
  };
  return env;
};

describe("preparing a demo wallet", () => {
  test("asks the route once and reports the funding transaction", async () => {
    const env = deps({
      status: 200,
      body: { status: "funded", signature: "5Uq", sol: 0.03, usdc: 500 },
    });
    expect(await prepareDemoWallet(env)).toEqual({
      ok: true,
      signature: "5Uq",
      fundedNow: true,
    });
    expect(env.posted).toEqual([{ address: "Demo1111", auth: AUTH }]);
  });

  test("a wallet that already holds SOL is not funded again", async () => {
    const env = deps({ status: 500, body: null }, [30_000_000]);
    expect(await prepareDemoWallet(env)).toEqual({
      ok: true,
      signature: null,
      fundedNow: false,
    });
    expect(env.posted).toHaveLength(0);
  });

  test("on 202 it polls the balance until the money lands", async () => {
    const env = deps(
      { status: 202, body: { status: "sent", signature: "5Uq" } },
      [0, 0, 0, 30_000_000],
    );
    expect(await prepareDemoWallet(env)).toEqual({
      ok: true,
      signature: "5Uq",
      fundedNow: true,
    });
    expect(env.slept).toBe(3 * 2_000);
  });

  test("on 202 it gives up after a minute with a safe-to-retry message", async () => {
    const env = deps({
      status: 202,
      body: { status: "sent", signature: "5Uq" },
    });
    const result = await prepareDemoWallet(env);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toContain("never pays twice");
    expect(env.slept).toBe(POLL_LIMIT_MS);
  });

  test("a funding already in flight is waited for, not repeated", async () => {
    const env = deps(
      {
        status: 409,
        body: {
          error:
            "This demo wallet is already being funded. Please wait a moment.",
        },
      },
      [0, 30_000_000],
    );
    expect(await prepareDemoWallet(env)).toMatchObject({ ok: true });
    expect(env.posted).toHaveLength(1);
  });

  test("shows the route's friendly refusals", async () => {
    const resting = await prepareDemoWallet(
      deps({
        status: 503,
        body: {
          error:
            "Demo wallets are resting right now. Message me on LinkedIn and I'll set you up.",
        },
      }),
    );
    expect(resting).toMatchObject({
      ok: false,
      error: {
        title: "Demo wallets are resting",
        message:
          "Demo wallets are resting right now. Message me on LinkedIn and I'll set you up.",
      },
    });

    const limited = await prepareDemoWallet(
      deps({
        status: 429,
        body: {
          error:
            "Today's demo wallets are all handed out. Please try again tomorrow.",
        },
      }),
    );
    expect(limited).toMatchObject({
      ok: false,
      error: {
        title: "No more demo wallets for now",
        message:
          "Today's demo wallets are all handed out. Please try again tomorrow.",
      },
    });

    const off = await prepareDemoWallet(deps({ status: 404, body: {} }));
    expect(off).toMatchObject({
      ok: false,
      error: { title: "Demo wallets aren't available right now" },
    });
  });

  test("a network failure is reported, not thrown", async () => {
    const env = deps({ status: 200, body: {} });
    env.balance = async () => {
      throw new TypeError("Failed to fetch");
    };
    const result = await prepareDemoWallet(env);
    expect(result).toMatchObject({
      ok: false,
      error: { title: "We couldn't reach the test network" },
    });
  });
});
