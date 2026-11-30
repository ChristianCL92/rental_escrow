import type { PublicKey } from "@solana/web3.js";

/**
 * The in-app confirmations the demo wallet waits for before it signs a
 * step that moves test USDC. The adapter asks with `request` and awaits
 * the answer; the <DemoWalletApprovals/> dialog shows `current()` and
 * answers it. One question is shown at a time, in order.
 */

export type ApprovalRequest =
  | {
      kind: "deposit";
      wallet: PublicKey;
      apartmentId: number;
      /** Test USDC base units moving into escrow. */
      amount: bigint;
      /** Check-in instant, Unix seconds (the refund deadline). */
      rentTime: number;
    }
  | {
      kind: "refund";
      wallet: PublicKey;
      apartmentId: number;
      escrow: PublicKey;
    };

export interface PendingApproval {
  id: number;
  request: ApprovalRequest;
}

export interface ApprovalQueue {
  /** Resolves true when the guest confirms, false when they decline. */
  request(request: ApprovalRequest): Promise<boolean>;
  /** The question on screen, or null. */
  current(): PendingApproval | null;
  answer(id: number, approved: boolean): void;
  /** Declines every open question, e.g. when the wallet disconnects. */
  declineAll(): void;
  subscribe(listener: () => void): () => void;
}

export const createApprovalQueue = (): ApprovalQueue => {
  let nextId = 1;
  const queue: (PendingApproval & { resolve: (ok: boolean) => void })[] = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  // A stable snapshot object per question, as useSyncExternalStore needs.
  let snapshot: PendingApproval | null = null;
  const refresh = () => {
    const head = queue[0];
    snapshot =
      head && snapshot?.id === head.id
        ? snapshot
        : head
          ? { id: head.id, request: head.request }
          : null;
    notify();
  };

  return {
    request: (request) =>
      new Promise<boolean>((resolve) => {
        queue.push({ id: nextId++, request, resolve });
        refresh();
      }),
    current: () => snapshot,
    answer: (id, approved) => {
      const index = queue.findIndex((entry) => entry.id === id);
      if (index < 0) return;
      const [entry] = queue.splice(index, 1);
      entry.resolve(approved);
      refresh();
    },
    declineAll: () => {
      for (const entry of queue.splice(0)) entry.resolve(false);
      refresh();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
