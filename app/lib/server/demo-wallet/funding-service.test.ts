import { describe, expect, test } from "bun:test";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import { Keypair, SystemInstruction } from "@solana/web3.js";
import { signAs } from "../test-fixtures";
import { MAINNET_USDC_MINT } from "./config";
import {
  DAILY_CAP_REACHED,
  fundDemoWallet,
  FUNDING_FAILED,
  FUNDING_MEMO,
  IN_PROGRESS,
  ipLimitReached,
  NOT_FOUND,
  NOT_FRESH,
  RESTING,
  UNAVAILABLE,
} from "./funding-service";
import { fundingSetup, TEST_MINT } from "./test-fakes";

type Env = ReturnType<typeof fundingSetup>;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const IP = "203.0.113.7";

let nonceCounter = 0;
const fresh = (env: Env) => ({
  issuedAt: new Date(env.clock.now).toISOString(),
  nonce: (++nonceCounter).toString(16).padStart(16, "0"),
});

/** The demo key's signed "fund" request for its own address. */
const request = (env: Env, demo: Keypair, ip = IP) => ({
  body: {
    address: demo.publicKey.toBase58(),
    auth: signAs(demo, "fund", {}, fresh(env)),
  },
  ip,
});

const fund = (env: Env, demo = Keypair.generate(), ip = IP) =>
  fundDemoWallet(request(env, demo, ip), env.deps);

const FUNDED = { status: "funded", sol: 0.03, usdc: 500 };

/** Takes back what the fake chain applied when a transaction was sent. */
const unland = (env: Env, demo: Keypair) => {
  env.chain.accounts.delete(demo.publicKey.toBase58());
  env.chain.accounts.delete(
    getAssociatedTokenAddressSync(TEST_MINT, demo.publicKey).toBase58(),
  );
};

describe("funding a demo wallet (POST /api/demo-wallet/fund)", () => {
  test("a fresh, signed demo wallet gets 0.03 SOL and 500 test USDC in one transaction", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const result = await fund(env, demo);

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject(FUNDED);
    expect(env.chain.sent).toHaveLength(1);
    const [tx] = env.chain.sent;
    const funder = env.funder.publicKey;
    const wallet = demo.publicKey;
    const walletUsdc = getAssociatedTokenAddressSync(TEST_MINT, wallet);

    // The funding wallet pays and is the only signer.
    expect(tx.feePayer?.equals(funder)).toBe(true);
    expect(tx.signatures.map((s) => s.publicKey.toBase58())).toEqual([
      funder.toBase58(),
    ]);
    expect(tx.verifySignatures()).toBe(true);
    expect((result.body as { signature: string }).signature).toBeString();

    const [sol, account, usdc, memo] = tx.instructions;
    expect(tx.instructions).toHaveLength(4);
    expect(SystemInstruction.decodeTransfer(sol)).toEqual({
      fromPubkey: funder,
      toPubkey: wallet,
      lamports: BigInt(30_000_000),
    });

    expect(account.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true);
    expect([...account.data]).toEqual([1]); // CreateIdempotent
    expect(account.keys.slice(0, 4).map((k) => k.pubkey.toBase58())).toEqual(
      [funder, walletUsdc, wallet, TEST_MINT].map((k) => k.toBase58()),
    );

    const transfer = decodeTransferCheckedInstruction(usdc);
    expect(transfer.data.amount).toBe(BigInt(500_000_000));
    expect(transfer.data.decimals).toBe(6);
    expect(
      transfer.keys.source.pubkey.equals(
        getAssociatedTokenAddressSync(TEST_MINT, funder),
      ),
    ).toBe(true);
    expect(transfer.keys.mint.pubkey.equals(TEST_MINT)).toBe(true);
    expect(transfer.keys.destination.pubkey.equals(walletUsdc)).toBe(true);
    expect(transfer.keys.owner.pubkey.equals(funder)).toBe(true);

    expect(Buffer.from(memo.data).toString()).toBe(FUNDING_MEMO);
    expect(memo.keys).toEqual([]);
  });

  test("a repeat request returns the stored result and never funds twice", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const first = await fund(env, demo);
    const again = await fund(env, demo);
    expect(again).toEqual(first);

    // Even the very same request, replayed, only reads the stored result.
    const sameRequest = request(env, demo);
    await fundDemoWallet(sameRequest, env.deps);
    expect(await fundDemoWallet(sameRequest, env.deps)).toEqual(first);

    expect(env.chain.sent).toHaveLength(1);
  });

  test("a double click sends one transaction", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const results = await Promise.all([fund(env, demo), fund(env, demo)]);
    expect(env.chain.sent).toHaveLength(1);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body).toEqual({
      error: IN_PROGRESS,
    });
  });
});

