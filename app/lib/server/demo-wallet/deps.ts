import { Connection } from "@solana/web3.js";
import { createUpstashAuthStore } from "../auth-store";
import { serverRpcEndpoint } from "../rpc";
import { createFundingChain, FundingChain } from "./chain";
import { parseFunderKey, readFundingConfig } from "./config";
import type { FundingDeps } from "./funding-service";
import { createUpstashFundingStore } from "./store";

const once = <T>(create: () => T): (() => T) => {
  let value: T | undefined;
  return () => (value ??= create());
};

/**
 * The genesis hash per endpoint, kept for the life of the server instance:
 * an endpoint's cluster does not change, so it is asked once.
 */
const genesisHashes = new Map<string, string>();

const cachedGenesis = (
  endpoint: string,
  chain: FundingChain,
): FundingChain => ({
  ...chain,
  genesisHash: async () => {
    const known = genesisHashes.get(endpoint);
    if (known) return known;
    const hash = await chain.genesisHash();
    genesisHashes.set(endpoint, hash);
    return hash;
  },
});

/**
 * Production dependencies for one request, each created on first use. The
 * funding wallet's key is read from the environment only here and is never
 * logged or returned.
 */
export const fundingDeps = (): FundingDeps => ({
  config: readFundingConfig(),
  funder: once(() => parseFunderKey(process.env.DEMO_FUNDER_SECRET_KEY)),
  chain: once(() => {
    const endpoint = serverRpcEndpoint();
    return cachedGenesis(
      endpoint,
      createFundingChain(new Connection(endpoint, "confirmed")),
    );
  }),
  store: once(() => createUpstashFundingStore()),
  authStore: once(() => createUpstashAuthStore()),
  now: () => Date.now(),
});
