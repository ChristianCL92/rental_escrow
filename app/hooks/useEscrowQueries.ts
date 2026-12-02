import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import useRentalProgram, { EscrowInfo } from "./useRentalProgram";
import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  BookingCounts,
  fetchBookingCounts,
  recordPayouts,
  recordRelease,
  releaseAndRecord,
  ReleaseReport,
  stillUnrecorded,
  UnrecordedPayout,
} from "@/lib/booking/release";

const useEscrowQueries = () => {
  const queryClient = useQueryClient();
  const { releasePayment, program, isOwner, fromUSDCAmount } =
    useRentalProgram();

  const escrowsQuery = useQuery<EscrowInfo[]>({
    queryKey: ["escrows"],
    queryFn: async () => {
      if (!program) {
        throw new Error("Program not initialized");
      }

      const accounts = await program?.account.escrowAccount.all();

      const now = Date.now();

      return accounts.map((account) => {
        const data = account.account;
        const checkInDate = new Date(data.rentTime.toNumber() * 1000);

        return {
          publicKey: account.publicKey,
          apartmentId: data.apartmentId.toNumber(),
          amount: fromUSDCAmount(data.amount),
          ownerAddress: new PublicKey(data.ownerAddress),
          guestAddress: new PublicKey(data.guestAddress),
          checkInDate,
          rentStarted: data.rentStarted,
          rentEnded: data.rentEnded,
          canRelease: !data.rentEnded && checkInDate.getTime() <= now,
        };
      });
    },
    enabled: !!program && isOwner,
    staleTime: 30 * 1000,
    retry: (failureCount, error) => {
      if (
        error instanceof Error &&
        error.message === "Program not initialized"
      ) {
        return false;
      }
      return failureCount < 3;
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10000),
  });

  // A payout closes the escrow, so finished and paid-out stays are counted
  // from the database.
  const countsQuery = useQuery<BookingCounts>({
    queryKey: ["booking-counts"],
    queryFn: () => fetchBookingCounts(),
    enabled: !!isOwner,
    staleTime: 30 * 1000,
  });

  // Every payout that went through but is not recorded yet, so each one can
  // be retried until it is.
  const [unrecorded, setUnrecorded] = useState<UnrecordedPayout[]>([]);
  const settle = (sent: ReleaseReport[], failed: UnrecordedPayout[]) => {
    setUnrecorded((current) => stillUnrecorded(current, sent, failed));
    queryClient.invalidateQueries({ queryKey: ["booking-counts"] });
  };

  /** Pays the owner out of the escrow, then records the payout. */
  const releaseMutation = useMutation({
    mutationFn: (escrow: EscrowInfo) =>
      releaseAndRecord(
        escrow,
        () =>
          releasePayment({
            apartmentId: escrow.apartmentId,
            guestAddress: escrow.guestAddress,
          }),
        recordRelease,
      ),
    onSuccess: (failed) => {
      queryClient.invalidateQueries({ queryKey: ["escrows"] });
      settle([], failed);
    },
  });

  const retryMutation = useMutation({
    mutationFn: (reports: ReleaseReport[]) =>
      recordPayouts(reports, recordRelease),
    onSuccess: (failed, reports) => settle(reports, failed),
  });

  return {
    escrows: escrowsQuery.data ?? [],
    isLoading: escrowsQuery.isLoading,
    isError: escrowsQuery.isError,
    error: escrowsQuery.error,
    refetch: () => {
      void countsQuery.refetch();
      return escrowsQuery.refetch();
    },

    /** Database counts for the admin tiles, or undefined while unknown. */
    counts: countsQuery.data,

    releasePayment: releaseMutation.mutate,
    isReleasing: releaseMutation.isPending,
    releaseError: releaseMutation.error,

    /** Payouts that went through but could not be recorded. */
    unrecorded,
    isRecording: retryMutation.isPending,
    retryRecord: () => {
      if (unrecorded.length > 0) {
        retryMutation.mutate(unrecorded.map((payout) => payout.report));
      }
    },
  };
};

export default useEscrowQueries;
