import { describe, expect, test } from "bun:test";
import { AnchorProvider, BN, Program, Wallet } from "@coral-xyz/anchor";
import { ed25519 } from "@noble/curves/ed25519";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import idl from "@/lib/idl/rental_escrow.json";
import type { RentalEscrow } from "@/lib/types/rental_escrow";
import { buildAuthMessage } from "@/lib/booking/auth-message";
import { escrowAddress } from "@/lib/solana/escrow-account";
import { DEVNET_GENESIS_HASH } from "@/lib/solana/network";
import {
  DemoWalletAdapter,
  DemoWalletName,
  NO_STORED_WALLET,
  NOT_DEVNET,
} from "./adapter";
import type { ApprovalRequest } from "./approvals";
import { ONLY_EL_SOLAR_BOOKINGS, ONLY_EL_SOLAR_MESSAGES } from "./policy";
import {
  createDemoWalletStore,
  DEMO_WALLET_STORAGE_KEY,
  STORAGE_UNAVAILABLE,
  StorageLike,
} from "./storage";

const USDC_MINT = Keypair.generate().publicKey;
const OWNER = Keypair.generate().publicKey;
const BLOCKHASH = "11111111111111111111111111111111";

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

interface Setup {
  answer?: boolean;
  genesis?: string;
  storage?: () => StorageLike;
}

const setup = ({
  answer = true,
  genesis = DEVNET_GENESIS_HASH,
  storage,
}: Setup = {}) => {
  const items = memoryStorage();
  const asked: ApprovalRequest[] = [];
  const adapter = new DemoWalletAdapter({
    store: createDemoWalletStore(storage ?? (() => items)),
    genesisHash: async () => genesis,
    accounts: () => ({ usdcMint: USDC_MINT, owner: OWNER }),
    confirm: async (request) => {
      asked.push(request);
      return answer;
    },
  });
  return { adapter, items, asked };
};

const connected = async (options: Setup = {}) => {
  const env = setup(options);
  await env.adapter.connect();
  return { ...env, wallet: env.adapter.publicKey! };
};

/** The escrow program, offline: it only builds instructions here. */
const program = (payer: PublicKey) =>
  new Program<RentalEscrow>(
    idl as RentalEscrow,
    new AnchorProvider(
      new Connection("http://127.0.0.1:8899"),
      { publicKey: payer } as Wallet,
      {},
    ),
  );

const transaction = (feePayer: PublicKey, ...ixs: TransactionInstruction[]) =>
  new Transaction({
    feePayer,
    blockhash: BLOCKHASH,
    lastValidBlockHeight: 10,
  }).add(...ixs);

const escrowSetup = (wallet: PublicKey, apartmentId = 1, payer = wallet) => {
  const escrow = escrowAddress(wallet, apartmentId);
  return createAssociatedTokenAccountIdempotentInstruction(
    payer,
    getAssociatedTokenAddressSync(USDC_MINT, escrow, true),
    escrow,
    USDC_MINT,
  );
};

