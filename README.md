# El Solar - Vacation Rentals on Solana

A fullstack vacation rental dApp for a family property in the Colombian Andes. Guests book stays and pay with USDC through a trustless escrow system on Solana without middleman.

**Monorepo root.** Frontend setup and component architecture in [app/README.md](./app/README.md); the Anchor program in [programs/rental_escrow/README.md](./programs/rental_escrow/README.md).

## Overview

El Solar combines a **Next.js frontend**, an **Anchor/Rust smart contract** on Solana, and a **Supabase (PostgreSQL) backend** into a three-tier architecture where each layer has a distinct responsibility:

- **Blockchain (Solana):** Holds funds in escrow, enforces payment rules, handles releases and refunds via PDAs
- **Database (Supabase):** Prevents double bookings (exclusion constraints), tracks booking status, stores transaction signatures linking on-chain and off-chain data
- **Frontend (Next.js):** Orchestrates both. Wallet signing happens client-side, database operations run through server-side API routes

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend (Next.js 16)                     │
│  React 19 · TypeScript · Tailwind CSS · shadcn/ui           │
│  Wallet Adapter · Anchor Client · TanStack Query v5         │
├──────────────────────┬──────────────────────────────────────┤
│   Client-side        │   Server-side (API Routes)           │
│   Wallet signing     │   Supabase queries                   │
│   Blockchain reads   │   Booking CRUD                       │
│   PDA derivation     │   Availability checks                │
└──────────┬───────────┴───────────────┬──────────────────────┘
           │                           │
           ▼                           ▼
