import { describe, expect, test } from "bun:test";
import { DEMO_WALLET_ENABLED, isDemoWalletFlagOn } from "./flag";

describe("the NEXT_PUBLIC_DEMO_WALLET flag", () => {
  test("is on only for the documented value \"on\"", () => {
    expect(isDemoWalletFlagOn("on")).toBe(true);
    for (const value of [
      undefined,
      "",
      "off",
      "false",
      "0",
      "ON",
      " on ",
      "true",
      "1",
      "yes",
    ]) {
      expect(isDemoWalletFlagOn(value)).toBe(false);
    }
  });

  test("is off when the variable is absent", () => {
    expect(process.env.NEXT_PUBLIC_DEMO_WALLET).toBeUndefined();
    expect(DEMO_WALLET_ENABLED).toBe(false);
  });
});
