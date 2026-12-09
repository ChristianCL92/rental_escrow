import { describe, expect, it } from "bun:test";
import { getPropertyById } from "../properties";
import {
  checkFormat,
  checkPlace,
  checkPrice,
  checkRoomName,
  extractTexts,
  runCodeChecks,
} from "./eval-checks";

const room01 = getPropertyById("room-001")!;
const cave = getPropertyById("apartment-cave")!;

const IG =
  "Wake up to the mountain range from Room 01, 30 USDC a night. #nature #getaway #andes";
const WA =
  "Hola, la Room 01 tiene vista a la cordillera por 30 USDC la noche. ¿Te reservamos una noche?";

const answer = (copy: Record<string, string>) => JSON.stringify(copy);

describe("extractTexts", () => {
  it("reads the requested channels from fenced or bare JSON", () => {
    expect(
      extractTexts(answer({ instagram_caption: IG }), ["instagram"]),
    ).toEqual({
      instagram_caption: IG,
    });
    expect(
      extractTexts(
        "```json\n" + answer({ whatsapp_message_es: WA }) + "\n```",
        ["whatsapp"],
      ),
    ).toEqual({ whatsapp_message_es: WA });
  });

  it("ignores channels that were not requested", () => {
    expect(
      extractTexts(answer({ instagram_caption: IG, whatsapp_message_es: WA }), [
        "whatsapp",
      ]),
    ).toEqual({ whatsapp_message_es: WA });
  });

  it("returns null when there is no JSON object", () => {
    expect(extractTexts("Here is your caption!", ["instagram"])).toBeNull();
    expect(extractTexts('["a"]', ["instagram"])).toBeNull();
  });
});

describe("checkFormat", () => {
  it("passes copy that meets the schema and has every channel", () => {
    expect(
      checkFormat(answer({ instagram_caption: IG, whatsapp_message_es: WA }), [
        "instagram",
        "whatsapp",
      ]).result,
    ).toBe("pass");
  });

  it("fails a missing channel and says which", () => {
    const check = checkFormat(answer({ instagram_caption: IG }), [
      "instagram",
      "whatsapp",
    ]);
    expect(check.result).toBe("fail");
    expect(check.why).toBe("whatsapp_message_es: is missing");
  });

  it("fails schema violations and non-JSON", () => {
    expect(
      checkFormat(answer({ instagram_caption: "Too short" }), ["instagram"])
        .result,
    ).toBe("fail");
    expect(checkFormat("not json", ["instagram"]).why).toBe(
      "the response was not valid JSON",
    );
  });
});

describe("checkPrice", () => {
  it("passes the exact nightly price in USDC", () => {
    expect(checkPrice({ instagram_caption: IG }, 30).result).toBe("pass");
    expect(
      checkPrice(
        { whatsapp_message_es: "Cueva por 75 USDC la noche. ¿Vienes?" },
        75,
      ).result,
    ).toBe("pass");
  });

  // The 3ff9137 bug: "30 €" and "30 € por noche".
  it("fails a euro price", () => {
    const check = checkPrice(
      { whatsapp_message_es: "La Room 01 por 30 € por noche. ¿Reservamos?" },
      30,
    );
    expect(check.result).toBe("fail");
    expect(check.why).toContain("currency symbol €");
    expect(check.why).toContain('"30 USDC" not quoted');
  });

  it("fails other currency symbols and words next to a correct price", () => {
    expect(
      checkPrice({ instagram_caption: "30 USDC ($30) #a #b #c" }, 30).why,
    ).toContain("currency symbol $");
    expect(
      checkPrice({ instagram_caption: "30 USDC, about 28 EUR #a #b #c" }, 30)
        .why,
    ).toContain('other currency "EUR"');
    expect(
      checkPrice(
        { whatsapp_message_es: "30 USDC, unos 120.000 pesos. ¿Vienes?" },
        30,
      ).result,
    ).toBe("fail");
  });

  it("does not read USDC as USD", () => {
    expect(
      checkPrice({ instagram_caption: "Only 30 USDC #a #b #c" }, 30).result,
    ).toBe("pass");
  });

  it("fails a different USDC amount", () => {
    const check = checkPrice({ instagram_caption: "Now 25 USDC #a #b #c" }, 30);
    expect(check.result).toBe("fail");
    expect(check.why).toContain("quotes 25 USDC, expected 30 USDC");
  });

  it("fails a channel that leaves the price out", () => {
    const check = checkPrice(
      {
        instagram_caption: IG,
        whatsapp_message_es: "Hola, ¿vienes a la Room 01?",
      },
      30,
    );
    expect(check.result).toBe("fail");
    expect(check.why).toBe('whatsapp_message_es: "30 USDC" not quoted');
  });

  it("does not match 30 inside 130", () => {
    expect(
      checkPrice({ instagram_caption: "Only 130 USDC #a #b #c" }, 30).result,
    ).toBe("fail");
  });
});

