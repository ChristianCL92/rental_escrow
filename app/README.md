# Frontend: Rental Escrow UI

This is the Next.js frontend for the Rental Escrow system. It provides a web interface for guests to create escrows and owners to release payments.

**See [../README.md](../README.md) for full project context and quick start.**

## Tech Stack

- **Next.js 16** (React 19, App Router)
- **TypeScript** for type safety
- **Tailwind CSS** + shadcn/ui for styling
- **@solana/wallet-adapter-react** for wallet integration
- **@coral-xyz/anchor** for on-chain program interaction
- **@tanstack/react-query** for server state & caching
- **date-fns** for date handling

## Directory Structure

```
app/
├── hooks/
│   ├── useRentalProgram.ts      # Anchor program calls, PDA derivation
│   ├── useEscrowQueries.ts      # React Query hooks for escrow data
│   └── useGuestBookings.ts      # Guest booking queries
├── provider/
│   ├── QueryProvider.tsx        # React Query setup
│   └── SolanaWalletProvider.tsx # Wallet adapter setup
├── components/
│   ├── BookingCard.tsx
│   ├── GuestBookings.tsx
│   ├── PropertyCard.tsx
│   ├── NavBar.tsx
│   └── ui/                      # shadcn/ui components
├── lib/
│   ├── idl/rental_escrow.json   # Program IDL (auto-generated)
│   ├── types/rental_escrow.ts   # TypeScript bindings (auto-generated)
│   ├── properties.ts            # Property data
│   ├── llm.ts                   # Anthropic call, single swappable seam
│   ├── marketing/schema.ts      # Zod output contract for generated copy
│   ├── marketing/generate.ts    # Prompt, answer checks and retry (route + eval)
│   ├── marketing/eval-checks.ts # Code graders for the marketing eval
│   ├── ratelimit.ts             # Upstash limiters (bookings, marketing, demo wallet)
│   └── utils.ts                 # Helper functions
├── app/
│   ├── tools/marketing/page.tsx           # Marketing copy generator UI
│   └── api/marketing/generate/route.ts    # HTTP endpoint for the generator
├── evals/marketing/             # Paid eval of the marketing copy generator
├── proxy.ts                     # Per-route rate limiting (Next 16 middleware)
└── page.tsx, layout.tsx         # Root pages
```

## Getting Started

### 1. Install dependencies

```bash
npm install
# or
bun install
```

### 2. Set environment variables

Create `.env.local` in the `app/` directory:

```env
NEXT_PUBLIC_OWNER_ADDRESS=<owner_solana_pubkey>
NEXT_PUBLIC_USDC_MINT_ADDRESS=<usdc_mint_address>
# Optional: offer the demo wallet (also needs DEMO_WALLET_ENABLED on the server)
# NEXT_PUBLIC_DEMO_WALLET=on
```

### 3. Run dev server