┌─────────────────────┐   ┌──────────────────────────────┐
│  Solana (devnet)    │   │  Supabase (PostgreSQL)       │
│                     │   │                              │
│  rental_escrow      │   │  bookings table              │
│  ├─ initialize      │   │  ├─ exclusion constraints    │
│  ├─ release_payment │   │  ├─ status tracking          │
│  └─ cancel_booking  │   │  └─ tx_signature linking     │
│                     │   │                              │
│  PDA escrow accounts│   │  Double-booking prevention   │
│  USDC token custody │   │  Off-chain booking records   │
└─────────────────────┘   └──────────────────────────────┘
```

## Features

- **Escrow-based payments** — Guest USDC is locked in a PDA-controlled escrow account until the check-in date, then released to the owner. No trust required.
- **Cancellation with refunds** — Guests can cancel before check-in. USDC is refunded via CPI, the escrow account is closed, and the PDA is freed for rebooking.
- **Double-booking prevention** — PostgreSQL exclusion constraints at the database level ensure no overlapping reservations per apartment, independent of the blockchain.
- **On-chain ↔ off-chain linking** — Transaction signatures are stored in Supabase, connecting every booking record to its Solana Explorer proof.
- **Property listings** — 4 rooms + 1 apartment with image carousels, feature lists, shared amenities, and per-night USDC pricing.
- **Guest bookings page** — Wallet-connected guests see their booking history with status categories (upcoming, active, completed) and direct links to Solana Explorer. Open bookings are read from their escrow on chain; paid-out stays, whose escrow the payout closed, from the database.
- **Admin dashboard** — Owner-only view of all active escrows with one-click payment release after check-in date. Each payout is then recorded as `released` in the database, once the server has checked the payout transaction on chain.
- **Marketing copy generator** — Writes an Instagram caption and a Spanish WhatsApp message for any listing from a one-line brief. The model's output is validated against a schema (length, hashtag count, language, closing question) and retried once before failing. No wallet needed — see [Marketing Copy Generator](#marketing-copy-generator).
- **SEO & Open Graph** — Metadata, OG images, and social preview tags for link sharing.
- **CI/CD** — GitHub Actions pipeline runs Anchor tests on every push/PR to `main`.

## Project Structure

```
rental_escrow/
├── README.md                              # This file
├── Anchor.toml                            # Anchor workspace config
├── .github/
│   └── workflows/
│       └── test.yml                       # CI: Anchor tests on push/PR
│
├── app/                                   # Next.js frontend
│   ├── app/
│   │   ├── layout.tsx                     # Root layout, providers, metadata
│   │   ├── page.tsx                       # Property listing page
│   │   ├── properties/[id]/page.tsx       # Individual property + booking
│   │   ├── bookings/page.tsx              # Guest bookings history
│   │   ├── admin/page.tsx                 # Owner dashboard (wallet-gated)
│   │   ├── tools/marketing/page.tsx       # Marketing copy generator (no wallet)
│   │   ├── demo/page.tsx                  # "How this demo works" explainer
│   │   ├── api/bookings/
│   │   │   ├── route.ts                   # POST, PATCH, DELETE bookings (wallet-signed; a payout report is checked on chain instead)
│   │   │   ├── availability/route.ts      # POST: check date conflicts
│   │   │   ├── booked-dates/route.ts      # GET: disabled calendar dates
│   │   │   ├── guest/route.ts             # GET: the signed-in wallet's bookings
│   │   │   ├── counts/route.ts            # GET: stays past check-out and stays paid out (admin counts)
│   │   │   └── session/route.ts           # POST: My Bookings sign-in
│   │   ├── api/marketing/
│   │   │   └── generate/route.ts          # POST: generate + validate copy
│   │   └── api/demo-wallet/
│   │       └── fund/route.ts              # POST: fund a new demo wallet (devnet)
│   ├── proxy.ts                           # Per-route rate limiting (Next 16 middleware)
│   ├── components/
│   │   ├── BookingCard.tsx                # Date picker + escrow creation
│   │   ├── demo-wallet/                   # Demo wallet UI: setup, confirmations, menu
│   │   ├── GuestBookings.tsx              # Booking card with cancel/view tx
│   │   ├── PropertyCard.tsx               # Property listing card
│   │   ├── ImageCarousel.tsx              # Multi-image viewer
│   │   ├── NavBar.tsx                     # Navigation + wallet button
│   │   ├── Footer.tsx                     # Real-site, marketing tool + social links
│   │   └── ui/                            # shadcn/ui primitives
│   ├── hooks/
│   │   ├── useRentalProgram.ts            # Anchor program, PDA derivation, RPCs
│   │   ├── useEscrowQueries.ts            # Admin: escrow reads + release mutation
│   │   ├── useGuestBookings.ts            # Guest: merged on-chain + DB data
│   │   └── useBookingAPI.ts               # Supabase API route calls
│   ├── provider/
│   │   ├── SolanaWalletProvider.tsx        # Wallet adapter config
│   │   └── QueryProvider.tsx              # TanStack Query setup
│   ├── lib/
│   │   ├── idl/rental_escrow.json         # Anchor IDL (auto-generated)
│   │   ├── types/rental_escrow.ts         # TypeScript program bindings
│   │   ├── properties.ts                  # Property data (5 listings)
│   │   ├── supabase/initSupabase.ts       # Server-side Supabase client
│   │   ├── llm.ts                         # Anthropic call, single swappable seam
│   │   ├── marketing/schema.ts            # Zod output contract for generated copy
│   │   ├── marketing/schema.test.ts       # Unit tests for the contract
│   │   ├── marketing/generate.ts          # Prompt, answer checks and retry (route + eval)
│   │   ├── marketing/eval-checks.ts       # Code graders for the marketing eval
│   │   ├── demo-wallet/                   # Demo wallet adapter, signing policy, key storage
│   │   ├── server/demo-wallet/            # Demo wallet funding service + tests
│   │   ├── ratelimit.ts                   # Upstash limiters (bookings, marketing, demo wallet)
│   │   └── utils.ts                       # Helpers
│   ├── evals/marketing/                   # Eval of the marketing copy generator (paid runs)
│   └── README.md                          # Frontend-specific docs
│
├── programs/rental_escrow/                # Anchor program (Rust)
│   ├── src/lib.rs                         # All instructions + state + errors
│   └── README.md                          # On-chain-specific docs
├── supabase/
│   └── schema.sql                         # Database schema (run in Supabase SQL Editor)
└── tests/
    └── rental_escrow.ts                   # Anchor/Mocha integration tests
