import { DEMO_WALLET_ICON } from "@/lib/demo-wallet/adapter";
import { cn } from "@/lib/utils";

/** "El Solar demo wallet" with its sun icon, heading the demo wallet's screens. */
export const DemoWalletBadge = ({ className }: { className?: string }) => (
  <p
    className={cn(
      "inline-flex items-center gap-2 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase",
      className,
    )}
  >
    {/* A data URI icon, the same one the wallet picker shows. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={DEMO_WALLET_ICON} alt="" className="size-5 rounded" />
    El Solar demo wallet
  </p>
);
