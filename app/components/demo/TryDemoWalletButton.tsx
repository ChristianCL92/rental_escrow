"use client";

import { ComponentProps } from "react";
import ConnectWalletButton from "@/components/wallet/ConnectWalletButton";

/**
 * The demo wallet's call to action. Rendered only when DEMO_WALLET_ENABLED
 * is on; until the demo wallet adapter exists it opens the wallet picker.
 */
const TryDemoWalletButton = ({
  label = "Try with a demo wallet",
  ...props
}: ComponentProps<typeof ConnectWalletButton>) => (
  <ConnectWalletButton {...props} label={label} />
);

export default TryDemoWalletButton;
