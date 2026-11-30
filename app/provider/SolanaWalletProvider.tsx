"use client";
import { ReactNode } from "react";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { SOLANA_RPC_ENDPOINT } from "@/lib/solana/network";
import { DEMO_WALLET_ENABLED } from "@/lib/demo-wallet/flag";
import { demoWalletAdapter } from "@/components/demo-wallet/instance";
import DemoWalletProvider from "@/components/demo-wallet/DemoWalletProvider";
import DemoWalletSetup from "@/components/demo-wallet/DemoWalletSetup";
import DemoWalletApprovals from "@/components/demo-wallet/DemoWalletApprovals";
import "@solana/wallet-adapter-react-ui/styles.css";

interface SolanaProviderProps {
  children: ReactNode;
}

// Installed wallets register themselves through the Wallet Standard
// (Phantom, Solflare, Backpack, ...). The only adapter listed here is El
// Solar's own demo wallet, when NEXT_PUBLIC_DEMO_WALLET is on.
const WALLETS = DEMO_WALLET_ENABLED ? [demoWalletAdapter] : [];

const SolanaWalletProvider = ({ children }: SolanaProviderProps) => {
  return (
    <ConnectionProvider endpoint={SOLANA_RPC_ENDPOINT}>
      <WalletProvider wallets={WALLETS} autoConnect>
        <WalletModalProvider>
          <DemoWalletProvider>
            {children}
            <DemoWalletSetup />
            <DemoWalletApprovals />
          </DemoWalletProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
};

export default SolanaWalletProvider;
