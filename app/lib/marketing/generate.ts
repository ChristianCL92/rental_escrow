import { generateText, type GenerateTextArgs } from "@/lib/llm";
import {
  formatIssues,
  marketingCopySchema,
  stripFences,
  type MarketingCopy,
} from "@/lib/marketing/schema";
import type { Property } from "@/app/types/property";

/**
 * The marketing copy generator: prompt, answer checking and the one retry.
 * Shared by the live route (app/api/marketing/generate/route.ts) and the eval
 * (evals/marketing/), so the eval measures exactly what the site sends.
 */

export const CHANNELS = ["instagram", "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Per-channel output field and the rule the model is given for it. The rules
 * are the prose form of the constraints in marketingCopySchema; if one moves,
 * move the other, or every generation burns its retry before failing.
 */
export const CHANNEL_RULES = {
  instagram: {
    field: "instagram_caption",
    rule: '"instagram_caption": an English Instagram caption of 20 to 200 characters that ends with 3 to 5 hashtags and nothing after them.',
  },
  whatsapp: {
    field: "whatsapp_message_es",
    rule: '"whatsapp_message_es": a WhatsApp message written in Spanish, 20 to 400 characters, ending with a question mark and nothing after it.',
  },
} as const satisfies Record<
  Channel,
  { field: keyof MarketingCopy; rule: string }
>;

export const SYSTEM = [
  "You write short marketing copy for a rural guesthouse in the Colombian Andes.",
  "Return ONLY a JSON object containing exactly the requested keys.",
  "No markdown fences, no commentary, no extra keys.",
].join(" ");

export const buildPrompt = (
  property: Property,
  notes: string,
  channels: Channel[],
): string => {
  const trimmed = notes.trim();
  return [
    `Property: ${property.name}`,
    `Price: ${property.pricePerNight} USDC per night`,
    `Description: ${property.description}`,
    "",
    `Campaign notes: ${trimmed === "" ? "none" : trimmed}`,
    "",
    // Stays are paid in USDC on chain, and the rest of the site renders prices
    // as "30 USDC". Left to itself the model reaches for a local currency and
    // writes "30 €", which is simply the wrong price on every channel.
    "Stays are paid in USDC. Quote the price exactly as given above. Never convert it to another currency and never use a currency symbol.",
    "",
    "Return a JSON object with exactly these keys:",
    ...channels.map((channel) => `- ${CHANNEL_RULES[channel].rule}`),
  ].join("\n");
};

/** The second prompt, quoting the first answer's validation errors back. */
export const buildRetryPrompt = (prompt: string, problem: string): string =>
  [
    prompt,
    "",
    "Your previous response failed validation with these errors:",
    problem,
    "",
    "Return a corrected JSON object that satisfies every constraint.",
  ].join("\n");

export type Attempt =
  | { ok: true; copy: MarketingCopy }
  | { ok: false; problem: string };

/**
 * Unwraps, parses and validates one model response. Every failure is reported
 * as a single line the retry prompt can quote back to the model.
 */
export const readCopy = (raw: string, channels: Channel[]): Attempt => {
  let json: unknown;
  try {
    json = JSON.parse(stripFences(raw));
  } catch {
    return { ok: false, problem: "the response was not valid JSON" };
  }

  const result = marketingCopySchema.safeParse(json);
  if (!result.success) {
    return { ok: false, problem: formatIssues(result.error) };
  }

  // The schema only knows that at least one channel must be present, because
  // it cannot know which were asked for. The caller does, so it checks here
  // that every requested channel came back.
  const missing = channels.filter(
    (channel) => result.data[CHANNEL_RULES[channel].field] === undefined,
  );
  if (missing.length > 0) {
    return {
      ok: false,
      problem: missing
        .map((channel) => `${CHANNEL_RULES[channel].field}: is missing`)
        .join("; "),
    };
  }

  // Return only what was asked for, so an unrequested channel the model threw
  // in cannot reach the UI as a card the user never selected.
  const copy: MarketingCopy = {};
  for (const channel of channels) {
    const field = CHANNEL_RULES[channel].field;
    copy[field] = result.data[field];
  }
  return { ok: true, copy };
};

export interface GenerateCopyOptions {
  /** The model call. Defaults to lib/llm.ts; the eval wraps it to measure. */
  generate?: (args: GenerateTextArgs) => Promise<string>;
  /** Called when an answer fails validation, before retrying or giving up. */
  onInvalid?: (problem: string, attempt: 1 | 2) => void;
}

export type GenerateCopyResult =
  | { ok: true; copy: MarketingCopy; retried: boolean; raw: string }
  | { ok: false; problem: string; retried: true; raw: string };

/**
 * Asks for copy, and on a validation failure asks once more with the errors
 * quoted back. LlmError from the model call propagates to the caller.
 */
export const generateMarketingCopy = async (
  property: Property,
  notes: string,
  channels: Channel[],
  { generate = generateText, onInvalid }: GenerateCopyOptions = {},
): Promise<GenerateCopyResult> => {
  const prompt = buildPrompt(property, notes, channels);

  const firstRaw = await generate({ system: SYSTEM, prompt });
  const first = readCopy(firstRaw, channels);
  if (first.ok) {
    return { ok: true, copy: first.copy, retried: false, raw: firstRaw };
  }
  onInvalid?.(first.problem, 1);

  const secondRaw = await generate({
    system: SYSTEM,
    prompt: buildRetryPrompt(prompt, first.problem),
  });
  const second = readCopy(secondRaw, channels);
  if (second.ok) {
    return { ok: true, copy: second.copy, retried: true, raw: secondRaw };
  }
  onInvalid?.(second.problem, 2);

  return { ok: false, problem: second.problem, retried: true, raw: secondRaw };
};
