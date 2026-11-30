"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "@solana/wallet-adapter-react";
import { addDays, format } from "date-fns";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  checkInCalendarDate,
  formatDeadline,
  USDC_DECIMALS,
} from "@/lib/booking/escrow";
import { nightsLabel } from "@/lib/booking/stay-summary";
import {
  BOOKING_FEE_LAMPORTS,
  BOOKING_RENT_LAMPORTS,
  CANCEL_FEE_LAMPORTS,
  formatTestSol,
  formatTestUsdc,
} from "@/lib/demo-wallet/amounts";
import type {
  ApprovalRequest,
  PendingApproval,
} from "@/lib/demo-wallet/approvals";
import {
  getPriceByApartmentId,
  getPropertyNameByApartmentId,
} from "@/lib/properties";
import { shortenAddress } from "@/lib/solana/address";
import { decodeEscrowAccount } from "@/lib/solana/escrow-account";
import useNow from "@/hooks/useNow";
import { useDemoWallet } from "./DemoWalletProvider";
import { DemoWalletBadge } from "./DemoWalletBadge";
import { demoApprovals } from "./instance";

const noServerApproval = () => null;

/** What the stay is, from the room, the check-in instant and the amount. */
const describeStay = (apartmentId: number, rentTime: number, units: bigint) => {
  const usdc = Number(units) / 10 ** USDC_DECIMALS;
  const nights = Math.round(usdc / getPriceByApartmentId(apartmentId));
  const checkInAt = new Date(rentTime * 1000);
  const checkIn = checkInCalendarDate(checkInAt);
  const checkOut = addDays(checkIn, nights);
  return {
    room: getPropertyNameByApartmentId(apartmentId),
    usdc,
    nights,
    checkInAt,
    dates: `${format(checkIn, "MMM d")} - ${format(checkOut, "MMM d, yyyy")}`,
  };
};

const Row = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 font-medium">{children}</dd>
  </div>
);

const WhyHere = () => (
  <p className="mt-4 rounded-md bg-muted p-3 text-xs text-muted-foreground">
    A wallet app like Phantom would ask you to approve this. Your demo wallet
    signs inside this browser, so El Solar asks you here instead.
  </p>
);

const Deposit = ({
  request,
}: {
  request: Extract<ApprovalRequest, { kind: "deposit" }>;
}) => {
  const now = useNow();
  const stay = describeStay(
    request.apartmentId,
    request.rentTime,
    request.amount,
  );
  const refundable = stay.checkInAt.getTime() > now;
  return (
    <>
      <DialogTitle className="mt-3">Confirm payment</DialogTitle>
      <DialogDescription className="mt-1">
        Your demo wallet is about to pay into escrow.
      </DialogDescription>
      <p className="mt-4 text-3xl font-bold" data-testid="demo-approval-amount">
        {formatTestUsdc(stay.usdc)}
      </p>
      <dl className="mt-3 divide-y border-y">
        <Row label="Stay">
          {stay.room} · {stay.dates} · {nightsLabel(stay.nights)}
        </Row>
        <Row label="Goes to">Escrow account, not the host</Row>
        <Row label="Full refund">
          {refundable
            ? `Until ${formatDeadline(stay.checkInAt)}`
            : `None: the cancellation deadline (${formatDeadline(stay.checkInAt)}) has already passed, so it can't be cancelled`}
        </Row>
        <Row label="Network costs">
          {formatTestSol(BOOKING_FEE_LAMPORTS)} in fees, plus{" "}
          {formatTestSol(BOOKING_RENT_LAMPORTS)} held for the escrow accounts
          and returned when the booking closes
        </Row>
        <Row label="From">
          Demo wallet{" "}
          <span className="font-mono">
            {shortenAddress(request.wallet.toBase58())}
          </span>
        </Row>
      </dl>
      <WhyHere />
    </>
  );
};

const Refund = ({
  request,
}: {
  request: Extract<ApprovalRequest, { kind: "refund" }>;
}) => {
  const { connection } = useConnection();
  const escrow = useQuery({
    queryKey: ["demo-refund-escrow", request.escrow.toBase58()],
    queryFn: async () => {
      const account = await connection.getAccountInfo(
        request.escrow,
        "confirmed",
      );
      return account ? decodeEscrowAccount(account.data) : null;
    },
    retry: 1,
  });
  const data = escrow.data;
  const stay = data
    ? describeStay(request.apartmentId, data.rentTime, data.amount)
    : null;
  return (
    <>
      <DialogTitle className="mt-3">Cancel booking and refund?</DialogTitle>
      <DialogDescription className="mt-1">
        {stay
          ? `${stay.room} · ${stay.dates}`
          : getPropertyNameByApartmentId(request.apartmentId)}
      </DialogDescription>
      <dl className="mt-4 divide-y border-y">
        <Row label="Back to you">
          {stay
            ? `${formatTestUsdc(stay.usdc)} to your demo wallet`
            : escrow.isPending
              ? "Checking the escrow..."
              : "All the test USDC in this booking's escrow"}
        </Row>
        <Row label="Also returned">
          {formatTestSol(BOOKING_RENT_LAMPORTS)} held for the escrow accounts
        </Row>
        <Row label="Network fee">{formatTestSol(CANCEL_FEE_LAMPORTS)}</Row>
        <Row label="Dates">Free again for other guests</Row>
      </dl>
      <WhyHere />
    </>
  );
};

const confirmLabel = (request: ApprovalRequest) =>
  request.kind === "deposit"
    ? `Pay ${formatTestUsdc(Number(request.amount) / 10 ** USDC_DECIMALS)}`
    : "Cancel and refund";

const cancelLabel = (request: ApprovalRequest) =>
  request.kind === "deposit" ? "Cancel" : "Keep booking";

const ApprovalDialog = ({ pending }: { pending: PendingApproval }) => {
  const { id, request } = pending;
  const answer = (approved: boolean) => demoApprovals.answer(id, approved);
  return (
    <Dialog open onOpenChange={(open) => !open && answer(false)}>
      <DialogContent data-testid="demo-approval">
        <DemoWalletBadge />
        {request.kind === "deposit" ? (
          <Deposit request={request} />
        ) : (
          <Refund request={request} />
        )}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="lg"
            className="cursor-pointer"
            onClick={() => answer(false)}
          >
            {cancelLabel(request)}
          </Button>
          <Button
            size="lg"
            className="cursor-pointer"
            onClick={() => answer(true)}
          >
            {confirmLabel(request)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/**
 * The demo wallet's approval screen: the deposit and refund confirmations,
 * shown exactly where a wallet app would pop up. Everything it says is read
 * from the transaction being signed (or, for a refund, its escrow), so it
 * cannot describe one thing while the wallet signs another.
 */
const DemoWalletApprovals = () => {
  const { enabled } = useDemoWallet();
  const pending = useSyncExternalStore(
    demoApprovals.subscribe,
    demoApprovals.current,
    noServerApproval,
  );
  if (!enabled || !pending) return null;
  return <ApprovalDialog key={pending.id} pending={pending} />;
};

export default DemoWalletApprovals;
