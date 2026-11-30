import { Connection } from "@solana/web3.js";
import { OWNER_ADDRESS, USDC_MINT } from "@/hooks/useRentalProgram";
import { DemoWalletAdapter } from "@/lib/demo-wallet/adapter";
import { createApprovalQueue } from "@/lib/demo-wallet/approvals";
import { createDemoWalletStore } from "@/lib/demo-wallet/storage";
import { SOLANA_RPC_ENDPOINT } from "@/lib/solana/network";

/** The confirmations the demo wallet waits for, shown by DemoWalletApprovals. */
export const demoApprovals = createApprovalQueue();

/**
 * The one demo wallet adapter of the page, listed in the WalletProvider
 * when NEXT_PUBLIC_DEMO_WALLET is on. Creating it touches neither storage
 * nor the network: the key is made on the first explicit connect.
 */
export const demoWalletAdapter = new DemoWalletAdapter({
  store: createDemoWalletStore(),
  genesisHash: () =>
    new Connection(SOLANA_RPC_ENDPOINT, "confirmed").getGenesisHash(),
  accounts: () => ({ usdcMint: USDC_MINT, owner: OWNER_ADDRESS }),
  confirm: (request) => demoApprovals.request(request),
});
