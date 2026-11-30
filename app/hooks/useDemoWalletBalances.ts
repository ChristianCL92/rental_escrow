import { useQuery } from "@tanstack/react-query";
import { useConnection } from "@solana/wallet-adapter-react";
import {
  AccountLayout,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { USDC_MINT } from "@/hooks/useRentalProgram";
import { USDC_DECIMALS } from "@/lib/booking/escrow";
import { DEMO_BALANCES_KEY } from "@/components/demo-wallet/DemoWalletProvider";

export interface DemoBalances {
  lamports: number;
  usdc: number;
}

/** The demo wallet's test SOL and test USDC, read in one RPC call. */
const useDemoWalletBalances = (wallet: PublicKey | null) => {
  const { connection } = useConnection();
  return useQuery<DemoBalances>({
    queryKey: [DEMO_BALANCES_KEY, wallet?.toBase58()],
    enabled: !!wallet,
    staleTime: 0,
    queryFn: async () => {
      const owner = wallet!;
      const [account, usdcAccount] = await connection.getMultipleAccountsInfo(
        [owner, getAssociatedTokenAddressSync(USDC_MINT, owner)],
        "confirmed",
      );
      const units = usdcAccount
        ? AccountLayout.decode(usdcAccount.data).amount
        : BigInt(0);
      return {
        lamports: account?.lamports ?? 0,
        usdc: Number(units) / 10 ** USDC_DECIMALS,
      };
    },
  });
};

export default useDemoWalletBalances;
