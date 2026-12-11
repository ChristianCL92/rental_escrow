import { generateText, LlmError, type GenerateTextArgs } from "@/lib/llm";
import type { CallRecord, CallRole, ThrottleEvent } from "./results";

/**
 * Paid model calls for the eval scripts (run.ts, rejudge.ts): each goes
 * through lib/llm.ts, records its tokens and time, and backs off on 429 / 529.
 */

/** Anthropic's own limits still apply: keep at most this many calls in flight. */
export const MAX_CONCURRENCY = 3;
const MAX_BUSY_RETRIES = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One model call through lib/llm.ts, recording its tokens and time, and
 * backing off on 429 / 529 (provider rate limit or overload).
 */
export const measuredCall = async (
  role: CallRole,
  args: GenerateTextArgs,
  calls: CallRecord[],
  throttled: ThrottleEvent[],
): Promise<string> => {
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    try {
      return await generateText({
        ...args,
        onUsage: (usage) =>
          calls.push({
            role,
            input_tokens: usage.inputTokens,
            output_tokens: usage.outputTokens,
            ms: Math.round(performance.now() - started),
          }),
      });
    } catch (error) {
      if (
        error instanceof LlmError &&
        error.isUpstreamBusy &&
        attempt < MAX_BUSY_RETRIES
      ) {
        const wait =
          Math.min(60_000, 2_000 * 2 ** attempt) +
          Math.round(Math.random() * 1_000);
        throttled.push({ role, status: error.status, wait_ms: wait });
        process.stderr.write(
          `  ${role} throttled (${error.status}), waiting ${Math.round(wait / 1000)} s\n`,
        );
        await sleep(wait);
        continue;
      }
      throw error;
    }
  }
};

export const describeError = (error: unknown): string =>
  error instanceof LlmError
    ? `LlmError${error.status === null ? "" : ` ${error.status}`}: ${error.message}`
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error);

/** Runs tasks with at most `limit` in flight, keeping their order in the output. */
export const pool = async <T>(
  tasks: (() => Promise<T>)[],
  limit: number,
): Promise<T[]> => {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker),
  );
  return results;
};
