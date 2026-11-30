"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  Copy,
  Info,
  Trash2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import type { PublicKey } from "@solana/web3.js";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import useDemoWalletBalances from "@/hooks/useDemoWalletBalances";
import { DEMO_WALLET_ICON } from "@/lib/demo-wallet/adapter";
import { formatTestSol, formatTestUsdc } from "@/lib/demo-wallet/amounts";
import { shortenAddress } from "@/lib/solana/address";
import { decodeEscrowAccount, PROGRAM_ID } from "@/lib/solana/escrow-account";
import { explorerUrl } from "@/lib/solana/network";
import { DEMO_PATH } from "@/lib/site";
import { DemoWalletBadge } from "./DemoWalletBadge";
import { useDemoWallet } from "./DemoWalletProvider";

/** Where the guest's address sits in an EscrowAccount (after 8+8+8+32). */
const GUEST_OFFSET = 56;

const Balances = ({ wallet }: { wallet: PublicKey }) => {
  const balances = useDemoWalletBalances(wallet);
  return (
    <div
      className="grid grid-cols-2 gap-2 px-2 pb-2 text-sm"
      data-testid="demo-wallet-balances"
    >
      <p className="rounded-md bg-muted px-2 py-1.5">
        <span className="block font-semibold tabular-nums">
          {balances.data ? formatTestUsdc(balances.data.usdc) : "..."}
        </span>
        <span className="text-xs text-muted-foreground">Balance</span>
      </p>
      <p className="rounded-md bg-muted px-2 py-1.5">
        <span className="block font-semibold tabular-nums">
          {balances.data ? formatTestSol(balances.data.lamports, 3) : "..."}
        </span>
        <span className="text-xs text-muted-foreground">For fees</span>
      </p>
    </div>
  );
};

/** Upcoming bookings of this wallet, read from the escrow program. */
const useUpcomingBookings = (wallet: PublicKey, enabled: boolean) => {
  const { connection } = useConnection();
  return useQuery({
    queryKey: ["demo-upcoming-bookings", wallet.toBase58()],
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
        commitment: "confirmed",
        filters: [
          { memcmp: { offset: GUEST_OFFSET, bytes: wallet.toBase58() } },
        ],
      });
      const now = Date.now();
      return accounts
        .map(({ account }) => decodeEscrowAccount(account.data))
        .filter(
          (escrow) =>
            escrow !== null &&
            escrow.guest === wallet.toBase58() &&
            escrow.rentTime * 1000 > now,
        ).length;
    },
  });
};

const ForgetDialog = ({
  wallet,
  open,
  onOpenChange,
}: {
  wallet: PublicKey;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const { forget } = useDemoWallet();
  const upcoming = useUpcomingBookings(wallet, open);
  const count = upcoming.data ?? 0;
  const [forgetting, setForgetting] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="demo-wallet-forget">
        <DemoWalletBadge />
        <DialogTitle className="mt-3">Forget this demo wallet?</DialogTitle>
        <DialogDescription className="mt-1">
          It lives only in this browser, so it cannot be recovered.
        </DialogDescription>
        {count > 0 ? (
          <p
            role="alert"
            className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            You have {count} upcoming booking{count === 1 ? "" : "s"}. Cancel{" "}
            {count === 1 ? "it" : "them"} first so{" "}
            {count === 1 ? "its" : "their"} dates are free again and{" "}
            {count === 1 ? "its" : "their"} test USDC comes back.
          </p>
        ) : upcoming.isError ? (
          <p role="alert" className="mt-4 text-sm text-muted-foreground">
            We couldn&apos;t check for upcoming bookings. Any you leave stay
            booked until check-in.
          </p>
        ) : null}
        <div className="mt-6 grid grid-cols-2 gap-2">
          {count > 0 ? (
            <Button asChild variant="outline" size="lg">
              <Link href="/bookings" onClick={() => onOpenChange(false)}>
                Go to My Bookings
              </Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="lg"
              className="cursor-pointer"
              onClick={() => onOpenChange(false)}
            >
              Keep it
            </Button>
          )}
          <Button
            variant="destructive"
            size="lg"
            className="cursor-pointer"
            disabled={forgetting || upcoming.isPending}
            onClick={async () => {
              setForgetting(true);
              try {
                await forget();
                onOpenChange(false);
              } finally {
                setForgetting(false);
              }
            }}
          >
            Forget wallet
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/**
 * The nav's wallet control for the demo wallet: "Demo" and the short
 * address, with balances, the demo's links and "Forget demo wallet" in
 * place of Disconnect.
 */
const DemoWalletMenu = ({ wallet }: { wallet: PublicKey }) => {
  const { setVisible } = useWalletModal();
  const [copied, setCopied] = useState(false);
  const [forgetOpen, setForgetOpen] = useState(false);
  const address = wallet.toBase58();

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            className="cursor-pointer tabular-nums"
            data-testid="wallet-menu-trigger"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={DEMO_WALLET_ICON} alt="" className="size-4 rounded-sm" />
            <span className="max-sm:sr-only">Demo</span>
            <span className="sr-only"> wallet</span>
            <span aria-hidden="true" className="max-sm:hidden">
              ·
            </span>
            <span className="font-mono">{shortenAddress(address)}</span>
            <ChevronDown aria-hidden="true" className="opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="flex items-center justify-between">
            <span className="font-semibold text-foreground">Demo wallet</span>
            <span>Test money</span>
          </DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void navigator.clipboard?.writeText(address).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            {copied ? (
              <Check aria-hidden="true" className="text-emerald-700" />
            ) : (
              <Copy aria-hidden="true" />
            )}
            <span className="font-mono">{shortenAddress(address)}</span>
            <span
              aria-live="polite"
              className="ml-auto text-xs text-muted-foreground"
            >
              {copied ? "Copied" : "Copy"}
            </span>
          </DropdownMenuItem>
          <Balances wallet={wallet} />
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/bookings">
              <CalendarDays aria-hidden="true" />
              My Bookings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a
              href={explorerUrl("address", address)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ArrowUpRight aria-hidden="true" />
              View on Solana Explorer
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={DEMO_PATH}>
              <Info aria-hidden="true" />
              How this demo works
            </Link>
          </DropdownMenuItem>
          {/* The key stays in this browser: choosing the demo wallet again
              in the picker brings the same wallet back. */}
          <DropdownMenuItem onSelect={() => setVisible(true)}>
            <ArrowLeftRight aria-hidden="true" />
            Change wallet
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive [&_svg]:text-destructive"
            onSelect={() => setForgetOpen(true)}
          >
            <Trash2 aria-hidden="true" />
            Forget demo wallet
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ForgetDialog
        wallet={wallet}
        open={forgetOpen}
        onOpenChange={setForgetOpen}
      />
    </>
  );
};

export default DemoWalletMenu;
