import { utils } from "@coral-xyz/anchor";
import { Keypair } from "@solana/web3.js";

/**
 * The demo wallet's key, kept in this browser's localStorage and nowhere
 * else. It holds devnet test money only, which is why plain localStorage is
 * acceptable here. Every access is guarded: a browser that blocks storage
 * (some private windows, disabled site data) gets a clear "unavailable"
 * error instead of a crash.
 */

/** Versioned, so a future format never misreads an old record. */
export const DEMO_WALLET_STORAGE_KEY = "el-solar:demo-wallet:v1";

export interface StoredDemoWallet {
  /** The 64-byte secret key, base58. */
  secretKey: string;
  network: "devnet";
  /** ISO 8601 time the key was created. */
  createdAt: string;
  /** The funding transaction, once the funding route filled the wallet. */
  fundedSignature?: string;
}

export const STORAGE_UNAVAILABLE = "Demo wallet unavailable in this browser";

/** This browser cannot keep a demo wallet (storage blocked or full). */
export class DemoWalletStorageError extends Error {
  constructor(cause?: unknown) {
    super(STORAGE_UNAVAILABLE, { cause });
    this.name = "DemoWalletStorageError";
  }
}

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface DemoWalletStore {
  /** The stored wallet, or null when there is none or it is unreadable. */
  read(): StoredDemoWallet | null;
  write(wallet: StoredDemoWallet): void;
  clear(): void;
}

const isRecord = (value: unknown): value is StoredDemoWallet => {
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.secretKey === "string" &&
    record.network === "devnet" &&
    typeof record.createdAt === "string" &&
    (record.fundedSignature === undefined ||
      typeof record.fundedSignature === "string")
  );
};

/** The keypair of a stored wallet, or null when the key is not valid. */
export const keypairOf = (wallet: StoredDemoWallet): Keypair | null => {
  try {
    return Keypair.fromSecretKey(utils.bytes.bs58.decode(wallet.secretKey));
  } catch {
    return null;
  }
};

/** A new record for a freshly generated key. */
export const newStoredWallet = (
  keypair: Keypair,
  now: Date,
): StoredDemoWallet => ({
  secretKey: utils.bytes.bs58.encode(keypair.secretKey),
  network: "devnet",
  createdAt: now.toISOString(),
});

/**
 * The store over `getStorage()`. Reading the `localStorage` property itself
 * can throw, so it is read inside the guard on every call. Every method
 * throws DemoWalletStorageError when storage is blocked.
 */
export const createDemoWalletStore = (
  getStorage: () => StorageLike = () => window.localStorage,
): DemoWalletStore => {
  const guarded = <T>(run: (storage: StorageLike) => T): T => {
    try {
      return run(getStorage());
    } catch (error) {
      throw new DemoWalletStorageError(error);
    }
  };
  return {
    read: () => {
      const raw = guarded((storage) =>
        storage.getItem(DEMO_WALLET_STORAGE_KEY),
      );
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        return isRecord(parsed) && keypairOf(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    write: (wallet) =>
      guarded((storage) =>
        storage.setItem(DEMO_WALLET_STORAGE_KEY, JSON.stringify(wallet)),
      ),
    clear: () =>
      guarded((storage) => storage.removeItem(DEMO_WALLET_STORAGE_KEY)),
  };
};

/** Whether a stored demo wallet exists; false when storage is blocked. */
export const hasStoredWallet = (store: DemoWalletStore): boolean => {
  try {
    return store.read() !== null;
  } catch {
    return false;
  }
};
