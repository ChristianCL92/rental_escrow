import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { NextRequest } from "next/server";
import { signAs } from "../test-fixtures";
import { handleFund } from "./handler";
import { fundingSetup } from "./test-fakes";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/demo-wallet/fund", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const signed = (env: ReturnType<typeof fundingSetup>, nonce: string) => {
  const demo = Keypair.generate();
  return {
    address: demo.publicKey.toBase58(),
    auth: signAs(
      demo,
      "fund",
      {},
      {
        issuedAt: new Date(env.clock.now).toISOString(),
        nonce,
      },
    ),
  };
};

describe("POST /api/demo-wallet/fund", () => {
  test("answers 404 while the route is switched off", async () => {
    const env = fundingSetup({ DEMO_WALLET_ENABLED: undefined });
    const response = await handleFund(post({}), env.deps);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
  });

  test("is off by default in production settings", async () => {
    const before = process.env.DEMO_WALLET_ENABLED;
    delete process.env.DEMO_WALLET_ENABLED;
    try {
      const response = await handleFund(post({}));
      expect(response.status).toBe(404);
    } finally {
      if (before !== undefined) process.env.DEMO_WALLET_ENABLED = before;
    }
  });

  test("funds a signed demo wallet and answers with the transaction", async () => {
    const env = fundingSetup();
    const response = await handleFund(
      post(signed(env, "a1a1a1a1a1a1a1a1")),
      env.deps,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "funded",
      sol: 0.03,
      usdc: 500,
    });
  });

  test("a body that is not JSON is a bad request", async () => {
    const env = fundingSetup();
    const response = await handleFund(post("{not json"), env.deps);
    expect(response.status).toBe(400);
  });

  test("counts per IP from the first x-forwarded-for entry", async () => {
    const env = fundingSetup();
    const from = (ip: string, n: number) =>
      handleFund(
        post(signed(env, `b${ip.length}${n}`.padEnd(16, "0")), {
          "x-forwarded-for": `${ip}, 10.0.0.1`,
        }),
        env.deps,
      );
    for (let i = 0; i < 3; i++) {
      expect((await from("203.0.113.9", i)).status).toBe(200);
    }
    expect((await from("203.0.113.9", 3)).status).toBe(429);
    // Same last hop, different client: its own budget.
    expect((await from("198.51.100.20", 4)).status).toBe(200);
  });

  test("an unexpected error is a plain 500 without details", async () => {
    const env = fundingSetup();
    env.deps.chain = () => {
      throw new Error("secret detail");
    };
    const response = await handleFund(
      post(signed(env, "c1c1c1c1c1c1c1c1")),
      env.deps,
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