describe("refusing mainnet and a switched-off route", () => {
  const refused = async (env: Env) => {
    const result = await fund(env);
    expect(result).toEqual({ status: 404, body: { error: NOT_FOUND } });
    expect(env.chain.sent).toHaveLength(0);
  };

  test("is hidden unless DEMO_WALLET_ENABLED is set", async () => {
    for (const DEMO_WALLET_ENABLED of [undefined, "", "false", "0", "off"]) {
      const env = fundingSetup({ DEMO_WALLET_ENABLED });
      await refused(env);
      expect(env.chain.calls).toEqual([]);
    }
  });

  test("is hidden when the app is not on devnet", async () => {
    const env = fundingSetup();
    env.deps.config = {
      ...env.deps.config,
      network: WalletAdapterNetwork.Mainnet,
    };
    await refused(env);
    expect(env.chain.calls).toEqual([]);
  });

  test("never sends real USDC, and needs a mint", async () => {
    for (const mint of [MAINNET_USDC_MINT, "", "not-a-mint"]) {
      const env = fundingSetup({ NEXT_PUBLIC_USDC_MINT_ADDRESS: mint });
      await refused(env);
      expect(env.chain.calls).toEqual([]);
    }
  });

  test("refuses an RPC whose genesis hash is not devnet's", async () => {
    const env = fundingSetup();
    // Mainnet's genesis hash.
    env.chain.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
    await refused(env);
  });

  test("answers 503 when the RPC cannot say which cluster it is", async () => {
    const env = fundingSetup();
    env.chain.failing = true;
    expect(await fund(env)).toEqual({
      status: 503,
      body: { error: UNAVAILABLE },
    });
  });

  test("rests when the funding wallet's key is missing or invalid", async () => {
    const env = fundingSetup();
    env.deps.funder = () => null;
    expect(await fund(env)).toEqual({ status: 503, body: { error: RESTING } });
    expect(env.chain.calls).toEqual([]);
  });
});

describe("the demo key's signature", () => {
  test("needs a valid wallet address", async () => {
    const env = fundingSetup();
    for (const address of [undefined, "", "abc", 42]) {
      const result = await fundDemoWallet(
        { body: { address }, ip: IP },
        env.deps,
      );
      expect(result.status).toBe(400);
    }
    expect(env.chain.sent).toHaveLength(0);
  });

  test("an unsigned request is refused", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const result = await fundDemoWallet(
      { body: { address: demo.publicKey.toBase58() }, ip: IP },
      env.deps,
    );
    expect(result.status).toBe(401);
    expect(env.chain.sent).toHaveLength(0);
  });

  test("must come from the address being funded", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const other = Keypair.generate();
    // Another key's own valid signature, sent for the demo address.
    const result = await fundDemoWallet(
      {
        body: {
          address: demo.publicKey.toBase58(),
          auth: signAs(other, "fund", {}, fresh(env)),
        },
        ip: IP,
      },
      env.deps,
    );
    expect(result).toEqual({
      status: 401,
      body: { error: "The signature does not match this request." },
    });
    // Another key claiming to be the demo key.
    const forged = await fundDemoWallet(
      {
        body: {
          address: demo.publicKey.toBase58(),
          auth: signAs(
            other,
            "fund",
            {},
            {
              ...fresh(env),
              wallet: demo.publicKey.toBase58(),
            },
          ),
        },
        ip: IP,
      },
      env.deps,
    );
    expect(forged.status).toBe(401);
    expect(env.chain.sent).toHaveLength(0);
  });

  test("a signature for another action does not fund", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const result = await fundDemoWallet(
      {
        body: {
          address: demo.publicKey.toBase58(),
          auth: signAs(demo, "view", {}, fresh(env)),
        },
        ip: IP,
      },
      env.deps,
    );
    expect(result.status).toBe(401);
    expect(env.chain.sent).toHaveLength(0);
  });

  test("an expired signature is refused", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const signed = request(env, demo);
    env.clock.advance(5 * MINUTE_MS + 1);
    expect((await fundDemoWallet(signed, env.deps)).status).toBe(401);
  });

  test("a signature is used up even when the request is refused later", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    env.chain.setLamports(demo.publicKey, 1); // not fresh
    const signed = request(env, demo);
    expect((await fundDemoWallet(signed, env.deps)).status).toBe(409);
    env.chain.accounts.delete(demo.publicKey.toBase58());
    expect(await fundDemoWallet(signed, env.deps)).toEqual({
      status: 401,
      body: { error: "This signature was already used. Please sign again." },
    });
  });
});

