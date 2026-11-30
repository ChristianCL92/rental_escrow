"use client";

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { WalletError } from "@solana/wallet-adapter-base";
import type { PublicKey } from "@solana/web3.js";
import { signBookingAction } from "@/lib/booking/signing";
import { errorDetail } from "@/lib/booking/errors";
import { DemoWalletName, NOT_DEVNET } from "@/lib/demo-wallet/adapter";
import { DEMO_WALLET_ENABLED } from "@/lib/demo-wallet/flag";
import { prepareDemoWallet, PrepareFailure } from "@/lib/demo-wallet/funding";
import { STORAGE_UNAVAILABLE } from "@/lib/demo-wallet/storage";
import { demoApprovals, demoWalletAdapter } from "./instance";

/** Where the "Preparing your demo wallet" panel stands. */
export type DemoSetup =
  | { phase: "closed" }
  | { phase: "connecting" }
  | { phase: "funding"; address: string }
  | { phase: "ready"; address: string; signature: string | null }
  | { phase: "error"; error: PrepareFailure; retry: "connect" | "fund" };

export interface DemoWalletState {
  /** NEXT_PUBLIC_DEMO_WALLET is on: offer the demo wallet. */
  enabled: boolean;
  /** The connected wallet is the demo wallet. */
  isDemo: boolean;
  setup: DemoSetup;
  /** "Try with a demo wallet": creates or reconnects it, then fills it. */
  start: () => void;
  retry: () => void;
  closeSetup: () => void;
  /** Deletes the demo wallet's key from this browser and disconnects. */
  forget: () => Promise<void>;
}

const OFF: DemoWalletState = {
  enabled: false,
  isDemo: false,
  setup: { phase: "closed" },
  start: () => {},
  retry: () => {},
  closeSetup: () => {},
  forget: async () => {},
};

const DemoWalletContext = createContext<DemoWalletState>(OFF);

/** The demo wallet's state; inert when the flag is off. */
export const useDemoWallet = () => useContext(DemoWalletContext);

export const DEMO_BALANCES_KEY = "demo-wallet-balances";

const connectFailure = (error: WalletError): PrepareFailure => {
  const detail = errorDetail(error);
  if (error.message === STORAGE_UNAVAILABLE) {
    return {
      title: STORAGE_UNAVAILABLE,
      message:
        "This browser blocks the storage a demo wallet lives in, as some private windows do. Try a normal window, or connect your own wallet.",
      detail,
    };
  }
  if (error.message === NOT_DEVNET) {
    return {
      title: "The demo wallet works only on the test network",
      message:
        "This app's network connection doesn't look like Solana devnet, so the demo wallet stays off. Please try again later.",
      detail,
    };
  }
  return {
    title: "We couldn't open your demo wallet",
    message: "Check your connection and try again.",
    detail,
  };
};

