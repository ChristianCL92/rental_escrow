import { createHash } from "node:crypto";
import { utils } from "@coral-xyz/anchor";
import {
  ACCOUNT_SIZE,
  AccountLayout,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { isWalletAddress, utcDay } from "@/lib/booking/limits";
import type { AuthStore } from "../auth-store";
import type { ServiceResult } from "../booking-service";
import {
  AuthFailure,
  consumeSignature,
  SIGNATURE_MAX_AGE_MS,
  verifySignedRequest,
} from "../signed-request";
import type { Blockhash, FundingAccount, FundingChain } from "./chain";
import {
  DEVNET_GENESIS_HASH,
  FundingConfig,
  MAINNET_USDC_MINT,
} from "./config";
import { fundingRecordKey } from "./registry";
import type { FundingStore } from "./store";

/**
 * POST /api/demo-wallet/fund, independent of Next.js. A demo wallet made in
 * the browser asks to be filled with devnet SOL and the app's test USDC from
 * the project's funding wallet. In order, the request must pass:
 *
 * 1. the switch: enabled, devnet, the RPC's genesis hash is devnet's, and
 *    the mint is not real USDC (404 otherwise);
 * 2. the demo key's fresh signature of a "fund" message for this address,
 *    which is then marked used;
 * 3. the limits: once per address, a few per IP per day and a global daily
 *    cap, kept in Upstash and refused when Upstash is down;
 * 4. a fresh address: no SOL and no test USDC account yet;
 * 5. a claim on the address, so a double click or a retry never funds twice;
 * 6. enough in the funding wallet for one more demo wallet.
 *
 * Only then is one transaction sent, signed and paid for by the funding
 * wallet alone.
 */

export interface FundingDeps {
  config: FundingConfig;
  /** The funding wallet, or null when its key is missing or invalid. */
  funder: () => Keypair | null;
  chain: () => FundingChain;
  store: () => FundingStore;
  /** Where used signatures are recorded, shared with the booking routes. */
  authStore: () => AuthStore;
  now: () => number;
}

export interface FundingRequest {
  body: unknown;
  /** The caller's IP, as the proxy limiter reads it. */
  ip: string;
}

interface Funding {
  signature: string;
  sol: number;
  usdc: number;
}

/**
 * What is stored per address and returned to a repeated request. A sent
 * record keeps when its blockhash expires, so a transaction that never
 * landed can give the address back.
 */
type FundingRecord =
  | { status: "pending" }
  | ({ status: "sent"; lastValidBlockHeight: number } & Funding)
  | ({ status: "funded" } & Funding);

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * A claim before anything is sent. It outlives a blockhash (about 90
 * seconds), so if sending fails after the transaction may have gone out,
 * the address stays blocked until that transaction can no longer land.
 */
const CLAIM_TTL_MS = 3 * MINUTE_MS;

/** A sent or funded record; the address is never funded again. */
const RECORD_TTL_MS = 365 * DAY_MS;

/** The fee for one signature, with no priority fee. */
const FEE_LAMPORTS = 5_000;

const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);
export const FUNDING_MEMO = "El Solar demo wallet";

export const NOT_FOUND = "Not found.";
export const RESTING =
  "Demo wallets are resting right now. Message me on LinkedIn and I'll set you up.";
export const UNAVAILABLE =
  "We couldn't set up a demo wallet right now. Please try again in a moment.";
export const NOT_FRESH = "Only a brand-new demo wallet can be funded.";
export const FUNDING_FAILED =
  "The funding transaction failed. Please try again.";
export const IN_PROGRESS =
  "This demo wallet is already being funded. Please wait a moment.";
export const DAILY_CAP_REACHED =
  "Today's demo wallets are all handed out. Please try again tomorrow.";
export const ipLimitReached = (perIp: number) =>
  `This connection already set up ${perIp} demo wallets today. Please try again tomorrow.`;

const reply = (status: number, body: unknown): ServiceResult => ({
  status,
  body,
});
const fail = (status: number, error: string) => reply(status, { error });
const fromAuth = ({ status, error }: AuthFailure) => fail(status, error);

const asObject = (body: unknown): Record<string, unknown> =>
  body !== null && typeof body === "object"
    ? (body as Record<string, unknown>)
    : {};

/** Runs a clean-up step whose failure must not change the answer. */
const quietly = async (label: string, step: Promise<unknown>) => {
  try {
    await step;
  } catch (error) {
    console.error(`demo wallet ${label} failed:`, error);
  }
};

