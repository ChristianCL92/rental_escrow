import { describe, expect, test } from "bun:test";
import { clientIp } from "@/lib/client-ip";
import { serverRpcEndpoint } from "./rpc";

describe("the server's RPC endpoint", () => {
  test("is the public devnet endpoint by default", () => {
    expect(serverRpcEndpoint({})).toBe("https://api.devnet.solana.com");
    expect(serverRpcEndpoint({ SOLANA_RPC_URL: "  " })).toBe(
      "https://api.devnet.solana.com",
    );
  });

  test("SOLANA_RPC_URL switches it to a dedicated endpoint", () => {
    expect(
      serverRpcEndpoint({ SOLANA_RPC_URL: "https://devnet.example.com/key " }),
    ).toBe("https://devnet.example.com/key");
  });
});

describe("the caller's IP", () => {
  test("is the first x-forwarded-for entry", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" })),
    ).toBe("203.0.113.7");
  });

  test("falls back to one shared bucket without the header", () => {
    expect(clientIp(new Headers())).toBe("anonymous");
    expect(clientIp(new Headers({ "x-forwarded-for": "" }))).toBe("anonymous");
  });
});
