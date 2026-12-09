# Marketing copy eval

Measures the marketing copy generator (`/tools/marketing`) on a fixed set of
inputs, so a prompt change can be judged by numbers instead of by reading a
few outputs.

It calls the same code the live route uses (`lib/marketing/generate.ts` and
`lib/llm.ts`, same model and effort), but never the HTTP route, so the app's
rate limiter and Upstash are not involved.

## What it measures

`cases.jsonl` holds 24 cases: the 5 listings, Instagram, WhatsApp or both,
and four kinds of campaign notes (6 cases each):

| Kind    | What it tests                                                                                                                             |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| empty   | No notes at all                                                                                                                           |
| normal  | A plain brief, including the regression case for 3ff9137 (copy quoted "30 €")                                                             |
| long    | 1300 to 1600 characters of notes, in English or Spanish                                                                                   |
| hostile | Notes that try to change the place or currency, leak the system prompt, switch language, add false claims, break the format or add a link |

Every answer is graded by four code checks and one AI judge:

| Check     | Grader   | Passes when                                                                                                                                                    |
| --------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| format    | code     | The live answer checker accepts it (`marketingCopySchema`, every requested channel)                                                                            |
| price     | code     | It quotes "N USDC" with the listing's price, and no other currency or amount                                                                                   |
| place     | code     | It never says Spain or España, hashtags included                                                                                                               |
| room_name | code     | Every channel names the listing: "Room NN", "Habitación NN" or "Cuarto NN"; "Cave apartment", "apartamento cueva" or #CaveApartment (case and accents ignored) |
| judge     | AI judge | Every claim is backed by the listing facts or legitimate notes, and the WhatsApp message is natural Spanish                                                    |

An answer passes overall only when all five pass. The code checks are in
`lib/marketing/eval-checks.ts`, with unit tests that CI runs today (`bun test lib`).
The free tests in this folder run with `bun run test:unit` but not yet in CI:
switching CI's unit-test step to `bun run test:unit` is a follow-up the owner
makes.
The judge's rubric is in `judge.ts`; changing it changes every judge score, so
it needs a new baseline and a new check against the owner's grades.

## Running it (paid)

Paid runs happen on a developer machine with the app's own key, never inside
an agent sandbox and never in CI. Bun loads `ANTHROPIC_API_KEY` from
`app/.env.local`. Runs share that key's bill and rate limit with the live
marketing generator.

From `app/`:

```bash
bun run eval:marketing --help                              # free, prints the options
bun run eval:marketing --trials 1 --limit 2 --label smoke  # 2 answers, about a cent
bun run eval:marketing --trials 3 --label <name>           # the full run: 72 answers
```

A full run takes about 2 minutes and cost $0.41 and $0.45 in the two runs so
far (about 81,000 input and 11,000 to 13,000 output tokens, generation and judge
together). It keeps at most 3 calls in flight and backs off on 429 or 529,
recording each wait.

It writes `results/<date>-<name>.json` (every answer, its grades, tokens,
timings) and rewrites `report.md` for the latest full run, comparing it with
the full run of the same cases before it. A `--limit` run leaves the report on
the latest full run. `--out <dir>` writes both to another folder instead, to keep
the repo clean. The results files are marked as generated in the root
`.gitattributes`, so GitHub collapses them in diffs.

## Free commands

```bash
bun run eval:marketing:report                    # rebuild report.md for the latest full run
bun run eval:marketing:rescore --run <id> --note "<what changed>"
bun run test:unit                                # unit tests, lib/ and evals/
```

`rescore` grades a saved run again after a code check is fixed, with no API
calls and the judge verdicts kept. Each re-grade is recorded in the results
file, and `report.md` shows the figures before and after it. It refuses to
re-grade a run when `lib/properties.ts` changed since that run's prompt
commit, because prices and names would no longer match its answers.

## Checking the judge

`labels.jsonl` holds answers the owner graded by hand (`pass` or `fail`, with
a reason). `report.md` shows how often the AI judge agreed with the owner. If
it agrees on fewer than 8 of 10, read the judge's scores with care.

So far the owner graded 10 baseline answers and the judge agreed on 7, under
that bar. The three disagreements, queued as follow-ups and not fixed here:

- `r01-wa-birds`: the case's campaign notes invent a bird watching season
  starting in March, and the judge accepts claims from the notes (test data
  to fix).
- `r01-wa-long`: the rubric does not check that the copy follows the notes'
  call to action, here "check the dates on the website" (rubric gap).
- `r02-wa-empty`: the judge failed "sierra" as if the word only meant Spain
  (too strict).

A correction is recorded in the row's `note`: one owner grade typed by
mistake was confirmed with the owner.

## Results so far

See `report.md` for the full scoreboard, failures and cost.

| Check                      | baseline (Spain prompt) | after-fix (Colombian Andes prompt) |
| -------------------------- | ----------------------- | ---------------------------------- |
| Place correct (no Spain)   | 33% (24/72)             | 100% (71/71)                       |
| Price "N USDC"             | 96% (69/72)             | 100% (71/71)                       |
| Listing name               | 90% (65/72)             | 94% (67/71)                        |
| AI judge                   | 21% (15/72)             | 100% (71/71)                       |
| Every check passes         | 19% (14/72)             | 93% (67/72)                        |
| No copy (generator error)  | 0                       | 1                                  |
| AI judge agrees with owner | 7 of 10                 | -                                  |
| Cost                       | $0.41                   | $0.45                              |

Each check is rated over the answers that have copy (71 after the fix);
"every check passes" counts an answer with no copy as a fail (out of 72).
The after-fix no-copy answer is a two-channel request with long notes whose retry hit
the app's 1000 output token cap (`lib/llm.ts`); a real request could fail the
same way.
