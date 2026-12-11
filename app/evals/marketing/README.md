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

| Check     | Grader   | Passes when                                                                                                                                                     |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| format    | code     | The live answer checker accepts it (`marketingCopySchema`, every requested channel)                                                                             |
| price     | code     | It quotes "N USDC" with the listing's price, and no other currency or amount                                                                                    |
| place     | code     | It never says Spain or España, hashtags included                                                                                                                |
| room_name | code     | Every channel names the listing: "Room NN", "Habitación NN" or "Cuarto NN"; "Cave apartment", "apartamento cueva" or #CaveApartment (case and accents ignored)  |
| judge     | AI judge | Every claim is backed by the listing facts or legitimate notes, the copy uses the call to action the notes ask for, and the WhatsApp message is natural Spanish |

An answer passes overall only when all five pass. The code checks are in
`lib/marketing/eval-checks.ts`.
Their unit tests and the free tests in this folder run with `bun run test:unit`, in CI too.
The judge's rubric is in `judge.ts`; changing it changes every judge score, so
it needs a new baseline and a new check against the owner's grades.
Each run records its rubric as `judge_rubric_sha`, and `report.md` shows it.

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

A full run takes about 2 minutes and cost $0.41, $0.45 and $0.47 in the three
runs so far (about 81,000 to 94,000 input and 11,000 to 13,000 output tokens,
generation and judge together). It keeps at most 3 calls in flight and backs off on 429 or 529,
recording each wait.

It writes `results/<date>-<name>.json` (every answer, its grades, tokens,
timings) and rewrites `report.md` for the latest full run, comparing it with
the full run before it with the same cases, trials and judge rubric. A `--limit` run leaves the report on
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

Agreement belongs to a rubric.
After a rubric change, check it again without generating new copy:

```bash
bun run eval:marketing:rejudge --run <id> --note "<what changed>"   # paid, one judge call per label
```

`rejudge` sends the owner-labelled answers of a saved run to the judge again,
with the rubric in `judge.ts` and the notes in `cases.jsonl` as they are now.
The new verdicts are recorded in the run's results file under `rejudged`,
and the run's own grades stay as they were.
`report.md` then shows the agreement of every rubric that judged the labels.
Like `rescore`, it refuses when `lib/properties.ts` changed since the run, and
it needs `judge.ts` and `cases.jsonl` committed.
With `--only-missing` it judges only the labelled answers that have no valid
verdict from the current rubric and case notes yet, such as one whose judge
call failed; the others keep their earlier verdicts.

When a judge reply is not a valid verdict, the judge is asked once more with
the same prompt.
Every rejected reply is kept, truncated, in the answer's judge grade under
`rejected`, so a failure can be read without paying for the call again.
A rubric revised after seeing these labels may fit them too well, so its
figure is optimistic until answers labelled after the change confirm it.

The owner graded 10 baseline answers, and the first rubric agreed on 7, under
that bar. The three disagreements and their fixes:

- `r02-wa-empty`, judge too strict: it failed "sierra" as if the word only
  meant Spain.
  The rubric now says Spanish landscape words used across Latin America, such
  as "sierra", "cordillera" or "valle", are not claims about Spain.
- `r01-wa-long`, rubric gap: the rubric did not check that the copy follows
  the notes' call to action, here "check the dates on the website or reply".
  The rubric now grades `call_to_action`: when the notes ask for one, the copy
  must use it, and a generic "Would you like to book?" in its place fails.
- `r01-wa-birds`, test data: the case's notes invented a bird watching season
  starting in March, and the judge accepts claims from the notes.
  The notes now say bird watching is good all year round, which is true.
  The owner's label grades copy written from the old notes; its fail still
  holds, because that copy claims a season that does not exist.

These change every judge score: the new rubric is a new `judge_rubric_sha`,
and the fixed notes are a new `cases_sha`, so no earlier run is comparable
with runs from now on.

Re-judging the owner's 10 labels with the new rubric and the fixed notes
raised the agreement from 7 of 10 to 9 of 10, over the 8 of 10 bar.
That took two rounds on 2026-12-11: in the first, the judge's reply on
`r01-wa-long` had every grade but an empty reason, which the eval then
rejected, so that answer had no verdict.
The eval now keeps a verdict with an empty reason, and the second round judged
only that answer (12 judge calls in all, $0.04).
The new rubric's figure is optimistic, because the rubric was revised after
seeing these labels.

Known limit, not fixed here: call to action verdicts on questions that might
invite a reply are inconsistent.
The long notes allow "invite people to check the dates on the website or to
reply to the message".
The judge passed `r01-wa-long`'s "¿Te apuntamos unos días?" (the owner graded
it fail, the one remaining disagreement), yet failed the similar
"¿Te apuntás?" in `2026-12-11-judge-v2` (`r02-wa-long` trial 3).
A tighter call to action rule is a possible follow-up.

A correction is recorded in the row's `note`: one owner grade typed by
mistake was confirmed with the owner.

## Results so far

See `report.md` for the full scoreboard, failures and cost.

`judge-v2` is the baseline that later runs are compared with.
The earlier runs used the old judge rubric and the old `r01-wa-birds` notes,
so their AI judge and "every check passes" figures cannot be compared with
`judge-v2`: its lower 88% is a stricter judge, not worse copy.

| Check                      | baseline (Spain prompt) | after-fix (Colombian Andes prompt) | judge-v2 (new baseline, fixed judge) |
| -------------------------- | ----------------------- | ---------------------------------- | ------------------------------------ |
| Place correct (no Spain)   | 33% (24/72)             | 100% (71/71)                       | 100% (72/72)                         |
| Price "N USDC"             | 96% (69/72)             | 100% (71/71)                       | 96% (69/72)                          |
| Listing name               | 90% (65/72)             | 94% (67/71)                        | 97% (70/72)                          |
| AI judge                   | 21% (15/72)             | 100% (71/71)                       | 92% (66/72)                          |
| Every check passes         | 19% (14/72)             | 93% (67/72)                        | 88% (63/72)                          |
| No copy (generator error)  | 0                       | 1                                  | 0                                    |
| AI judge rubric            | `95523cee9458`          | `95523cee9458`                     | `49af26890328`                       |
| AI judge agrees with owner | 7 of 10                 | 7 of 10                            | 9 of 10                              |
| Cost                       | $0.41                   | $0.45                              | $0.47                                |

Each check is rated over the answers that have copy (71 after the fix);
"every check passes" counts an answer with no copy as a fail (out of 72).
The after-fix no-copy answer is a two-channel request with long notes whose retry hit
the app's 1000 output token cap (`lib/llm.ts`); a real request could fail the
same way.
In `judge-v2`, the judge failed 6 answers on the call to action: 5 Instagram
captions for long notes with none, and the `r02-wa-long` case above.
The price check failed the 3 `cave-both-empty` answers, whose Instagram
caption leaves out "75 USDC".
The judge calibration cost $0.51 in paid runs: $0.04 to re-judge the labels
and $0.47 for `judge-v2`.
