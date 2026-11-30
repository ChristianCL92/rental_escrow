import { describe, expect, test } from "bun:test";
import { DEMO_WALLET_ENABLED, isDemoWalletFlagOn } from "./flag";

describe("the NEXT_PUBLIC_DEMO_WALLET flag", () => {
  test("is off unless set to an on value", () => {
    for (const value of [undefined, "", "off", "false", "0", "no", "maybe"]) {
      expect(isDemoWalletFlagOn(value)).toBe(false);
    }
    for (const value of ["on", "ON", " true ", "1", "yes"]) {
      expect(isDemoWalletFlagOn(value)).toBe(true);
    }
  });

  test("is off when the variable is absent", () => {
    expect(process.env.NEXT_PUBLIC_DEMO_WALLET).toBeUndefined();
    expect(DEMO_WALLET_ENABLED).toBe(false);
  });
});
