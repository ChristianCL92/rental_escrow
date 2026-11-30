import { describe, expect, spyOn, test } from "bun:test";
import { utils } from "@coral-xyz/anchor";
import { Keypair } from "@solana/web3.js";
import {
  DEMO_DAILY_CAP,
  DEMO_PER_IP_DAILY,
  DEMO_SOL_LAMPORTS,
  DEMO_USDC_UNITS,
  parseFunderKey,
  readFundingConfig,
} from "./config";

describe("the funding wallet's key", () => {
  const funder = Keypair.generate();
  const list = JSON.stringify(Array.from(funder.secretKey));

  test("reads the solana-keygen JSON list pasted into Vercel", () => {
    expect(parseFunderKey(list)?.publicKey.equals(funder.publicKey)).toBe(true);
    // As pasted, with spaces and a trailing newline.
    const spaced = `${list.replaceAll(",", ", ")}\n`;
    expect(parseFunderKey(spaced)?.publicKey.equals(funder.publicKey)).toBe(
      true,
    );
  });

  test("is null for anything else, without echoing the value", () => {
    const logged = [spyOn(console, "error"), spyOn(console, "log")];
    const tampered = Array.from(funder.secretKey);
    tampered[40] ^= 1; // the public half no longer matches the secret
    for (const value of [
      undefined,
      "",
      "   ",
      "[1,2,3]",
      JSON.stringify(Array.from(funder.secretKey.slice(0, 32))),
      JSON.stringify([...Array.from(funder.secretKey).slice(1), 256]),
      JSON.stringify([...Array.from(funder.secretKey).slice(1), 1.5]),
      JSON.stringify(tampered),
      "[not json",
      "0OIl",
      utils.bytes.bs58.encode(funder.secretKey),
      utils.bytes.bs58.encode(funder.secretKey.slice(0, 32)),
    ]) {
      expect(parseFunderKey(value)).toBeNull();
    }
    for (const spy of logged) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

describe("funding settings", () => {
  test("the agreed amounts and caps are the defaults", () => {
    const config = readFundingConfig({});
    expect(config.solLamports).toBe(DEMO_SOL_LAMPORTS);
    expect(DEMO_SOL_LAMPORTS).toBe(30_000_000); // 0.03 SOL
    expect(config.usdcUnits).toBe(DEMO_USDC_UNITS);
    expect(DEMO_USDC_UNITS).toBe(BigInt(500_000_000)); // 500 test USDC
    expect(config.usdcDecimals).toBe(6);
    expect(config.perIpDaily).toBe(DEMO_PER_IP_DAILY);
    expect(DEMO_PER_IP_DAILY).toBe(3);
    expect(config.dailyCap).toBe(DEMO_DAILY_CAP);
    expect(DEMO_DAILY_CAP).toBe(50);
  });

  test("the route is off unless DEMO_WALLET_ENABLED says on", () => {
    for (const value of ["true", "1", "on", "yes", " TRUE "]) {
      expect(readFundingConfig({ DEMO_WALLET_ENABLED: value }).enabled).toBe(
        true,
      );
    }
    for (const value of [undefined, "", "false", "0", "off", "enabled"]) {
      expect(readFundingConfig({ DEMO_WALLET_ENABLED: value }).enabled).toBe(
        false,
      );
    }
  });

  test("the mint is the one the app books with", () => {
    const mint = Keypair.generate().publicKey.toBase58();
    expect(
      readFundingConfig({ NEXT_PUBLIC_USDC_MINT_ADDRESS: mint }).mint,
    ).toBe(mint);
    expect(readFundingConfig({}).mint).toBeUndefined();
  });
});
