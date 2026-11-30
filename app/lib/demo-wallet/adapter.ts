import { ed25519 } from "@noble/curves/ed25519";
import {
  BaseMessageSignerWalletAdapter,
  WalletConnectionError,
  WalletError,
  WalletName,
  WalletNotConnectedError,
  WalletReadyState,
  WalletSignMessageError,
  WalletSignTransactionError,
} from "@solana/wallet-adapter-base";
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionVersion,
  VersionedTransaction,
} from "@solana/web3.js";
import { DEVNET_GENESIS_HASH } from "@/lib/solana/network";
import type { ApprovalRequest } from "./approvals";
import {
  classifyTransaction,
  maySignMessage,
  ONLY_EL_SOLAR_MESSAGES,
} from "./policy";
import {
  DemoWalletStorageError,
  DemoWalletStore,
  hasStoredWallet,
  keypairOf,
  newStoredWallet,
  StoredDemoWallet,
} from "./storage";

export const DemoWalletName =
  "El Solar demo wallet" as WalletName<"El Solar demo wallet">;

export const NOT_DEVNET =
  "The demo wallet works only on Solana's test network.";
export const NO_STORED_WALLET = "There is no demo wallet in this browser yet.";

/** The El Solar sun on the brand's ink, as the wallet's icon. */
export const DEMO_WALLET_ICON =
  "data:image/svg+xml;base64," +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1c2a21"/><circle cx="16" cy="16" r="6" fill="#f5c518"/><g stroke="#f5c518" stroke-width="2.2" stroke-linecap="round"><path d="M16 4.5v3M16 24.5v3M4.5 16h3M24.5 16h3M7.9 7.9l2.1 2.1M22 22l2.1 2.1M7.9 24.1l2.1-2.1M22 10l2.1-2.1"/></g></svg>',
  );

/** What the user sees when they decline: the standard wallet refusal. */
const userRejected = () =>
  Object.assign(new WalletSignTransactionError("User rejected the request."), {
    code: 4001,
  });

export interface DemoWalletAdapterConfig {
  store: DemoWalletStore;
  /** The genesis hash of the cluster the app's RPC serves. */
  genesisHash: () => Promise<string>;
  /** The app's test USDC mint and the host's address. */
  accounts: () => { usdcMint: PublicKey; owner: PublicKey };
  /** Shows the in-app confirmation and resolves with the guest's answer. */
  confirm: (request: ApprovalRequest) => Promise<boolean>;
  now?: () => Date;
}

/**
 * The El Solar demo wallet: a key made in this browser on an explicit
 * click, filled with devnet test money by the funding route. It signs
 * without a pop-up, so it is also the policy point a wallet app would be:
 * see ./policy.ts for what it signs, confirms or refuses.
 */
export class DemoWalletAdapter extends BaseMessageSignerWalletAdapter {
  name = DemoWalletName;
  url = "/demo";
  icon = DEMO_WALLET_ICON;
  // Legacy transactions only, which is all the app builds.
  readonly supportedTransactionVersions: ReadonlySet<TransactionVersion> | null =
    null;

  private keypair: Keypair | null = null;
  private connectingNow = false;
  /** Set while a reload reconnects; its failures are not announced. */
  private reconnecting = false;
  private devnetChecked = false;

  constructor(private readonly config: DemoWalletAdapterConfig) {
    super();
  }

  get publicKey(): PublicKey | null {
    return this.keypair?.publicKey ?? null;
  }

  get connecting(): boolean {
    return this.connectingNow;
  }

  get readyState(): WalletReadyState {
    return typeof window === "undefined"
      ? WalletReadyState.Unsupported
      : WalletReadyState.Loadable;
  }

  /** The stored wallet record, for the funding step and the menu. */
  stored(): StoredDemoWallet | null {
    try {
      return this.config.store.read();
    } catch {
      return null;
    }
  }

