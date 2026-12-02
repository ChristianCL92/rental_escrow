import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import useRentalProgram, { EscrowInfo } from "./useRentalProgram";
import useBookingAPI from "./useBookingAPI";
import { PublicKey } from "@solana/web3.js";
import { ApiError } from "@/lib/booking/errors";
import { releaseReport } from "@/lib/booking/release";

const useEscrowQueries = () => {
  const queryClient = useQueryClient();
  const { releasePayment, program, isOwner, fromUSDCAmount } =
    useRentalProgram();
  const { recordRelease } = useBookingAPI();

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

  // A payout closes the escrow, so paid-out stays are counted from the
  // database, where the payout is recorded.
  const releasedQuery = useQuery<number>({
    queryKey: ["released-count"],
    queryFn: async () => {
      const response = await fetch("/api/bookings/released");
      if (!response.ok) {
        throw new ApiError("Could not count completed stays", response.status);
      }
      const { count } = await response.json();
      return count;
    },
    enabled: !!isOwner,
    staleTime: 30 * 1000,
  });

  const recordMutation = useMutation({
    mutationFn: recordRelease,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["released-count"] });
    },
  });

  /** Pays the owner out of the escrow, then records the payout. */
  const releaseMutation = useMutation({
    mutationFn: async (escrow: EscrowInfo) => {
      const txSignature = await releasePayment({
        apartmentId: escrow.apartmentId,
        guestAddress: escrow.guestAddress,
      });
      return releaseReport(escrow, txSignature);
    },
    onSuccess: (report) => {
      queryClient.invalidateQueries({ queryKey: ["escrows"] });
      recordMutation.mutate(report);
    },
  });

  return {
    escrows: escrowsQuery.data ?? [],
    isLoading: escrowsQuery.isLoading,
    isError: escrowsQuery.isError,
    error: escrowsQuery.error,
    refetch: () => {
      void releasedQuery.refetch();
      return escrowsQuery.refetch();
    },

    /** Stays paid out, or undefined while unknown. */
    releasedCount: releasedQuery.data,

    releasePayment: releaseMutation.mutate,
    isReleasing: releaseMutation.isPending,
    releaseError: releaseMutation.error,

    /** The payout went through but recording it failed. */
    recordError: recordMutation.error,
    isRecording: recordMutation.isPending,
    retryRecord: () => {
      if (recordMutation.variables) {
        recordMutation.mutate(recordMutation.variables);
      }
    },
  };
};

export default useEscrowQueries;
