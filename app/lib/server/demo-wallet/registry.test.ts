import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { signAs } from "../test-fixtures";
import { fundDemoWallet } from "./funding-service";
import { createDemoWalletRegistry } from "./registry";
import { fundingSetup } from "./test-fakes";

describe("the demo wallet registry", () => {
  test("knows the addresses the funding route funded, and only those", async () => {
    const env = fundingSetup();
    const registry = createDemoWalletRegistry(env.store);
    const demo = Keypair.generate();
    const other = Keypair.generate();

    expect(await registry.isDemoWallet(demo.publicKey.toBase58())).toBe(false);
    const result = await fundDemoWallet(
      {
        body: {
          address: demo.publicKey.toBase58(),
          auth: signAs(
            demo,
            "fund",
            {},
            {
              issuedAt: new Date(env.clock.now).toISOString(),
              nonce: "00000000000000aa",
            },
          ),
        },
        ip: "203.0.113.7",
      },
      env.deps,
    );
    expect(result.status).toBe(200);

    expect(await registry.isDemoWallet(demo.publicKey.toBase58())).toBe(true);
    expect(await registry.isDemoWallet(other.publicKey.toBase58())).toBe(false);
  });

  test("passes a store failure on, so the booking service can refuse", async () => {
    const env = fundingSetup();
    env.store.failing = true;
    const registry = createDemoWalletRegistry(env.store);
    await expect(
      registry.isDemoWallet(Keypair.generate().publicKey.toBase58()),
    ).rejects.toThrow("store down");
  });
});