```bash
npm run dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser.

## Key Features

### Wallet Integration

Uses `@solana/wallet-adapter-react` with browser-based wallets (Phantom, Solflare, etc.). The `SolanaWalletProvider` wraps the entire app.
The cluster is the `SOLANA_NETWORK` constant in `lib/solana/network.ts` (devnet), which the provider, explorer links and badge all read.
Off mainnet the nav and booking card show a "Test network - no real money" badge, which disappears when that constant is `mainnet-beta`.

### Booking Flow (`components/BookingCard.tsx`)

- Explains the escrow rules before payment; the wording mirrors `cancel_booking.rs` and `release_payment.rs` through `lib/booking/escrow.ts`.
- Shows each step: the free "Sign to reserve" message signature, then the two wallet approvals. Maps raw wallet, Anchor and API errors to plain language with `lib/booking/errors.ts`, and keeps the raw text behind "Details".
- If the payment's confirmation times out or the connection drops, `lib/booking/settle.ts` polls the chain until the escrow appears or the blockhash has expired; only then are the held dates released, otherwise the pending booking is kept.
- On phones (below the `md` breakpoint) the calendar shows one month at a time, and `components/booking/PhoneBookingBar.tsx` pins the price and a "Check dates" button to the bottom of the page; once dates are picked it shows the stay and total (`lib/booking/stay-summary.ts`) next to a Book button that runs the card's own booking. Tablets and desktops keep two months and no bar.
- E2E tests drive it with an injected Wallet Standard wallet and a mocked RPC (`e2e/fixtures/`), so no browser extension or funded wallet is needed.

### Demo Wallet (`lib/demo-wallet/`, `components/demo-wallet/`)

- With `NEXT_PUBLIC_DEMO_WALLET=on`, `SolanaWalletProvider` lists one adapter, `DemoWalletAdapter`, next to the Wallet Standard wallets, so booking, My Bookings and receipts work with it unchanged.
- The adapter is the signing policy (`policy.ts`): El Solar messages and the escrow account setup are signed silently, the payment and the refund wait for `DemoWalletApprovals`, anything else is refused. Declining throws the standard user-rejected wallet error, so the existing error copy applies.
- `DemoWalletProvider` funds a new demo wallet through `/api/demo-wallet/fund` the first time it connects and drives the "Preparing your demo wallet" panel.
- The e2e suite runs a second dev server on port 3100 with the flag on (Playwright project `demo-wallet`, specs in `e2e/demo-wallet/`), started only when that project runs (`--project=demo-wallet` or no `--project` filter); the default server keeps it off.

### Escrow Queries (`useEscrowQueries.ts`)

- Fetches all escrow accounts owned by the current user (if owner)
- Mutations for releasing payments; after each payout it reports the payout transaction to `PATCH /api/bookings` (status `released`), through `lib/booking/release.ts`. Every payout that could not be recorded is kept, and the admin page's "Try again" resends all of them
- Reads `GET /api/bookings/counts`, since a payout closes the escrow: "Completed" is the paid stays past check-out (paid out or not, as in My Bookings), and "Total Bookings" adds the paid-out stays to the open escrows
- Cache invalidation on success using React Query

### Program Interaction (`useRentalProgram.ts`)

- Initializes Anchor Provider with connected wallet
- Derives PDAs for escrow accounts: `[b"escrow", guest_pubkey, apartment_id_le_u64]`
- Converts between UI amounts and USDC integers (USDC_DECIMALS = 6)
- Encapsulates all Anchor RPC calls

### Marketing Copy Generation (`/tools/marketing`)

Client page → `POST /api/marketing/generate` → Anthropic, via a TanStack
`useMutation`. Three pieces, deliberately separated:

- **`lib/llm.ts`** — the only file that knows a provider exists. Exposes one
  function, `generateText({ system, prompt })`, and reads `ANTHROPIC_API_KEY`
  from `process.env` at call time. Distinct `LlmError`s for refusal, token
  truncation, empty content, non-2xx and network failure, so the route can map
  them to different statuses (429/529 upstream → 503, everything else → 502).
- **`lib/marketing/schema.ts`** — the Zod output contract. Strips markdown
  fences, then enforces 20–200 characters ending in 3–5 hashtags (Instagram)
  and 20–400 characters in Spanish ending in a question mark (WhatsApp).
  Covered by `bun run test:unit`.
- **`lib/marketing/generate.ts`**: builds the prompt from the property plus
  notes, requests only the selected channels, validates, and retries **once**
  with the validation errors appended. Shared by the route and the eval in
  `evals/marketing/`, so the eval measures exactly what the site sends.
- **`app/api/marketing/generate/route.ts`**: parses the request, calls the
  generator, and maps the outcome to HTTP: a second validation failure is a 502.

The generator also checks that every requested channel came back and drops
any that were not requested; the schema alone cannot do this, since it has no
idea what the caller asked for.

Nothing is persisted. `max_tokens` is coupled to the effort setting in
`llm.ts`: at low effort a retry uses ~165 of 1000 tokens, at medium ~828, so
raising effort without raising `max_tokens` would truncate the retry.

### Token Account Management

Uses `@solana/spl-token` to:

- Create associated token accounts idempotently
- Transfer USDC between accounts
- Handle token account authority and delegation

## Development Workflows

### Run dev server with hot reload

```bash
npm run dev
```

### Build for production

```bash
npm run build
npm start
```

### Lint code

```bash
npm run lint
```

## Code Patterns

### Using Escrow Queries

```tsx
import useEscrowQueries from "@/hooks/useEscrowQueries";

