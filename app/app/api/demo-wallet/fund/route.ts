import { NextRequest } from "next/server";
import { handleFund } from "@/lib/server/demo-wallet/handler";

/**
 * Fill a new demo wallet with devnet SOL and test USDC from the project's
 * funding wallet. Answers 404 unless DEMO_WALLET_ENABLED is set on devnet.
 */
export const POST = (req: NextRequest) => handleFund(req);