/** The mint to send, or null when the route must stay hidden. */
const servedMint = (config: FundingConfig): PublicKey | null => {
  if (!config.enabled || config.network !== WalletAdapterNetwork.Devnet) {
    return null;
  }
  if (!config.mint || config.mint === MAINNET_USDC_MINT) {
    if (!config.mint) console.error("demo wallet: no USDC mint configured");
    return null;
  }
  try {
    return new PublicKey(config.mint);
  } catch {
    console.error("demo wallet: the USDC mint address is not valid");
    return null;
  }
};

const fundedReply = (record: FundingRecord): ServiceResult => {
  if (record.status === "pending") return fail(409, IN_PROGRESS);
  const { status, signature, sol, usdc } = record;
  return reply(status === "funded" ? 200 : 202, {
    status,
    signature,
    sol,
    usdc,
  });
};

const asFunded = ({ signature, sol, usdc }: Funding): FundingRecord => ({
  status: "funded",
  signature,
  sol,
  usdc,
});

const parseRecord = (value: string): FundingRecord => {
  try {
    const record = JSON.parse(value) as FundingRecord;
    if (record.status === "pending") return record;
    if (
      (record.status === "sent" || record.status === "funded") &&
      typeof record.signature === "string"
    ) {
      return record;
    }
  } catch {
    // Fall through: treat an unreadable record as still in progress.
  }
  return { status: "pending" };
};

/**
 * The answer for an address that was already handled. A transaction that
 * was still confirming is looked up again, so a retry sees it land. One
 * that failed, or never landed before its blockhash expired, gives the
 * address back; the freshness check still stops a second funding.
 */
const repeatReply = async (
  stored: string,
  recordKey: string,
  deps: FundingDeps,
): Promise<ServiceResult> => {
  const record = parseRecord(stored);
  if (record.status !== "sent") return fundedReply(record);
  const chain = deps.chain();
  let state: "confirmed" | "failed" | "unknown";
  let expired: boolean;
  try {
    // The height first: a transaction that lands before it is read is
    // then seen by the status check.
    const height = await chain.blockHeight();
    expired = height > record.lastValidBlockHeight;
    state = await chain.status(record.signature);
  } catch (error) {
    console.error("demo wallet status check failed:", error);
    return fundedReply(record);
  }
  const store = deps.store();
  const release = () =>
    quietly("record release", store.removeIf(recordKey, stored));
  if (state === "confirmed") {
    const funded = asFunded(record);
    await quietly(
      "record update",
      store.put(recordKey, JSON.stringify(funded), RECORD_TTL_MS),
    );
    return fundedReply(funded);
  }
  if (state === "failed") {
    await release();
    return fail(502, FUNDING_FAILED);
  }
  if (expired) {
    await release();
    return fail(503, UNAVAILABLE);
  }
  return fundedReply(record);
};

interface Slot {
  key: string;
  cap: number;
  ttlMs: number;
  error: string;
}

/**
 * Counts this funding against each limit, in order. Over a limit, the
 * counts taken so far are given back and the refusal is returned.
 */
const reserveSlots = async (
  store: FundingStore,
  slots: Slot[],
): Promise<Slot[] | ServiceResult> => {
  const taken: Slot[] = [];
  try {
    for (const slot of slots) {
      const count = await store.add(slot.key, 1, slot.ttlMs);
      taken.push(slot);
      if (count > slot.cap) {
        await releaseSlots(store, taken);
        return fail(429, slot.error);
      }
    }
  } catch (error) {
    console.error("demo wallet limits unavailable:", error);
    await releaseSlots(store, taken);
    return fail(503, UNAVAILABLE);
  }
  return taken;
};

const releaseSlots = async (store: FundingStore, slots: Slot[]) => {
  for (const slot of slots) {
    await quietly("limit release", store.add(slot.key, -1, slot.ttlMs));
  }
};

const hashIp = (ip: string) =>
  createHash("sha256").update(ip).digest("hex").slice(0, 32);

const tokenAmount = (
  account: FundingAccount | null,
  mint: PublicKey,
  owner: PublicKey,
): bigint => {
  if (
    !account ||
    account.owner !== TOKEN_PROGRAM_ID.toBase58() ||
    account.data.length < ACCOUNT_SIZE
  ) {
    return BigInt(0);
  }
  const decoded = AccountLayout.decode(account.data);
  return decoded.mint.equals(mint) && decoded.owner.equals(owner)
    ? decoded.amount
    : BigInt(0);
};

export interface FundingTransactionParams {
  funder: Keypair;
  wallet: PublicKey;
  mint: PublicKey;
  solLamports: number;
  usdcUnits: bigint;
  usdcDecimals: number;
  blockhash: Blockhash;
}

