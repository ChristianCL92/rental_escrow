# AGENTS.md

Rules for agents working on El Solar, a Solana devnet rental escrow (Anchor program plus Next.js app), that the code does not make obvious.

## Network and money

- Target devnet only, never mainnet: `SOLANA_NETWORK` in `app/lib/solana/network.ts` is devnet, and the demo wallet and its funding route refuse any RPC whose genesis hash is not `DEVNET_GENESIS_HASH`.
- Treat the `NEXT_PUBLIC_USDC_MINT_ADDRESS` mint as the only payment token.
  The Anchor program does not pin the mint yet, so never rely on it to reject another mint.
- Only the property owner can call `release_payment`: `initialize` requires `OWNER_PUBKEY` (`programs/rental_escrow/src/constants.rs`) and the escrow stores it as `owner_address`.

## Secrets

- Never bring the program owner / mint-authority key or the demo funding wallet key (`DEMO_FUNDER_SECRET_KEY`) into the sandbox, a repo file, logs or chat.
- The funding wallet must be a key made only for funding, never the owner or mint-authority key.

## App behavior

- `NEXT_PUBLIC_DEMO_WALLET` turns the demo wallet on only when it is exactly `on`; `DEMO_WALLET_ENABLED` (server) accepts `1`, `true`, `on` or `yes`, case-insensitive.
- `release_payment` and `cancel_booking` both close the escrow account.
  My Bookings shows open stays from the guest's on-chain escrows and paid-out stays from the Supabase `bookings` table (status `released`), so a payout must be recorded there to appear.
