import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { fundingDeps } from "./deps";
import { fundDemoWallet, FundingDeps } from "./funding-service";

/** The JSON body, or null when there is none or it is not JSON. */
const readJson = async (req: NextRequest): Promise<unknown> => {
  try {
    return await req.json();
  } catch {
    return null;
  }
};

/**
 * POST /api/demo-wallet/fund: fill a new demo wallet with devnet SOL and
 * test USDC from the project's funding wallet. Answers 404 unless
 * DEMO_WALLET_ENABLED is set on devnet.
 */
export const handleFund = async (
  req: NextRequest,
  deps: FundingDeps = fundingDeps(),
): Promise<NextResponse> => {
  try {
    const body = await readJson(req);
    const { status, body: payload } = await fundDemoWallet(
      { body, ip: clientIp(req.headers) },
      deps,
    );
    return NextResponse.json(payload, { status });
  } catch (error) {
    console.error("Fund demo wallet error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
};
