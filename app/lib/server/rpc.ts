import { SOLANA_RPC_ENDPOINT } from "@/lib/solana/network";

/**
 * The RPC endpoint the server talks to: the public endpoint of the app's
 * cluster, unless SOLANA_RPC_URL points the server at a dedicated one (for
 * when the public endpoint rate limits Vercel's shared IPs). Server-only:
 * the browser keeps using the public endpoint.
 */
export const serverRpcEndpoint = (
  env: Record<string, string | undefined> = process.env,
): string => env.SOLANA_RPC_URL?.trim() || SOLANA_RPC_ENDPOINT;