describe("limits", () => {
  test("three new demo wallets per IP per 24 hours", async () => {
    const env = fundingSetup();
    for (let i = 0; i < 3; i++) expect((await fund(env)).status).toBe(200);
    expect(await fund(env)).toEqual({
      status: 429,
      body: { error: ipLimitReached(3) },
    });
    expect(env.chain.sent).toHaveLength(3);

    // Another connection is not affected.
    expect((await fund(env, Keypair.generate(), "198.51.100.1")).status).toBe(
      200,
    );
    // A day later the first connection may try again.
    env.clock.advance(DAY_MS);
    expect((await fund(env)).status).toBe(200);
  });

  test("fifty new demo wallets per UTC day across everyone", async () => {
    const env = fundingSetup();
    for (let i = 0; i < 50; i++) {
      const result = await fund(env, Keypair.generate(), `10.0.0.${i}`);
      expect(result.status).toBe(200);
    }
    expect(await fund(env, Keypair.generate(), "10.0.1.1")).toEqual({
      status: 429,
      body: { error: DAILY_CAP_REACHED },
    });
    expect(env.chain.sent).toHaveLength(50);

    // The cap resets at the start of the next UTC day (NOW is midday).
    env.clock.advance(12 * 60 * MINUTE_MS);
    expect((await fund(env, Keypair.generate(), "10.0.1.1")).status).toBe(200);
  });

  test("a connection over its limit does not use up the daily cap", async () => {
    const env = fundingSetup();
    for (let i = 0; i < 3; i++) await fund(env);
    for (let i = 0; i < 5; i++) expect((await fund(env)).status).toBe(429);
    const today = [...env.store.entries].find(([key]) =>
      key.startsWith("day:"),
    );
    expect(today?.[1].value).toBe("3");
  });

  test("a refused request does not count against the limits", async () => {
    const env = fundingSetup();
    for (let i = 0; i < 4; i++) {
      const demo = Keypair.generate();
      env.chain.setLamports(demo.publicKey, 1);
      expect((await fund(env, demo)).status).toBe(409);
    }
    for (let i = 0; i < 3; i++) expect((await fund(env)).status).toBe(200);
  });

  test("fails closed: without Upstash nothing is sent", async () => {
    const env = fundingSetup();
    env.store.failing = true;
    expect(await fund(env)).toEqual({
      status: 503,
      body: { error: UNAVAILABLE },
    });

    const signatures = fundingSetup();
    signatures.authStore.failing = true;
    expect((await fund(signatures)).status).toBe(503);

    expect(env.chain.sent).toHaveLength(0);
    expect(signatures.chain.sent).toHaveLength(0);
  });

  test("fails closed when Upstash drops out between the checks", async () => {
    const env = fundingSetup();
    // The record read works, the first count does not.
    const add = env.store.add;
    env.store.add = async () => {
      throw new Error("store down");
    };
    expect((await fund(env)).status).toBe(503);
    env.store.add = add;
    expect(env.chain.sent).toHaveLength(0);
  });
});

