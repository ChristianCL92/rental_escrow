"use client";

import { ComponentProps, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Button } from "@/components/ui/button";
import { DEMO_WALLET_ICON, DemoWalletName } from "@/lib/demo-wallet/adapter";
import { cn } from "@/lib/utils";
import { useDemoWallet } from "./DemoWalletProvider";

type TryDemoWalletButtonProps = Omit<
  ComponentProps<typeof Button>,
  "onClick" | "children"
> & { label?: ReactNode };

/**
 * "Try with a demo wallet": the only thing, apart from choosing it in the
 * wallet picker, that creates a demo wallet. Renders nothing when the demo
 * wallet is off or already connected.
 */
const TryDemoWalletButton = ({
  label = "Try with a demo wallet",
  className,
  disabled,
  ...props
}: TryDemoWalletButtonProps) => {
  const { enabled, isDemo, start, setup } = useDemoWallet();
  const { connecting, wallet } = useWallet();
  if (!enabled || isDemo) return null;
  const busy =
    setup.phase === "connecting" ||
    (connecting && wallet?.adapter.name === DemoWalletName);

  return (
    <Button
      type="button"
      {...props}
      className={cn("cursor-pointer", className)}
      disabled={disabled || busy}
      onClick={start}
      data-testid="try-demo-wallet"
    >
      {busy ? (
        <Loader2 aria-hidden="true" className="animate-spin" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={DEMO_WALLET_ICON} alt="" className="size-4 rounded-sm" />
      )}
      {label}
    </Button>
  );
};

export default TryDemoWalletButton;