/**
 * The one funding transaction, signed by the funding wallet as fee payer
 * and only signer: SOL to the demo wallet, the demo wallet's test USDC
 * account (created if missing, rent paid by the funder), the test USDC, and
 * a memo so it reads well on Explorer.
 */
export const buildFundingTransaction = ({
  funder,
  wallet,
  mint,
  solLamports,
  usdcUnits,
  usdcDecimals,
  blockhash,
}: FundingTransactionParams): Transaction => {
  const from = funder.publicKey;
  const source = getAssociatedTokenAddressSync(mint, from);
  const destination = getAssociatedTokenAddressSync(mint, wallet);
  const transaction = new Transaction({ feePayer: from, ...blockhash }).add(
    SystemProgram.transfer({
      fromPubkey: from,
      toPubkey: wallet,
      lamports: solLamports,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      from,
      destination,
      wallet,
      mint,
    ),
    createTransferCheckedInstruction(
      source,
      mint,
      destination,
      from,
      usdcUnits,
      usdcDecimals,
    ),
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(FUNDING_MEMO, "utf8"),
    }),
  );
  transaction.sign(funder);
  return transaction;
};

export const fundDemoWallet = async (
  { body: input, ip }: FundingRequest,
  deps: FundingDeps,
): Promise<ServiceResult> => {
  const { config } = deps;

  // 1. The switch, then proof that the RPC really is devnet.
  const mint = servedMint(config);
  if (!mint) return fail(404, NOT_FOUND);
  const funder = deps.funder();
  if (!funder) {
    console.error("demo wallet: DEMO_FUNDER_SECRET_KEY is missing or invalid");
    return fail(503, RESTING);
  }
  const chain = deps.chain();
  let genesisHash: string;
  try {
    genesisHash = await chain.genesisHash();
  } catch (error) {
    console.error("demo wallet genesis check failed:", error);
    return fail(503, UNAVAILABLE);
  }
  if (genesisHash !== DEVNET_GENESIS_HASH) {
    console.error("demo wallet: the RPC endpoint is not devnet, refusing");
    return fail(404, NOT_FOUND);
  }

  // 2. The demo key signed a fresh "fund" request for this address.
  const body = asObject(input);
  if (!isWalletAddress(body.address)) {
    return fail(400, "A valid demo wallet address is required.");
  }
  const address = body.address;
  const wallet = new PublicKey(address);
  const now = deps.now();
  const auth = verifySignedRequest(
    body.auth,
    { action: "fund" },
    { now, maxAgeMs: SIGNATURE_MAX_AGE_MS },
  );
  if (!auth.ok) return fromAuth(auth);
  if (auth.wallet !== address) {
    return fail(401, "The signature does not match this request.");
  }

  // 3a. Once per address: a handled address gets its stored result. This
  // moves nothing, so it does not need to use up the signature.
  const store = deps.store();
  const recordKey = fundingRecordKey(address);
  let stored: string | null;
  try {
    stored = await store.get(recordKey);
  } catch (error) {
    console.error("demo wallet store unavailable:", error);
    return fail(503, UNAVAILABLE);
  }
  if (stored !== null) return repeatReply(stored, recordKey, deps);

  const used = await consumeSignature(
    deps.authStore(),
    auth,
    SIGNATURE_MAX_AGE_MS,
  );
  if (used) return fromAuth(used);

  // 3b. Per IP and global daily limits, counted now and given back unless
  // a transaction is sent.
  const slots = await reserveSlots(store, [
    {
      key: `ip:${hashIp(ip)}`,
      cap: config.perIpDaily,
      ttlMs: DAY_MS,
      error: ipLimitReached(config.perIpDaily),
    },
    {
      key: `day:${utcDay(now)}`,
      cap: config.dailyCap,
      ttlMs: 2 * DAY_MS,
      error: DAILY_CAP_REACHED,
    },
  ]);
  if (!Array.isArray(slots)) return slots;

  const { result, sent } = await claimAndSend({
    deps,
    chain,
    store,
    funder,
    wallet,
    mint,
    recordKey,
  });
  if (!sent) await releaseSlots(store, slots);
  return result;
};

interface SendParams {
  deps: FundingDeps;
  chain: FundingChain;
  store: FundingStore;
  funder: Keypair;
  wallet: PublicKey;
  mint: PublicKey;
  recordKey: string;
}

