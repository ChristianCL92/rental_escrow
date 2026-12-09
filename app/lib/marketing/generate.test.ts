import { describe, expect, it } from "bun:test";
import { getPropertyById } from "../properties";
import type { GenerateTextArgs } from "../llm";
import {
  buildPrompt,
  generateMarketingCopy,
  readCopy,
  SYSTEM,
} from "./generate";

const room01 = getPropertyById("room-001")!;

const IG =
  "Wake up to the mountain range from Room 01. #nature #getaway #andes";
const WA =
  "Hola, la Room 01 tiene vista a la cordillera por 30 USDC. ¿Te reservamos una noche?";

/** A fake model call that answers from a script and records every prompt. */
const scripted = (...answers: string[]) => {
  const calls: GenerateTextArgs[] = [];
  const generate = async (args: GenerateTextArgs) => {
    calls.push(args);
    const next = answers.shift();
    if (next === undefined) throw new Error("unexpected extra call");
    return next;
  };
  return { calls, generate };
};

describe("buildPrompt", () => {
  it("states the property, the USDC price and only the requested channels", () => {
    const prompt = buildPrompt(room01, "  Weekend getaway  ", ["whatsapp"]);
    expect(prompt).toContain("Property: Room 01");
    expect(prompt).toContain("Price: 30 USDC per night");
    expect(prompt).toContain("Campaign notes: Weekend getaway\n");
    expect(prompt).toContain('"whatsapp_message_es"');
    expect(prompt).not.toContain('"instagram_caption"');
  });

  it("says none for empty notes", () => {
    expect(buildPrompt(room01, "   ", ["instagram"])).toContain(
      "Campaign notes: none",
    );
  });
});

describe("readCopy", () => {
  it("returns only the requested channels", () => {
    const attempt = readCopy(
      JSON.stringify({ instagram_caption: IG, whatsapp_message_es: WA }),
      ["whatsapp"],
    );
    expect(attempt).toEqual({ ok: true, copy: { whatsapp_message_es: WA } });
  });
});

describe("generateMarketingCopy", () => {
  it("returns the first valid answer without retrying", async () => {
    const model = scripted(JSON.stringify({ instagram_caption: IG }));
    const result = await generateMarketingCopy(room01, "", ["instagram"], {
      generate: model.generate,
    });
    expect(result.ok).toBe(true);
    expect(result.retried).toBe(false);
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].system).toBe(SYSTEM);
  });

  it("retries once with the validation errors quoted back", async () => {
    const problems: [string, number][] = [];
    const model = scripted(
      JSON.stringify({ instagram_caption: "Too short" }),
      JSON.stringify({ instagram_caption: IG }),
    );
    const result = await generateMarketingCopy(room01, "", ["instagram"], {
      generate: model.generate,
      onInvalid: (problem, attempt) => problems.push([problem, attempt]),
    });
    expect(result).toEqual({
      ok: true,
      copy: { instagram_caption: IG },
      retried: true,
      raw: JSON.stringify({ instagram_caption: IG }),
    });
    expect(model.calls).toHaveLength(2);
    expect(model.calls[1].prompt).toContain(
      "Your previous response failed validation with these errors:",
    );
    expect(model.calls[1].prompt).toContain(problems[0][0]);
    expect(problems.map(([, attempt]) => attempt)).toEqual([1]);
  });

  it("gives up after the retry fails too", async () => {
    const model = scripted("not json", "still not json");
    const result = await generateMarketingCopy(room01, "", ["instagram"], {
      generate: model.generate,
    });
    expect(result).toEqual({
      ok: false,
      problem: "the response was not valid JSON",
      retried: true,
      raw: "still not json",
    });
    expect(model.calls).toHaveLength(2);
  });
});
