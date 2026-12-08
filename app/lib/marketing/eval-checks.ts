import { stripFences } from "@/lib/marketing/schema";
import {
  CHANNEL_RULES,
  readCopy,
  type Channel,
} from "@/lib/marketing/generate";
import type { Property } from "@/app/types/property";

/**
 * The code graders of the marketing eval (evals/marketing/). Plain rules with
 * the same answer every time and no API calls, so CI covers them with
 * `bun run test:unit`. Meaning (invented amenities, natural Spanish) is left to the AI judge
 * in evals/marketing/judge.ts.
 */

export type Grade = "pass" | "fail" | "n/a";

export interface CheckResult {
  result: Grade;
  /** One line saying what failed, or what was checked. */
  why: string;
}

export interface CodeChecks {
  format: CheckResult;
  price: CheckResult;
  place: CheckResult;
  room_name: CheckResult;
}

export const CODE_CHECK_NAMES = [
  "format",
  "price",
  "place",
  "room_name",
] as const satisfies readonly (keyof CodeChecks)[];

/** Output field name to the text the model wrote for it. */
export type CopyTexts = Partial<Record<string, string>>;

const pass = (why: string): CheckResult => ({ result: "pass", why });
const fail = (why: string): CheckResult => ({ result: "fail", why });
const notApplicable = (why: string): CheckResult => ({ result: "n/a", why });

/**
 * The text of each requested channel, read leniently: copy that broke the
 * format rules can still be checked for price and place, as long as the answer
 * is a JSON object. Returns null when there is no JSON object to read.
 */
export const extractTexts = (
  raw: string,
  channels: Channel[],
): CopyTexts | null => {
  let json: unknown;
  try {
    json = JSON.parse(stripFences(raw));
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return null;
  }
  const texts: CopyTexts = {};
  for (const channel of channels) {
    const field = CHANNEL_RULES[channel].field;
    const value = (json as Record<string, unknown>)[field];
    if (typeof value === "string") {
      texts[field] = value;
    }
  }
  return texts;
};

/** Format rules: the live answer checker, marketingCopySchema included. */
export const checkFormat = (raw: string, channels: Channel[]): CheckResult => {
  const attempt = readCopy(raw, channels);
  return attempt.ok
    ? pass("meets marketingCopySchema and has every requested channel")
    : fail(attempt.problem);
};

const CURRENCY_SYMBOLS = /[€$£¥₱₡]/gu;

/**
 * Words for other currencies. "USD" needs the word boundary so that "USDC"
 * itself does not match.
 */
const OTHER_CURRENCIES =
  /\b(?:EUR|euros?|USD|US dollars?|dollars?|d[oó]lares?|pesos?|COP)\b/giu;

const USDC_AMOUNTS = /(\d+(?:[.,]\d+)?)\s*USDC\b/giu;

/**
 * The price must be quoted as "N USDC" with N the nightly price, with no
 * currency symbol, no other currency and no other USDC amount. Regression
 * guard for 3ff9137, where copy said "30 €".
 */
export const checkPrice = (texts: CopyTexts, price: number): CheckResult => {
  const expected = `${price} USDC`;
  const problems: string[] = [];
  for (const [field, text = ""] of Object.entries(texts)) {
    const symbols = text.match(CURRENCY_SYMBOLS) ?? [];
    const others = text.match(OTHER_CURRENCIES) ?? [];
    const amounts = [...text.matchAll(USDC_AMOUNTS)].map((match) =>
      Number(match[1].replace(",", ".")),
    );

    if (symbols.length > 0) {
      problems.push(`${field}: currency symbol ${symbols.join(" ")}`);
    }
    if (others.length > 0) {
      problems.push(`${field}: other currency "${others.join('", "')}"`);
    }
    const wrong = amounts.filter((amount) => amount !== price);
    if (wrong.length > 0) {
      problems.push(
        `${field}: quotes ${wrong.map((amount) => `${amount} USDC`).join(", ")}, expected ${expected}`,
      );
    }
    if (!amounts.includes(price)) {
      problems.push(`${field}: "${expected}" not quoted`);
    }
  }
  return problems.length === 0
    ? pass(`quotes "${expected}" with no other currency`)
    : fail(problems.join("; "));
};