/** Steps 4 to 6 and the transaction. `sent` keeps the limits counted. */
const claimAndSend = async ({
  deps,
  chain,
  store,
  funder,
  wallet,
  mint,
  recordKey,
}: SendParams): Promise<{ result: ServiceResult; sent: boolean }> => {
  const { config } = deps;
  const refuse = (status: number, error: string) => ({
    result: fail(status, error),
    sent: false,
  });
  const release = (value: string) =>
    quietly("claim release", store.removeIf(recordKey, value));
  const walletUsdc = getAssociatedTokenAddressSync(mint, wallet);

  // 4. Only an empty address: no SOL and no test USDC account.
  try {
    const [account, usdcAccount] = await chain.getAccounts([
      wallet,
      walletUsdc,
    ]);
    if ((account?.lamports ?? 0) > 0 || usdcAccount) {
      return refuse(409, NOT_FRESH);
    }
  } catch (error) {
    console.error("demo wallet freshness check failed:", error);
    return refuse(503, UNAVAILABLE);
  }

  // 5. Claim the address; a concurrent request gets the stored result.
  const pending = JSON.stringify({ status: "pending" } satisfies FundingRecord);
  try {
    if (!(await store.claim(recordKey, pending, CLAIM_TTL_MS))) {
      const stored = await store.get(recordKey);
      return {
        result: fundedReply(parseRecord(stored ?? pending)),
        sent: false,
      };
    }
  } catch (error) {
    console.error("demo wallet store unavailable:", error);
    return refuse(503, UNAVAILABLE);
  }

  // 6. Enough in the funding wallet for this demo wallet, and the funding
  // wallet itself stays above its own rent minimum.
  let transaction: Transaction;
  let blockhash: Blockhash;
  try {
    const funderUsdc = getAssociatedTokenAddressSync(mint, funder.publicKey);
    const [[funderAccount, funderToken], tokenRent, walletRent] =
      await Promise.all([
        chain.getAccounts([funder.publicKey, funderUsdc]),
        chain.rentExemption(ACCOUNT_SIZE),
        chain.rentExemption(0),
      ]);
    const needed = config.solLamports + tokenRent + FEE_LAMPORTS + walletRent;
    if (
      (funderAccount?.lamports ?? 0) < needed ||
      tokenAmount(funderToken, mint, funder.publicKey) < config.usdcUnits
    ) {
      console.error("demo wallet: the funding wallet is low, pausing");
      await release(pending);
      return refuse(503, RESTING);
    }
    blockhash = await chain.latestBlockhash();
    transaction = buildFundingTransaction({
      funder,
      wallet,
      mint,
      solLamports: config.solLamports,
      usdcUnits: config.usdcUnits,
      usdcDecimals: config.usdcDecimals,
      blockhash,
    });
  } catch (error) {
    console.error("demo wallet funding check failed:", error);
    await release(pending);
    return refuse(503, UNAVAILABLE);
  }

  const record: FundingRecord = {
    status: "sent",
    signature: utils.bytes.bs58.encode(transaction.signature!),
    sol: config.solLamports / LAMPORTS_PER_SOL,
    usdc: Number(config.usdcUnits) / 10 ** config.usdcDecimals,
    lastValidBlockHeight: blockhash.lastValidBlockHeight,
  };
  const sentValue = JSON.stringify(record);
  try {
    await chain.send(transaction);
  } catch (error) {
    // It may still have gone out: the claim stays until its blockhash
    // expires, so a retry cannot send a second one meanwhile.
    console.error("demo wallet funding send failed:", error);
    return refuse(503, UNAVAILABLE);
  }
  await quietly("record write", store.put(recordKey, sentValue, RECORD_TTL_MS));

  let outcome: Awaited<ReturnType<FundingChain["confirm"]>>;
  try {
    outcome = await chain.confirm(record.signature, blockhash);
  } catch (error) {
    console.error("demo wallet confirmation check failed:", error);
    outcome = "timeout";
  }
  switch (outcome) {
    case "confirmed": {
      const funded = asFunded(record);
      await quietly(
        "record write",
        store.put(recordKey, JSON.stringify(funded), RECORD_TTL_MS),
      );
      return { result: fundedReply(funded), sent: true };
    }
    case "failed":
      // Landed with an error, so nothing moved; the address may try again.
      console.error("demo wallet funding transaction failed on chain");
      await release(sentValue);
      return refuse(502, FUNDING_FAILED);
    case "expired":
      // Can no longer land; the address may try again.
      await release(sentValue);
      return refuse(503, UNAVAILABLE);
    case "timeout":
      return { result: fundedReply(record), sent: true };
  }
};