describe("only a fresh address", () => {
  test("an address that already holds SOL is refused", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    env.chain.setLamports(demo.publicKey, 5_000);
    expect(await fund(env, demo)).toEqual({
      status: 409,
      body: { error: NOT_FRESH },
    });
    expect(env.chain.sent).toHaveLength(0);
  });

  test("an address that already has a test USDC account is refused", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    env.chain.setTokens(demo.publicKey, BigInt(0));
    expect((await fund(env, demo)).status).toBe(409);
    expect(env.chain.sent).toHaveLength(0);
  });

  test("the funding wallet itself is never a demo wallet", async () => {
    const env = fundingSetup();
    expect((await fund(env, env.funder)).status).toBe(409);
  });
});

describe("the funding wallet", () => {
  test("rests when it has too little SOL for one more demo wallet", async () => {
    const env = fundingSetup();
    // 0.03 SOL, the new test USDC account's rent, one fee and its own rent
    // minimum, minus one lamport.
    const needed = 30_000_000 + 2_039_280 + 5_000 + 890_880;
    env.chain.setLamports(env.funder.publicKey, needed - 1);
    const demo = Keypair.generate();
    expect(await fund(env, demo)).toEqual({
      status: 503,
      body: { error: RESTING },
    });
    expect(env.chain.sent).toHaveLength(0);

    // Topped up, the same demo wallet is funded on its next try.
    env.chain.setLamports(env.funder.publicKey, needed);
    expect((await fund(env, demo)).status).toBe(200);
  });

  test("rests when it has less than 500 test USDC", async () => {
    const env = fundingSetup();
    env.chain.setTokens(env.funder.publicKey, BigInt(499_999_999));
    expect((await fund(env)).status).toBe(503);
    env.chain.accounts.delete(
      getAssociatedTokenAddressSync(TEST_MINT, env.funder.publicKey).toBase58(),
    );
    expect((await fund(env)).status).toBe(503);
    expect(env.chain.sent).toHaveLength(0);
  });

  test("a resting refusal does not use up the limits", async () => {
    const env = fundingSetup();
    env.chain.setLamports(env.funder.publicKey, 0);
    for (let i = 0; i < 5; i++) expect((await fund(env)).status).toBe(503);
    env.chain.setLamports(env.funder.publicKey, 5_000_000_000);
    for (let i = 0; i < 3; i++) expect((await fund(env)).status).toBe(200);
  });
});

