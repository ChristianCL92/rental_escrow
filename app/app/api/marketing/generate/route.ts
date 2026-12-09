import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LlmError } from "@/lib/llm";
import { getPropertyById } from "@/lib/properties";
import { formatIssues } from "@/lib/marketing/schema";
import { CHANNELS, generateMarketingCopy } from "@/lib/marketing/generate";

/**
 * Generates marketing copy for one property. Deliberately public: bounded by
 * the per-route rate limit in proxy.ts, the max_tokens cap in lib/llm.ts, and
 * the spend cap in the provider console. Nothing is persisted. The prompt,
 * the answer checks and the retry live in lib/marketing/generate.ts, shared
 * with the eval in evals/marketing/.
 */

const requestSchema = z.object({
  propertyId: z.string().min(1, "is required"),
  channels: z
    .array(z.enum(CHANNELS))
    .min(1, "must select at least one channel"),
  // Capped because it lands in the prompt and the caller is unauthenticated.
  notes: z.string().max(2000, "must be at most 2000 characters").default(""),
});

export const POST = async (request: NextRequest) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Expected a JSON body." },
      { status: 400 },
    );
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: formatIssues(parsed.error) },
      { status: 400 },
    );
  }

  const { propertyId, notes } = parsed.data;
  const channels = [...new Set(parsed.data.channels)];

  const property = getPropertyById(propertyId);
  if (!property) {
    return NextResponse.json({ error: "Unknown property." }, { status: 404 });
  }

  try {
    const result = await generateMarketingCopy(property, notes, channels, {
      // Logged server-side only: the problem string can contain generated copy.
      onInvalid: (problem, attempt) =>
        console.error(
          attempt === 1
            ? "marketing copy failed validation, retrying:"
            : "marketing copy failed validation after retry:",
          problem,
        ),
    });
    if (result.ok) {
      return NextResponse.json(result.copy);
    }

    return NextResponse.json(
      { error: "The generated copy did not meet the format rules." },
      { status: 502 },
    );
  } catch (error) {
    if (error instanceof LlmError) {
      console.error("marketing generation failed:", error.message);
      return error.isUpstreamBusy
        ? NextResponse.json(
            { error: "The copy generator is busy. Try again shortly." },
            { status: 503 },
          )
        : NextResponse.json(
            { error: "Could not reach the copy generator." },
            { status: 502 },
          );
    }

    console.error("unexpected marketing generation error:", error);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
};