  /** Records the funding transaction with the stored key. */
  markFunded(signature: string) {
    const stored = this.stored();
    if (!stored || !this.keypair) return;
    if (!keypairOf(stored)?.publicKey.equals(this.keypair.publicKey)) return;
    try {
      this.config.store.write({ ...stored, fundedSignature: signature });
    } catch {
      // The wallet still works; the funding step re-checks the balance.
    }
  }

  /**
   * Reloads reconnect only a wallet this browser already holds, so the
   * provider's autoConnect can never create a key without a click.
   */
  async autoConnect(): Promise<void> {
    if (!hasStoredWallet(this.config.store)) {
      throw new WalletConnectionError(NO_STORED_WALLET);
    }
    this.reconnecting = true;
    try {
      await this.connect();
    } finally {
      this.reconnecting = false;
    }
  }

  /**
   * Loads the stored key, or creates and stores one. Only an explicit
   * "Try with a demo wallet" click (or choosing it in the wallet picker)
   * reaches here without a stored key. Failures are emitted as "error"
   * events, except during a reload's quiet reconnect.
   */
  async connect(): Promise<void> {
    if (this.connected || this.connectingNow) return;
    this.connectingNow = true;
    try {
      await this.ensureDevnet();
      const { store } = this.config;
      const stored = store.read();
      let keypair = stored ? keypairOf(stored) : null;
      if (!keypair) {
        keypair = Keypair.generate();
        store.write(
          newStoredWallet(keypair, this.config.now?.() ?? new Date()),
        );
        // Some browsers accept the write and keep nothing; a wallet that
        // would vanish on reload is not offered.
        const kept = store.read();
        if (!kept || !keypairOf(kept)?.publicKey.equals(keypair.publicKey)) {
          throw new DemoWalletStorageError();
        }
      }
      this.keypair = keypair;
      this.emit("connect", keypair.publicKey);
    } catch (error) {
      const walletError =
        error instanceof WalletError
          ? error
          : new WalletConnectionError(
              error instanceof Error ? error.message : String(error),
              error,
            );
      if (!this.reconnecting) this.emit("error", walletError);
      throw walletError;
    } finally {
      this.connectingNow = false;
    }
  }

  private async ensureDevnet() {
    if (this.devnetChecked) return;
    if ((await this.config.genesisHash()) !== DEVNET_GENESIS_HASH) {
      throw new WalletConnectionError(NOT_DEVNET);
    }
    this.devnetChecked = true;
  }

  /** Disconnects and keeps the key, so choosing it again brings it back. */
  async disconnect(): Promise<void> {
    if (!this.keypair) return;
    this.keypair = null;
    this.emit("disconnect");
  }

  /**
   * Deletes the key from this browser and disconnects. The wallet and its
   * test money cannot be recovered afterwards.
   */
  async forget(): Promise<void> {
    this.config.store.clear();
    await this.disconnect();
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(
    transaction: T,
  ): Promise<T> {
    const keypair = this.keypair;
    if (!keypair) throw new WalletNotConnectedError();
    const decision = classifyTransaction(transaction, {
      wallet: keypair.publicKey,
      ...this.config.accounts(),
    });
    if (decision.kind === "refuse") {
      throw new WalletSignTransactionError(decision.reason);
    }
    if (decision.kind === "deposit" || decision.kind === "refund") {
      const approved = await this.config.confirm({
        ...decision,
        wallet: keypair.publicKey,
      });
      // The wallet may have been forgotten while the question was open.
      if (!approved || this.keypair !== keypair) throw userRejected();
    }
    (transaction as Transaction).partialSign(keypair);
    return transaction;
  }

  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    const keypair = this.keypair;
    if (!keypair) throw new WalletNotConnectedError();
    if (!maySignMessage(message, keypair.publicKey)) {
      throw new WalletSignMessageError(ONLY_EL_SOLAR_MESSAGES);
    }
    return ed25519.sign(message, keypair.secretKey.slice(0, 32));
  }
}