describe("sending and confirming", () => {
  test("a slow confirmation answers 202 with the signature, and a retry sees it land", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "timeout";
    const demo = Keypair.generate();
    const first = await fund(env, demo);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ ...FUNDED, status: "sent" });
    const { signature } = first.body as { signature: string };

    env.chain.later = "unknown";
    expect((await fund(env, demo)).status).toBe(202);

    env.chain.later = "confirmed";
    expect(await fund(env, demo)).toEqual({
      status: 200,
      body: { ...FUNDED, signature },
    });
    // Recorded as funded now: later repeats no longer look it up.
    env.chain.later = "unknown";
    expect((await fund(env, demo)).status).toBe(200);
    expect(env.chain.calls.filter((call) => call === "status")).toHaveLength(2);
    expect(env.chain.sent).toHaveLength(1);
  });

  test("a sent transaction that later failed on chain gives the address back", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "timeout";
    const demo = Keypair.generate();
    expect((await fund(env, demo)).status).toBe(202);
    // It landed with an error, so nothing moved.
    unland(env, demo);

    env.chain.later = "failed";
    expect(await fund(env, demo)).toEqual({
      status: 502,
      body: { error: FUNDING_FAILED },
    });
    env.chain.confirmation = "confirmed";
    expect(await fund(env, demo)).toMatchObject({ status: 200, body: FUNDED });
    expect(env.chain.sent).toHaveLength(2);
  });

  test("a sent transaction that never landed gives the address back once its blockhash expired", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "timeout";
    const demo = Keypair.generate();
    expect((await fund(env, demo)).status).toBe(202);
    // The RPC dropped it.
    unland(env, demo);
    env.chain.later = "unknown";

    // Until its last valid block height it may still land.
    env.chain.height = 1_000;
    expect((await fund(env, demo)).status).toBe(202);
    expect(env.chain.sent).toHaveLength(1);

    env.chain.height = 1_001;
    expect(await fund(env, demo)).toEqual({
      status: 503,
      body: { error: UNAVAILABLE },
    });
    env.chain.confirmation = "confirmed";
    expect(await fund(env, demo)).toMatchObject({ status: 200, body: FUNDED });
    expect(env.chain.sent).toHaveLength(2);
  });

  test("a repeat whose record was replaced meanwhile leaves the newer claim alone", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "timeout";
    const demo = Keypair.generate();
    expect((await fund(env, demo)).status).toBe(202);
    unland(env, demo);
    env.chain.later = "unknown";
    env.chain.height = 1_001;

    // While this repeat looks the transaction up, another one gives the
    // address back and a retry claims it to send a new transaction.
    const key = `fund:${demo.publicKey.toBase58()}`;
    const status = env.chain.status;
    env.chain.status = async () => {
      env.store.entries.delete(key);
      await env.store.claim(
        key,
        JSON.stringify({ status: "pending" }),
        3 * MINUTE_MS,
      );
      return status();
    };
    expect((await fund(env, demo)).status).toBe(503);
    env.chain.status = status;

    expect(await fund(env, demo)).toEqual({
      status: 409,
      body: { error: IN_PROGRESS },
    });
    expect(env.chain.sent).toHaveLength(1);
  });

  test("a first request that fails after a repeat already gave the address back leaves the newer claim alone", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "failed";
    env.chain.later = "failed";
    const demo = Keypair.generate();
    const key = `fund:${demo.publicKey.toBase58()}`;

    // While the first request waits for confirmation, a repeat sees the
    // failure and gives the address back, and a retry claims it.
    const confirm = env.chain.confirm;
    env.chain.confirm = async () => {
      env.chain.confirm = confirm;
      expect(await fund(env, demo)).toEqual({
        status: 502,
        body: { error: FUNDING_FAILED },
      });
      expect(
        await env.store.claim(
          key,
          JSON.stringify({ status: "pending" }),
          3 * MINUTE_MS,
        ),
      ).toBe(true);
      return confirm();
    };
    expect((await fund(env, demo)).status).toBe(502);

    expect(await fund(env, demo)).toEqual({
      status: 409,
      body: { error: IN_PROGRESS },
    });
    expect(env.chain.sent).toHaveLength(1);
  });

  test("an error while confirming still answers 202: it was sent", async () => {
    const env = fundingSetup();
    env.chain.confirmation = new Error("websocket closed");
    const result = await fund(env);
    expect(result.status).toBe(202);
    expect(result.body).toMatchObject({ status: "sent" });
  });

  test("a transaction that failed on chain may be retried", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "failed";
    const demo = Keypair.generate();
    expect((await fund(env, demo)).status).toBe(502);
    env.chain.confirmation = "confirmed";
    expect((await fund(env, demo)).status).toBe(200);
    expect(env.chain.sent).toHaveLength(2);
  });

  test("a transaction whose blockhash expired may be retried", async () => {
    const env = fundingSetup();
    env.chain.confirmation = "expired";
    const demo = Keypair.generate();
    expect((await fund(env, demo)).status).toBe(503);
    env.chain.confirmation = "confirmed";
    expect((await fund(env, demo)).status).toBe(200);
  });

  test("after a failed send the address waits until that transaction can no longer land", async () => {
    const env = fundingSetup();
    env.chain.sendFails = true;
    const demo = Keypair.generate();
    expect(await fund(env, demo)).toEqual({
      status: 503,
      body: { error: UNAVAILABLE },
    });
    env.chain.sendFails = false;
    expect(await fund(env, demo)).toEqual({
      status: 409,
      body: { error: IN_PROGRESS },
    });
    env.clock.advance(3 * MINUTE_MS);
    expect((await fund(env, demo)).status).toBe(200);
    expect(env.chain.sent).toHaveLength(1);
  });

  test("an RPC outage before sending gives the address back", async () => {
    const env = fundingSetup();
    const demo = Keypair.generate();
    const latest = env.chain.latestBlockhash;
    env.chain.latestBlockhash = async () => {
      throw new Error("RPC unavailable");
    };
    expect((await fund(env, demo)).status).toBe(503);
    env.chain.latestBlockhash = latest;
    expect((await fund(env, demo)).status).toBe(200);
  });
});