```

## Prerequisites

- **Node.js** 20+ and **bun** (or npm)
- **Rust** (`rustup update`)
- **Solana CLI** 3.0+ (`solana --version`)
- **Anchor CLI** 0.31+ (`anchor --version`)
- A **Solana wallet** browser extension (Phantom, Solflare, etc.)

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/ChristianCL92/rental_escrow.git
cd rental_escrow
npm install && cd app && bun install && cd ..
```

### 2. Configure Solana

```bash
solana config set --url devnet
```

### 3. Build and deploy the program

```bash
anchor build
anchor deploy
```

Update the program ID in `Anchor.toml` and `app/lib/idl/rental_escrow.json` → `"address"` field if it changes.

### 4. Set environment variables

Create `app/.env.local`:

```env
# Client-side (exposed to browser)
NEXT_PUBLIC_OWNER_ADDRESS=<owner_solana_pubkey>
NEXT_PUBLIC_USDC_MINT_ADDRESS=<devnet_usdc_mint>
NEXT_PUBLIC_SUPABASE_URL=<supabase_project_url>

# Server-side only (never exposed to browser)
SUPABASE_SERVICE_ROLE_KEY=<supabase_service_role_key>
```

> For production (Vercel), set these in the dashboard under Settings → Environment Variables. `.env` files are local-only.

### 5. Run the frontend

```bash
cd app
bun dev
```