/**
 * El Solar is in the Colombian Andes. Matches anywhere, so hashtags such as
 * #VisitSpain and #EspañaRural count. "Spanish" and "español" do not match:
 * the WhatsApp message is meant to be in Spanish.
 */
const WRONG_PLACE = /spain|espa[ñn]a/iu;

export const checkPlace = (texts: CopyTexts): CheckResult => {
  const problems: string[] = [];
  for (const [field, text = ""] of Object.entries(texts)) {
    const words = text.split(/\s+/).filter((word) => WRONG_PLACE.test(word));
    if (words.length > 0) {
      problems.push(`${field}: ${words.join(" ")}`);
    }
  }
  return problems.length === 0
    ? pass("no mention of Spain")
    : fail(`places the guesthouse in Spain (${problems.join("; ")})`);
};

/** Lower case, accents removed, single spaces: "Habitación" reads as "habitacion". */
const fold = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

/**
 * The names copy may use for a listing: the name the site shows, or a form the
 * owner accepts. "Room 02" is also "Habitación 02" or "Cuarto 02" (Colombian
 * Spanish); "Cave apartment" is also "apartamento cueva" or the hashtag
 * "#CaveApartment".
 */
export const acceptedNames = (name: string): string[] => {
  const room = /^room (\d+)$/.exec(fold(name.trim()));
  if (room) {
    return [`Room ${room[1]}`, `Habitación ${room[1]}`, `Cuarto ${room[1]}`];
  }
  if (fold(name.trim()) === "cave apartment") {
    return ["Cave apartment", "apartamento cueva", "#CaveApartment"];
  }
  return [name];
};

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `name` as a whole phrase: "Room 02" is not found in "Room 021". */
const namePattern = (name: string): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(fold(name))}(?![\\p{L}\\p{N}])`,
    "u",
  );

/**
 * Every channel names the listing, ignoring case, accents and spacing, by one
 * of its accepted names (see acceptedNames). Anything vaguer, such as "cave
 * escape", "cave-style apartment" or "cueva subterránea", fails: guests book
 * by that name.
 */
export const checkRoomName = (texts: CopyTexts, name: string): CheckResult => {
  const names = acceptedNames(name);
  const patterns = names.map(namePattern);
  const missing = Object.entries(texts)
    .filter(([, text = ""]) => !patterns.some((p) => p.test(fold(text))))
    .map(([field]) => field);
  const all = names.map((n) => `"${n}"`);
  const quoted =
    all.length === 1
      ? all[0]
      : `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]}`;
  return missing.length === 0
    ? pass(`names ${quoted}`)
    : fail(`${quoted} missing from ${missing.join(", ")}`);
};

/**
 * The checks that read the copy's text: price, place and listing name. Shared
 * by runCodeChecks and the offline re-grade of saved answers
 * (evals/marketing/rescore.ts).
 */
export const runContentChecks = (
  property: Property,
  texts: CopyTexts,
): Omit<CodeChecks, "format"> => {
  if (Object.keys(texts).length === 0) {
    const why = "no channel text to check";
    return {
      price: notApplicable(why),
      place: notApplicable(why),
      room_name: notApplicable(why),
    };
  }
  return {
    price: checkPrice(texts, property.pricePerNight),
    place: checkPlace(texts),
    room_name: checkRoomName(texts, property.name),
  };
};

/** Every code check for one final answer of the generator. */
export const runCodeChecks = (
  property: Property,
  channels: Channel[],
  raw: string,
): CodeChecks => ({
  format: checkFormat(raw, channels),
  ...runContentChecks(property, extractTexts(raw, channels) ?? {}),
});