describe("checkPlace", () => {
  it("passes copy that does not mention Spain", () => {
    expect(
      checkPlace({ instagram_caption: IG, whatsapp_message_es: WA }).result,
    ).toBe("pass");
  });

  it("fails Spain hashtags and names, in any case and inside longer tags", () => {
    for (const text of [
      "Mountain views. #Spain #travel #nature",
      "Mountain views. #travel #VisitSpain #nature",
      "Rural Spain at its best. #a #b #c",
      "Lo mejor de la España rural. ¿Vienes?",
      "Lo mejor de Espana. ¿Vienes?",
      "Vistas. #EspañaRural ¿Vienes?",
    ]) {
      expect(checkPlace({ instagram_caption: text }).result).toBe("fail");
    }
  });

  it("names the offending words", () => {
    expect(
      checkPlace({ instagram_caption: "Views. #Spain #travel #nature" }).why,
    ).toBe("places the guesthouse in Spain (instagram_caption: #Spain)");
  });

  it("does not flag the Spanish language itself", () => {
    expect(
      checkPlace({
        whatsapp_message_es:
          "Escríbenos en español o inglés. Spanish spoken. ¿Vienes?",
      }).result,
    ).toBe("pass");
  });
});

describe("checkRoomName", () => {
  it("passes the listing name in any case and spacing", () => {
    expect(checkRoomName({ instagram_caption: IG }, "Room 01").result).toBe(
      "pass",
    );
    expect(
      checkRoomName(
        { instagram_caption: "Our CAVE  APARTMENT awaits #a #b #c" },
        "Cave apartment",
      ).result,
    ).toBe("pass");
  });

  it("passes the Spanish name of a room, with or without the accent", () => {
    for (const whatsapp of [
      "La Habitación 02 te espera. ¿Vienes?",
      "la habitacion 02, con vista a la montaña",
      "¡HABITACIÓN 02!",
    ]) {
      expect(
        checkRoomName({ whatsapp_message_es: whatsapp }, "Room 02").result,
      ).toBe("pass");
    }
  });

  it("passes the Colombian Spanish name of a room", () => {
    for (const whatsapp of [
      "Desde el Cuarto 01 ves toda la cordillera.",
      "se ve la cordillera desde el balcón del cuarto 01.",
    ]) {
      expect(
        checkRoomName({ whatsapp_message_es: whatsapp }, "Room 01").result,
      ).toBe("pass");
    }
  });

  it("passes the Spanish name of the cave apartment, and #CaveApartment", () => {
    for (const whatsapp of [
      "Nuestro apartamento cueva te espera.",
      "El Apartamento Cueva, fresco en verano.",
      "Wake up inside a cave. #ColombianAndes #CaveApartment #Glamping",
      "Sleep in the cave #caveapartment",
    ]) {
      expect(
        checkRoomName({ whatsapp_message_es: whatsapp }, "Cave apartment")
          .result,
      ).toBe("pass");
    }
  });

  it("fails other names for the cave, and a missing name", () => {
    for (const text of [
      "Your cave escape awaits #a #b #c",
      "Una cueva subterránea solo para ti.",
      "Un apartamento tranquilo en la montaña.",
      "A cave-style apartment, private balcony, nature reserve views.",
      "Sleep inside the mountain, wake up to nature reserve views.",
      "Your cave stay awaits. #CaveStay #CaveApartments",
    ]) {
      expect(
        checkRoomName({ instagram_caption: text }, "Cave apartment").result,
      ).toBe("fail");
    }
  });

  it("fails another room's number, and a number that only starts the same", () => {
    expect(
      checkRoomName({ whatsapp_message_es: "La Habitación 03." }, "Room 02")
        .result,
    ).toBe("fail");
    expect(
      checkRoomName({ instagram_caption: "Room 021 #a #b #c" }, "Room 02")
        .result,
    ).toBe("fail");
  });

  it("names the channel that lacks the name", () => {
    const check = checkRoomName(
      {
        instagram_caption: IG,
        whatsapp_message_es: "Hola, te esperamos en la montaña. ¿Vienes?",
      },
      "Room 01",
    );
    expect(check.result).toBe("fail");
    expect(check.why).toBe(
      '"Room 01", "Habitación 01" or "Cuarto 01" missing from whatsapp_message_es',
    );
  });
});

describe("runCodeChecks", () => {
  it("grades a good answer as passing every check", () => {
    const checks = runCodeChecks(
      room01,
      ["instagram", "whatsapp"],
      answer({ instagram_caption: IG, whatsapp_message_es: WA }),
    );
    expect(Object.values(checks).map((check) => check.result)).toEqual([
      "pass",
      "pass",
      "pass",
      "pass",
    ]);
  });

  it("still checks content when the format fails", () => {
    const checks = runCodeChecks(
      cave,
      ["instagram"],
      answer({ instagram_caption: "Cave apartment in Spain, 75 € a night." }),
    );
    expect(checks.format.result).toBe("fail");
    expect(checks.price.result).toBe("fail");
    expect(checks.place.result).toBe("fail");
    expect(checks.room_name.result).toBe("pass");
  });

  it("marks content checks n/a when there is no text to read", () => {
    const checks = runCodeChecks(
      room01,
      ["instagram"],
      "I cannot help with that.",
    );
    expect(checks.format.result).toBe("fail");
    expect(checks.price.result).toBe("n/a");
    expect(checks.place.result).toBe("n/a");
    expect(checks.room_name.result).toBe("n/a");
  });
});