export default function AdminPanel() {
  const { escrows, isLoading, releasePayment } = useEscrowQueries();

  return (
    <div>
      {escrows.map((escrow) => (
        <button
          key={escrow.publicKey.toString()}
          onClick={() => releasePayment(escrow)}
        >
          Release Payment
        </button>
      ))}
    </div>
  );
}
```

### Creating an Escrow

```tsx
const { createEscrow, createEscrowTokenAccount, OWNER_ADDRESS } =
  useRentalProgram();

// First, create the token account
const tokenAccountSig = await createEscrowTokenAccount(apartmentId);

// Then, create the escrow and transfer USDC
const escrowSig = await createEscrow({
  apartmentId,
  amount: 500, // UI amount (converted to USDC internally)
  checkInDate: new Date("2025-01-15"),
  ownerAddress: OWNER_ADDRESS,
  usdcMint,
});
```

## Styling

This project uses **Tailwind CSS** with the shadcn/ui component library. Customize colors and theme in `app/globals.css`.

## Testing

### Manual testing

1. Connect wallet to frontend
2. Create an escrow (guest side)
3. Wait for check-in date to pass
4. Release payment (owner side)
5. Verify USDC transfer on Solana Explorer

### Automated testing

```bash
bun run test:unit   # Bun's test runner, scoped to lib/ and evals/
bun run test:e2e    # Playwright (requires: npx playwright install)
```

The marketing copy eval (`evals/marketing/`, paid) is not part of either: see
[`evals/marketing/README.md`](evals/marketing/README.md) for how and where to
run it.

`test:unit` is scoped to `lib` and `evals` on purpose: unscoped, Bun's runner would also
collect the Playwright specs under `e2e/` and choke on their imports. CI runs `bun test lib` today; switching it to `bun run test:unit`, so `evals/` runs too, is a follow-up the owner makes. `test:unit`
covers the marketing output contract in `lib/marketing/schema.ts` (hashtag
counting, the Spanish heuristic, fence stripping, channel selection), the generator's retry in `lib/marketing/generate.ts`, the eval's code graders in `lib/marketing/eval-checks.ts`, the eval's judge parsing and scoring in `evals/marketing/`, the
booking error mapping, escrow wording, payment settling and the phone bar's stay summary in `lib/booking/`, the network
constants in `lib/solana/network.ts`, and the demo wallet's adapter, signing policy, key storage and funding step in `lib/demo-wallet/`.

`*.test.ts` is excluded in `tsconfig.json`, since `next build` typechecks and
would otherwise fail on the `bun:test` import. Adding `@types/bun` would let
that exclusion be dropped.

## Troubleshooting

**"Program not initialized" error**

- Ensure `.env.local` has correct `NEXT_PUBLIC_OWNER_ADDRESS` and `NEXT_PUBLIC_USDC_MINT_ADDRESS`
- Verify the Anchor program is deployed and IDL matches

**Wallet not connecting**

- Ensure browser extension wallet is installed and unlocked
- Check correct Solana cluster is selected in wallet (devnet/mainnet-beta)
- Try refreshing the page and reconnecting

**Token amount mismatch**

- USDC has 6 decimals; always use `toUSDCAmount()`/`fromUSDCAmount()` helpers in `useRentalProgram.ts`

## Learn More

- [Next.js Documentation](https://nextjs.org/docs)
- [Anchor Book](https://www.anchor-lang.com/docs/intro)
- [Solana Web3.js](https://solana-labs.github.io/solana-web3.js/)
- [React Query Documentation](https://tanstack.com/query/latest)

## Related

- On-chain program: [../programs/rental_escrow/README.md](../programs/rental_escrow/README.md)
