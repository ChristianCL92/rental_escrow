import type { FundingStore } from "./store";

/**
 * Which addresses are demo wallets: those the funding route handled. The
 * booking service asks it before holding a stay longer or further ahead
 * than a demo wallet may book.
 */
export interface DemoWalletRegistry {
  /** Throws when the record store cannot be reached. */
  isDemoWallet(address: string): Promise<boolean>;
}

/** The funding route's record for an address, kept for a year. */
export const fundingRecordKey = (address: string) => `fund:${address}`;

export const createDemoWalletRegistry = (
  store: FundingStore,
): DemoWalletRegistry => ({
  isDemoWallet: async (address) =>
    (await store.get(fundingRecordKey(address))) !== null,
});
