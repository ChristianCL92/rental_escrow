import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import {
  createDemoWalletStore,
  DEMO_WALLET_STORAGE_KEY,
  DemoWalletStorageError,
  hasStoredWallet,
  keypairOf,
  newStoredWallet,
  STORAGE_UNAVAILABLE,
  StorageLike,
} from "./storage";

const memoryStorage = () => {
  const items = new Map<string, string>();
  const storage: StorageLike & { items: Map<string, string> } = {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
  return storage;
};

const blocked = (): StorageLike => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

const NOW = new Date("2026-11-30T12:00:00.000Z");

describe("the demo wallet store", () => {
  test("keeps a key under the versioned key and gives the same key back", () => {
    const storage = memoryStorage();
    const store = createDemoWalletStore(() => storage);
    const keypair = Keypair.generate();
    store.write(newStoredWallet(keypair, NOW));

    const raw = JSON.parse(storage.items.get(DEMO_WALLET_STORAGE_KEY)!);
    expect(raw).toMatchObject({
      network: "devnet",
      createdAt: "2026-11-30T12:00:00.000Z",
    });
    expect(raw.fundedSignature).toBeUndefined();

    const read = store.read();
    expect(read && keypairOf(read)?.publicKey.equals(keypair.publicKey)).toBe(
      true,
    );
  });

  test("an empty store reads as no wallet", () => {
    const store = createDemoWalletStore(memoryStorage);
    expect(store.read()).toBeNull();
    expect(hasStoredWallet(store)).toBe(false);
  });

  test("garbage, another network or a broken key read as no wallet", () => {
    const storage = memoryStorage();
    const store = createDemoWalletStore(() => storage);
    const good = newStoredWallet(Keypair.generate(), NOW);
    for (const value of [
      "not json",
      JSON.stringify({ ...good, network: "mainnet-beta" }),
      JSON.stringify({ ...good, secretKey: "1111" }),
      JSON.stringify({ ...good, fundedSignature: 42 }),
      JSON.stringify(null),
    ]) {
      storage.items.set(DEMO_WALLET_STORAGE_KEY, value);
      expect(store.read()).toBeNull();
    }
  });

  test("forgetting removes the key", () => {
    const storage = memoryStorage();
    const store = createDemoWalletStore(() => storage);
    store.write(newStoredWallet(Keypair.generate(), NOW));
    store.clear();
    expect(storage.items.size).toBe(0);
  });

  test("blocked storage throws a clear error on every access, never a crash", () => {
    const store = createDemoWalletStore(blocked);
    const wallet = newStoredWallet(Keypair.generate(), NOW);
    for (const access of [
      () => store.read(),
      () => store.write(wallet),
      () => store.clear(),
    ]) {
      expect(access).toThrow(DemoWalletStorageError);
      expect(access).toThrow(STORAGE_UNAVAILABLE);
    }
    expect(hasStoredWallet(store)).toBe(false);
  });

  test("a full or refusing storage throws the same clear error", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
    const store = createDemoWalletStore(() => storage);
    expect(() => store.write(newStoredWallet(Keypair.generate(), NOW))).toThrow(
      DemoWalletStorageError,
    );
  });
});