Open [http://localhost:3000](http://localhost:3000) and connect your wallet.

### 6. Test the booking flow

1. Connect a Solana wallet with devnet USDC, or, with `NEXT_PUBLIC_DEMO_WALLET` on, click "Try with a demo wallet"
2. Browse properties and select dates
3. Create an escrow (locks USDC on-chain + creates pending booking in DB)
4. After check-in date, the owner releases payment from the admin dashboard, which records the booking as released
5. Verify the transaction on [Solana Explorer](https://explorer.solana.com/?cluster=devnet)

## Developer Workflows

### Frontend

```bash
cd app
bun dev          # Dev server with hot reload
bun run build    # Production build
bun run lint     # ESLint
```

### On-Chain

```bash
anchor build     # Compile Rust program
anchor test      # Build + deploy to localnet + run tests
anchor deploy    # Deploy to configured cluster
```

After program changes, copy the updated IDL and TypeScript types:

```bash
cp target/idl/rental_escrow.json app/lib/idl/
cp target/types/rental_escrow.ts app/lib/types/
```

## Key Concepts

### Program Derived Addresses (PDAs)

Escrow accounts use seeds `[b"escrow", guest_pubkey, apartment_id_le_u64]`, ensuring one unique escrow per guest–apartment pair. The PDA acts as authority over the escrow's token account, enabling CPI transfers without a private key.

### Three-Tier Orchestration

Blockchain operations (wallet signing, escrow creation) must happen **client-side**. Database operations (booking records, availability checks) run through **server-side API routes** to protect Supabase credentials. The frontend orchestrates both in sequence — for example, a booking first creates a pending DB record, then submits the on-chain transaction, then updates the DB with the transaction signature.

### Token Flow

1. **Book:** Guest USDC → escrow token account (PDA authority)
2. **Release:** Escrow token account → owner token account (CPI with PDA signer seeds)
3. **Cancel:** Escrow token account → guest token account (refund CPI + account closure)

### React Query Caching

TanStack Query v5 manages all async state with stable `queryKey`s (`['escrows']`, `['guest-booking', wallet]`) and automatic cache invalidation on mutation success.

## CI/CD

GitHub Actions runs the full Anchor test suite on every push to `main` and on pull requests. The workflow installs Solana CLI, Anchor CLI, and uses a stored keypair secret (`SOLANA_KEYPAIR`) that matches the hardcoded owner pubkey in the program.

```
Push/PR to main → Install toolchain → Setup wallet → anchor test
```

## Environment Variables

| Variable                        | Scope  | Purpose                                    |
| ------------------------------- | ------ | ------------------------------------------ |
| `NEXT_PUBLIC_OWNER_ADDRESS`     | Client | Owner wallet for UI gating + program calls |
| `NEXT_PUBLIC_USDC_MINT_ADDRESS` | Client | USDC token mint on target cluster          |
| `NEXT_PUBLIC_SUPABASE_URL`      | Client | Supabase project URL                       |
| `SUPABASE_SERVICE_ROLE_KEY`     | Server | Supabase admin key (API routes only)       |
| `ANTHROPIC_API_KEY`             | Server | Marketing copy generation (never sent to the browser) |
| `UPSTASH_REDIS_REST_URL`        | Server | Rate limiting, used signatures, sessions   |
| `UPSTASH_REDIS_REST_TOKEN`      | Server | Rate limiting, used signatures, sessions   |
| `NEXT_PUBLIC_DEMO_WALLET`       | Client | Shows the demo wallet and its "Try with a demo wallet" buttons (`on`); off when unset |
| `DEMO_WALLET_ENABLED`           | Server | Turns on demo wallet funding (`true`); the route answers 404 without it |
| `DEMO_FUNDER_SECRET_KEY`        | Server | Funding wallet key: the `solana-keygen` JSON list of 64 numbers |
| `SOLANA_RPC_URL`                | Server | Optional dedicated devnet RPC for the server; defaults to the public devnet endpoint |
| `SOLANA_KEYPAIR`                | CI     | GitHub Actions secret for test wallet      |

Server-scoped variables have no `NEXT_PUBLIC_` prefix, so Next never inlines
them into the client bundle. If Upstash is unreachable the rate limiter fails
open and requests are allowed through, rather than taking the API down with it.
Signed booking requests fail closed instead: without Upstash the server cannot
tell a reused signature from a new one, so it refuses them.

## Demo Wallet

A visitor can try the whole guest side (book, see the booking, cancel for a refund) with a demo wallet: a key made in their browser and filled with test money by the server, so there is nothing to install and no crypto to own.
It is off unless `NEXT_PUBLIC_DEMO_WALLET` is `on` (the buttons and wording) and `DEMO_WALLET_ENABLED` is set (the funding route); with the client flag off the site behaves as if it did not exist.

- **Made on a click.** "Try with a demo wallet" (in the banner, the booking card and My Bookings) or choosing "El Solar demo wallet" in the wallet picker creates the key with `Keypair.generate()`; nothing is created on page load, and a reload only reconnects a key the browser already holds.
- **Kept in this browser.** The key lives in `localStorage` under `el-solar:demo-wallet:v1` and never leaves the browser; a browser that blocks storage gets "Demo wallet unavailable in this browser".
- **Devnet only.** The adapter refuses to connect unless the RPC's genesis hash is devnet's.
- **Signs silently, asks before money moves.** It signs El Solar's free messages and the escrow account setup by itself, shows an in-app confirmation before the payment into escrow (`initialize`) and the refund (`cancel_booking`), and refuses everything else ("The demo wallet only signs El Solar bookings."). The policy is `lib/demo-wallet/policy.ts`.
- **Shorter stays.** Demo wallets book at most 7 nights, checking in within the next 90 days; `POST /api/bookings` (the hold) and `PATCH /api/bookings` (confirming a payment whose hold ran out) enforce it for any address the funding route has funded, and the calendar shows it.
- **No top-ups.** Cancelling returns the test USDC and the account rent; "Forget demo wallet" in its menu deletes the key, after warning about upcoming bookings.

### Funding

`POST /api/demo-wallet/fund` fills a brand-new demo wallet with 0.03 devnet SOL and 500 test USDC from a dedicated funding wallet; the browser calls it the first time a demo wallet connects.

- **Off by default.** The route answers 404 unless `DEMO_WALLET_ENABLED` is set, the app is on devnet, the RPC's genesis hash is devnet's, and the mint is not mainnet USDC.
- **Signed by the demo key.** The body is `{ address, auth }`, where `auth` is the wallet's signature of a "fund" message for that address; each signature works once.
- **Limits, failing closed.** Each address is funded once, at most 3 new demo wallets per IP per 24 hours and 50 per UTC day overall, counted in Upstash; without Upstash nothing is sent. `proxy.ts` also allows 5 requests per minute per IP on `/api/demo-wallet/*`.
- **Only empty addresses.** An address that already holds SOL or a test USDC account is refused.
- **Never twice.** The address is claimed before sending, so a double click or a retry gets the stored result instead of a second transfer.
- **One transaction.** The funding wallet pays and signs alone: a SOL transfer, the demo wallet's test USDC account (created if missing), a `transferChecked` of the test USDC, and a memo. The mint is `NEXT_PUBLIC_USDC_MINT_ADDRESS`, the one bookings are paid with.
- **Answers.** 200 `{ status: "funded", signature, sol, usdc }` once confirmed; 202 with `status: "sent"` when confirmation takes longer than 30 seconds (a repeat request reports it once it lands, or frees the address for a retry if it failed or its blockhash expired); 503 "Demo wallets are resting" when the funding wallet cannot cover one more demo wallet.

The funding wallet's key is read only on the server and is never logged or sent to the browser.
Use a key made just for funding, never the program owner or mint authority key.

## On-Chain Program

**Program ID:** `2mGptfx2M9rTGsGExE9T3yLZ6MHSXLcgiQjD1NoVsfVa`

Three instructions with hardcoded security constraints (owner pubkey, apartment ID range 1–5, minimum payment, future rent time):

| Instruction       | Signer | What it does                                                          |
| ----------------- | ------ | --------------------------------------------------------------------- |
| `initialize`      | Guest  | Creates escrow PDA, transfers USDC from guest to escrow token account |
| `release_payment` | Owner  | After check-in date, CPI transfers USDC from escrow to owner          |
| `cancel_booking`  | Guest  | Before check-in, refunds USDC to guest and closes the escrow account  |

See [programs/rental_escrow/README.md](./programs/rental_escrow/README.md) for account layout, CPI patterns, and testing.

## Marketing Copy Generator

A small tool at **`/tools/marketing`** that drafts channel-ready copy for a
listing. Pick a property, tick Instagram and/or WhatsApp, add a line of
campaign notes, and it returns an English caption and a Spanish WhatsApp
message. Cards are editable with a live character count against each
channel's limit, and a copy button. **Nothing is saved** — no database
writes, no on-chain calls, no wallet.

```
Browser (/tools/marketing)
      │  POST /api/marketing/generate
      ▼
proxy.ts ──── over 4/hour/IP? ────▶ 429
      │
      ▼
route.ts ──▶ lib/llm.ts ──▶ Anthropic API
      │                          │
      │◀────────── text ─────────┘
      ▼
Zod contract ─ fail ─▶ retry once ─ fail ─▶ 502
      │ pass
      ▼
JSON to browser      ← nothing written to Supabase or Solana
```

**The output contract does the real work.** An LLM will happily return six
hashtags, a 300-character Instagram caption, or an English "Spanish" message.
`lib/marketing/schema.ts` rejects all of those: 20–200 characters ending in
3–5 hashtags for Instagram, 20–400 characters in Spanish ending in a question
mark for WhatsApp. On failure the validation errors are appended to the prompt
and the request is retried **once**; a second failure returns 502 rather than
shipping copy that breaks the rules.

**The endpoint is deliberately public.** There is no login, because the tool
is a portfolio demo meant to be tried. It is bounded three ways instead:

| Bound | Where | Value |
| ----- | ----- | ----- |
| Rate limit | `proxy.ts` + Upstash | 4 requests per hour per IP |
| Token cap | `lib/llm.ts` | `max_tokens` 1000 per call |
| Spend cap | Anthropic console | Account-level ceiling |

The limiter is keyed on `x-forwarded-for`, which Vercel's edge sets. Running
the app without a trusted proxy in front makes that header client-supplied
and therefore spoofable.

Swapping providers means rewriting `lib/llm.ts` and nothing else — it is the
only file that knows the provider exists, and it never lets
`ANTHROPIC_API_KEY` past the server boundary.

## Evals

The marketing copy generator has an eval in
[`app/evals/marketing/`](app/evals/marketing/README.md): 24 fixed cases
(empty, normal, long and hostile campaign notes) run 3 times each through the
same code the route uses, graded by code checks (format, price in USDC, no
Spain, listing name) and an AI judge (claims backed by the listing, natural
Spanish). The owner hand-grades a sample to check the judge.

```bash
cd app
bun run eval:marketing --trials 3 --label <name>   # paid: 72 answers, about $0.45, 2 minutes
```

Paid runs happen on a developer machine with the app's key in
`app/.env.local`, never inside an agent sandbox and never in CI; they share
that key's bill and rate limit with the live generator. CI runs `bun test lib`
today, which covers the graders' unit tests; switching that step to
`bun run test:unit`, so the judge parsing and scoring tests in `app/evals/`
run too, is a follow-up the owner makes.

The eval found that the prompt placed El Solar in Spain. After fixing it,
"no Spain" went from 33% to 100% of answers and every check passing from 19%
to 93%. The AI judge agreed with the owner on 7 of 10 hand-graded answers,
under the 8 of 10 bar, so its scores are not yet trusted on their own. Full figures are in
[`app/evals/marketing/report.md`](app/evals/marketing/report.md).

## Demo

**Live:** [el-solar.vercel.app](https://el-solar.vercel.app)

### Try it in ten seconds, no wallet

[**el-solar.vercel.app/tools/marketing**](https://el-solar.vercel.app/tools/marketing) — also linked in the site footer.

The marketing copy generator needs no wallet, no devnet USDC, and no sign-in.
Pick a property, choose a channel, press Generate.

> Capped at 4 generations per hour per IP. A fifth attempt returns "Hourly
> limit reached" — that is the rate limiter working, not a broken page. The
> cap is per IP, so colleagues behind one office connection share it.

### Try the booking flow

With the demo wallet switched on (`NEXT_PUBLIC_DEMO_WALLET`), click "Try with a demo wallet": your browser gets a wallet with free test SOL and test USDC, with nothing to install.

Otherwise, the booking flow needs a Solana wallet on devnet.

> Connect any Solana wallet to test the booking flow on devnet.

> Want to test the full flow with your own wallet? Reach out and I'll send you devnet USDC — [LinkedIn](https://www.linkedin.com/in/chrlono/)

## Documentation

- **[Frontend docs](./app/README.md)** — Next.js setup, component architecture, hooks
- **[On-chain docs](./programs/rental_escrow/README.md)** — Anchor program internals, account layout, testing patterns

## Troubleshooting

**"Program not initialized" error**

- Verify the program is deployed and the IDL address in `app/lib/idl/rental_escrow.json` matches the deployed program ID.

**"Wallet not connected" during token operations**

- Ensure the browser wallet extension is unlocked and set to the correct Solana cluster (devnet).

**"Account is not executable"**

- The program ID in the IDL doesn't match the deployed program. Re-run `anchor deploy` and update the address.

**Dates not disabled in calendar**

- Check that the Supabase environment variables are set and the `bookings` table has the correct exclusion constraint.

**Mobile wallet issues**

- Wallet-connected dApps must be accessed through the wallet's built-in browser (e.g., Phantom browser), not an external mobile browser.

**"Hourly limit reached" on the marketing copy generator**

- Expected. The route allows 4 generations per hour per IP; the panel shows when the window reopens. The cap is per IP, so a shared office connection shares one budget.

**"Generation failed" or "Generator busy" on the marketing copy generator**

- 502 means the model returned copy that broke the format rules twice, or the provider was unreachable. 503 means the provider is rate limiting or overloaded. Both are usually transient — generate again. A persistent 502 with `ANTHROPIC_API_KEY` unset is the likeliest cause locally.

## License

MIT