const postFunding = async (body: unknown) => {
  const response = await fetch("/api/demo-wallet/fund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const ActiveDemoWalletProvider = ({ children }: { children: ReactNode }) => {
  const { wallet, publicKey, connected, select, connect } = useWallet();
  const { connection } = useConnection();
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<DemoSetup>({ phase: "closed" });
  // The address being checked or funded right now.
  const running = useRef<string | null>(null);
  // The guest asked for the demo wallet, so its progress is shown.
  const requested = useRef(false);

  const isDemo =
    connected && !!publicKey && wallet?.adapter.name === DemoWalletName;
  const selected = wallet?.adapter.name === DemoWalletName;

  /**
   * Makes sure the connected demo wallet holds its test money: a wallet
   * funded before is left alone, a new one is filled by the funding route.
   */
  const fund = useCallback(
    async (owner: PublicKey) => {
      const address = owner.toBase58();
      if (running.current === address) return;
      running.current = address;
      try {
        const stored = demoWalletAdapter.stored();
        if (stored?.fundedSignature) {
          if (requested.current) {
            setSetup({
              phase: "ready",
              address,
              signature: stored.fundedSignature,
            });
          }
          return;
        }
        const result = await prepareDemoWallet({
          address,
          signFund: () =>
            signBookingAction(
              (message) => demoWalletAdapter.signMessage(message),
              owner,
              "fund",
            ),
          post: postFunding,
          balance: () => connection.getBalance(owner, "confirmed"),
          sleep,
          onRequest: () => setSetup({ phase: "funding", address }),
        });
        // The guest may have forgotten or switched wallets meanwhile.
        if (demoWalletAdapter.publicKey?.toBase58() !== address) return;
        if (!result.ok) {
          setSetup({ phase: "error", error: result.error, retry: "fund" });
          return;
        }
        if (result.signature) demoWalletAdapter.markFunded(result.signature);
        void queryClient.invalidateQueries({ queryKey: [DEMO_BALANCES_KEY] });
        if (result.fundedNow || requested.current) {
          setSetup({ phase: "ready", address, signature: result.signature });
        }
      } finally {
        running.current = null;
      }
    },
    [connection, queryClient],
  );

  useEffect(() => {
    // Every connect, a click or a reload, checks the wallet's money.
    const onConnect = (key: PublicKey) => void fund(key);
    // Explicit connects that fail (blocked storage, not devnet) say why.
    const onError = (error: WalletError) => {
      if (error.name !== "WalletConnectionError") return;
      setSetup({
        phase: "error",
        error: connectFailure(error),
        retry: "connect",
      });
    };
    // An open confirmation cannot outlive the wallet that asked for it.
    const onDisconnect = () => demoApprovals.declineAll();
    demoWalletAdapter.on("connect", onConnect);
    demoWalletAdapter.on("error", onError);
    demoWalletAdapter.on("disconnect", onDisconnect);
    return () => {
      demoWalletAdapter.off("connect", onConnect);
      demoWalletAdapter.off("error", onError);
      demoWalletAdapter.off("disconnect", onDisconnect);
    };
  }, [fund]);

  const start = useCallback(() => {
    requested.current = true;
    if (isDemo && publicKey) {
      void fund(publicKey);
      return;
    }
    setSetup({ phase: "connecting" });
    if (selected) {
      // Already chosen but not connected: connect it directly. Failures
      // arrive through the adapter's "error" event above.
      connect().catch(() => {});
    } else {
      // The provider connects a newly selected wallet by itself.
      select(DemoWalletName);
    }
  }, [isDemo, publicKey, selected, select, connect, fund]);

  const retry = useCallback(() => {
    if (setup.phase === "error" && setup.retry === "fund" && publicKey) {
      setSetup({ phase: "funding", address: publicKey.toBase58() });
      void fund(publicKey);
      return;
    }
    start();
  }, [setup, publicKey, fund, start]);

  const closeSetup = useCallback(() => {
    requested.current = false;
    setSetup({ phase: "closed" });
  }, []);

  const forget = useCallback(async () => {
    demoApprovals.declineAll();
    await demoWalletAdapter.forget();
    requested.current = false;
    setSetup({ phase: "closed" });
    queryClient.removeQueries({ queryKey: [DEMO_BALANCES_KEY] });
  }, [queryClient]);

  const value = useMemo<DemoWalletState>(
    () => ({
      enabled: true,
      isDemo,
      setup,
      start,
      retry,
      closeSetup,
      forget,
    }),
    [isDemo, setup, start, retry, closeSetup, forget],
  );

  return (
    <DemoWalletContext.Provider value={value}>
      {children}
    </DemoWalletContext.Provider>
  );
};

/** Provides the demo wallet's state, only when the flag is on. */
const DemoWalletProvider = ({ children }: { children: ReactNode }) =>
  DEMO_WALLET_ENABLED ? (
    <ActiveDemoWalletProvider>{children}</ActiveDemoWalletProvider>
  ) : (
    <>{children}</>
  );

export default DemoWalletProvider;
