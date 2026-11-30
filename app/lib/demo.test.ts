import { describe, expect, it } from "bun:test";
import { isDemoWalletFlagOn } from "./demo";

describe("isDemoWalletFlagOn", () => {
  it("is off when the variable is absent or empty", () => {
    expect(isDemoWalletFlagOn(undefined)).toBe(false);
    expect(isDemoWalletFlagOn("")).toBe(false);
  });

  it("is on only for true", () => {
    expect(isDemoWalletFlagOn("true")).toBe(true);
    expect(isDemoWalletFlagOn(" TRUE ")).toBe(true);
  });

  it("stays off for anything else, so a typo never shows the demo wallet", () => {
    for (const value of ["false", "0", "1", "yes", "on", "off"]) {
      expect(isDemoWalletFlagOn(value)).toBe(false);
    }
  });
});