const initialize = (
  wallet: PublicKey,
  { apartmentId = 2, owner = OWNER, guest = wallet } = {},
) => {
  const escrow = escrowAddress(guest, apartmentId);
  return program(wallet)
    .methods.initialize(
      new BN(apartmentId),
      new BN(90_000_000),
      new BN(1_800_000_000),
    )
    .accountsPartial({
      escrowAccount: escrow,
      escrowTokenAccount: getAssociatedTokenAddressSync(
        USDC_MINT,
        escrow,
        true,
      ),
      guestTokenAccount: getAssociatedTokenAddressSync(USDC_MINT, guest),
      guest,
      usdcMint: USDC_MINT,
      owner,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
};

const cancel = (wallet: PublicKey, apartmentId = 3) => {
  const escrow = escrowAddress(wallet, apartmentId);
  return program(wallet)
    .methods.cancelBooking()
    .accountsPartial({
      escrowAccount: escrow,
      escrowTokenAccount: getAssociatedTokenAddressSync(
        USDC_MINT,
        escrow,
        true,
      ),
      guest: wallet,
      guestTokenAccount: getAssociatedTokenAddressSync(USDC_MINT, wallet),
      usdcMint: USDC_MINT,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
};

const release = (wallet: PublicKey) => {
  const escrow = escrowAddress(wallet, 1);
  return program(wallet)
    .methods.releasePayment()
    .accountsPartial({
      escrowAccount: escrow,
      escrowTokenAccount: getAssociatedTokenAddressSync(
        USDC_MINT,
        escrow,
        true,
      ),
      ownerTokenAccount: getAssociatedTokenAddressSync(USDC_MINT, OWNER),
      owner: OWNER,
      guest: wallet,
      usdcMint: USDC_MINT,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
};

const isSignedBy = (tx: Transaction, key: PublicKey) =>
  tx.signatures.some(
    ({ publicKey, signature }) => publicKey.equals(key) && signature !== null,
  ) && tx.verifySignatures(false);

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as Error & { code?: number };
  }
  throw new Error("expected a refusal");
};

describe("the demo wallet adapter: connecting", () => {
  test("is a loadable wallet named for El Solar, in browsers only", () => {
    const { adapter } = setup();
    expect(adapter.name).toBe(DemoWalletName);
    expect(adapter.readyState).toBe("Unsupported");
    const scope = globalThis as { window?: unknown };
    scope.window = {};
    try {
      expect(adapter.readyState).toBe("Loadable");
    } finally {
      delete scope.window;
    }
    expect(adapter.icon.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });

  test("an explicit connect creates one key and keeps it for next time", async () => {
    const { adapter, items } = setup();
    await adapter.connect();
    const first = adapter.publicKey!;
    expect(items.items.has(DEMO_WALLET_STORAGE_KEY)).toBe(true);

    await adapter.disconnect();
    expect(adapter.connected).toBe(false);
    await adapter.connect();
    expect(adapter.publicKey!.equals(first)).toBe(true);
  });

  test("a reload never creates a key: autoConnect needs a stored one", async () => {
    const { adapter, items } = setup();
    const error = await refusal(adapter.autoConnect());
    expect(error.message).toBe(NO_STORED_WALLET);
    expect(items.items.size).toBe(0);
    expect(adapter.connected).toBe(false);

    await adapter.connect();
    const address = adapter.publicKey!;
    await adapter.disconnect();
    await adapter.autoConnect();
    expect(adapter.publicKey!.equals(address)).toBe(true);
  });

  test("refuses to connect unless the RPC is devnet", async () => {
    const { adapter, items } = setup({
      genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    });
    const error = await refusal(adapter.connect());
    expect(error.name).toBe("WalletConnectionError");
    expect(error.message).toBe(NOT_DEVNET);
    expect(items.items.size).toBe(0);
  });

  test("blocked storage refuses with a clear message instead of crashing", async () => {
    const { adapter } = setup({
      storage: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    const error = await refusal(adapter.connect());
    expect(error.message).toBe(STORAGE_UNAVAILABLE);
    expect(adapter.connected).toBe(false);
  });

  test("storage that drops writes is treated as unavailable", async () => {
    const { adapter } = setup({
      storage: () => ({
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      }),
    });
    const error = await refusal(adapter.connect());
    expect(error.message).toBe(STORAGE_UNAVAILABLE);
  });

  test("forget deletes the key and disconnects", async () => {
    const { adapter, items } = await connected();
    let disconnected = false;
    adapter.on("disconnect", () => (disconnected = true));
    await adapter.forget();
    expect(items.items.size).toBe(0);
    expect(adapter.connected).toBe(false);
    expect(disconnected).toBe(true);
    // The next connect is a new wallet.
    await adapter.connect();
    expect(items.items.size).toBe(1);
  });

  test("remembers the funding transaction with the key", async () => {
    const { adapter } = await connected();
    expect(adapter.stored()?.fundedSignature).toBeUndefined();
    adapter.markFunded("5Uq");
    expect(adapter.stored()?.fundedSignature).toBe("5Uq");
  });
});

describe("the demo wallet adapter: what it signs", () => {
  test("signs the escrow token account setup silently", async () => {
    const { adapter, asked, wallet } = await connected();
    const signed = await adapter.signTransaction(
      transaction(wallet, escrowSetup(wallet)),
    );
    expect(isSignedBy(signed, wallet)).toBe(true);
    expect(asked).toHaveLength(0);
  });

  test("asks before the payment into escrow, with what the transaction says", async () => {
    const { adapter, asked, wallet } = await connected();
    const signed = await adapter.signTransaction(
      transaction(wallet, await initialize(wallet)),
    );
    expect(isSignedBy(signed, wallet)).toBe(true);
    expect(asked).toEqual([
      {
        kind: "deposit",
        wallet,
        apartmentId: 2,
        amount: BigInt(90_000_000),
        rentTime: 1_800_000_000,
      },
    ]);
  });

  test("asks before the refund", async () => {
    const { adapter, asked, wallet } = await connected();
    const signed = await adapter.signTransaction(
      transaction(wallet, await cancel(wallet)),
    );
    expect(isSignedBy(signed, wallet)).toBe(true);
    expect(asked).toEqual([
      {
        kind: "refund",
        wallet,
        apartmentId: 3,
        escrow: escrowAddress(wallet, 3),
      },
    ]);
  });

  test("declining throws the standard user-rejected wallet error and signs nothing", async () => {
    const { adapter, wallet } = await connected({ answer: false });
    for (const ix of [await initialize(wallet), await cancel(wallet)]) {
      const tx = transaction(wallet, ix);
      const error = await refusal(adapter.signTransaction(tx));
      expect(error.name).toBe("WalletSignTransactionError");
      expect(error.message).toBe("User rejected the request.");
      expect(error.code).toBe(4001);
      expect(tx.signatures.every(({ signature }) => signature === null)).toBe(
        true,
      );
    }
  });

  const refused = async (
    build: (wallet: PublicKey) => Promise<Transaction> | Transaction,
  ) => {
    const { adapter, asked, wallet } = await connected();
    const tx = await build(wallet);
    const error = await refusal(adapter.signTransaction(tx));
    expect(error.name).toBe("WalletSignTransactionError");
    expect(error.message).toBe(ONLY_EL_SOLAR_BOOKINGS);
    expect(asked).toHaveLength(0);
  };

  test("refuses a plain SOL transfer", () =>
    refused((wallet) =>
      transaction(
        wallet,
        SystemProgram.transfer({
          fromPubkey: wallet,
          toPubkey: Keypair.generate().publicKey,
          lamports: 1_000,
        }),
      ),
    ));

  test("refuses a token transfer", () =>
    refused((wallet) =>
      transaction(
        wallet,
        createTransferCheckedInstruction(
          getAssociatedTokenAddressSync(USDC_MINT, wallet),
          USDC_MINT,
          getAssociatedTokenAddressSync(USDC_MINT, OWNER),
          wallet,
          BigInt(1),
          6,
        ),
      ),
    ));

  test("refuses the host's release", () =>
    refused(async (wallet) => transaction(wallet, await release(wallet))));

  test("refuses an unknown program", () =>
    refused((wallet) =>
      transaction(
        wallet,
        new TransactionInstruction({
          programId: Keypair.generate().publicKey,
          keys: [{ pubkey: wallet, isSigner: true, isWritable: true }],
          data: Buffer.from([1]),
        }),
      ),
    ));

  test("refuses an allowed step bundled with another instruction", () =>
    refused((wallet) =>
      transaction(
        wallet,
        escrowSetup(wallet),
        SystemProgram.transfer({
          fromPubkey: wallet,
          toPubkey: Keypair.generate().publicKey,
          lamports: 1_000,
        }),
      ),
    ));

  test("refuses a transaction someone else pays for", () =>
    refused((wallet) =>
      transaction(Keypair.generate().publicKey, escrowSetup(wallet)),
    ));

  test("refuses setting up an escrow account that is not its own", () =>
    refused((wallet) =>
      transaction(wallet, escrowSetup(Keypair.generate().publicKey, 1, wallet)),
    ));

  test("refuses a payment to another host", () =>
    refused(async (wallet) =>
      transaction(
        wallet,
        await initialize(wallet, { owner: Keypair.generate().publicKey }),
      ),
    ));

  test("refuses a payment from another guest", () =>
    refused(async (wallet) =>
      transaction(
        wallet,
        await initialize(wallet, { guest: Keypair.generate().publicKey }),
      ),
    ));

  test("refuses everything once disconnected", async () => {
    const { adapter, wallet } = await connected();
    await adapter.disconnect();
    const error = await refusal(
      adapter.signTransaction(transaction(wallet, escrowSetup(wallet))),
    );
    expect(error.name).toBe("WalletNotConnectedError");
  });
});

describe("the demo wallet adapter: messages", () => {
  const message = (wallet: PublicKey, action: "reserve" | "view" | "fund") =>
    new TextEncoder().encode(
      buildAuthMessage({
        action,
        wallet: wallet.toBase58(),
        issuedAt: "2026-11-30T12:00:00.000Z",
        nonce: "00",
      }),
    );

  test("signs El Solar's own messages silently", async () => {
    const { adapter, asked, wallet } = await connected();
    for (const action of ["reserve", "view", "fund"] as const) {
      const bytes = message(wallet, action);
      const signature = await adapter.signMessage(bytes);
      expect(ed25519.verify(signature, bytes, wallet.toBytes())).toBe(true);
    }
    expect(asked).toHaveLength(0);
  });

  test("refuses any other message, and El Solar messages for another wallet", async () => {
    const { adapter } = await connected();
    for (const bytes of [
      new TextEncoder().encode("Sign in to totally-real-site.example"),
      new TextEncoder().encode("El Solar: anything"),
      message(Keypair.generate().publicKey, "view"),
      new Uint8Array([0xff, 0xfe, 0x00]),
    ]) {
      const error = await refusal(adapter.signMessage(bytes));
      expect(error.name).toBe("WalletSignMessageError");
      expect(error.message).toBe(ONLY_EL_SOLAR_MESSAGES);
    }
  });
});
