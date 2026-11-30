import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { ApprovalRequest, createApprovalQueue } from "./approvals";

const deposit: ApprovalRequest = {
  kind: "deposit",
  wallet: Keypair.generate().publicKey,
  apartmentId: 1,
  amount: BigInt(90_000_000),
  rentTime: 1_800_000_000,
};

describe("the confirmation queue", () => {
  test("shows one question at a time and resolves each with its answer", async () => {
    const queue = createApprovalQueue();
    let changes = 0;
    queue.subscribe(() => changes++);

    const first = queue.request(deposit);
    const second = queue.request({ ...deposit, apartmentId: 2 });
    const shown = queue.current()!;
    expect(shown.request.apartmentId).toBe(1);
    // A stable snapshot until the question changes.
    expect(queue.current()).toBe(shown);

    queue.answer(shown.id, true);
    expect(await first).toBe(true);
    expect(queue.current()!.request.apartmentId).toBe(2);
    queue.answer(queue.current()!.id, false);
    expect(await second).toBe(false);
    expect(queue.current()).toBeNull();
    expect(changes).toBe(4);
  });

  test("declineAll answers every open question with no", async () => {
    const queue = createApprovalQueue();
    const answers = [queue.request(deposit), queue.request(deposit)];
    queue.declineAll();
    expect(await Promise.all(answers)).toEqual([false, false]);
    expect(queue.current()).toBeNull();
  });

  test("a stale answer is ignored", async () => {
    const queue = createApprovalQueue();
    const answer = queue.request(deposit);
    queue.answer(999, true);
    expect(queue.current()).not.toBeNull();
    queue.answer(queue.current()!.id, false);
    expect(await answer).toBe(false);
  });
});
