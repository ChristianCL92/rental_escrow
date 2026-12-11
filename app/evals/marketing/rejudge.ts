/**
 * Sends the owner-labelled answers of a committed run to the AI judge again,
 * with the rubric in judge.ts and the case notes in cases.jsonl as they are
 * now, and records the new verdicts in the run's results file. Nothing is
 * generated, and the run's own grades and figures stay as they were: the new
 * verdicts only measure how often the current rubric agrees with the owner.
 * Then it rebuilds report.md for the latest full run.
 *
 *   bun run eval:marketing:rejudge --run <id> --note "<what changed>"
 *   bun run eval:marketing:rejudge --run <id> --note "<what changed>" --out ~/handoff
 *   bun run eval:marketing:rejudge --run <id> --note "<what changed>" --only-missing
 *
 * --only-missing judges only the labelled answers that have no valid verdict
 * from the current rubric and case notes yet, such as one whose judge call
 * failed in an earlier re-judge; the others keep their earlier verdicts.
 *
 * --out writes the updated results file and report.md to another folder
 * instead of results/ and report.md here, so the re-judge can leave the repo
 * clean. When that folder already holds the run, from an earlier re-judge
 * with the same --out, the re-judge starts from it, keeping its verdicts.
 *
 * Paid: one judge call per labelled answer (two if the first reply is not a
 * valid verdict), on the ANTHROPIC_API_KEY in app/.env.local.
 */
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { EFFORT, MODEL } from "@/lib/llm";
import { getPropertyById } from "@/lib/properties";
import type { MarketingCopy } from "@/lib/marketing/schema";
import { describeError, MAX_CONCURRENCY, measuredCall, pool } from "./calls";
import {
  APP_DIR,
  judgeRubricSha,
  loadCases,
  loadLabels,
  loadRuns,
  RESULTS_DIR,
  writeReport,
  writeRun,
} from "./files";
import { failedJudgeCall, judgeCopy, type JudgeGrade } from "./judge";
import {
  agreement,
  callsCost,
  labelledAnswers,
  latestFullRun,
  rescoreRefusal,
  withoutVerdict,
  withRejudge,
  type CallRecord,
  type RejudgedAnswer,
  type ThrottleEvent,
} from "./results";

const USAGE = `usage: bun run eval:marketing:rejudge --run <id> --note "<what changed>" [--out <dir>] [--only-missing]

  --run <id>           the run whose owner-labelled answers to judge again,
                       e.g. 2026-12-08-baseline; read from <out> when it is
                       there, else from evals/marketing/results/
  --note <text>        what changed since they were judged, in one sentence
  --out <dir>          write the updated results file and report.md to <dir>
                       instead of evals/marketing/results/ and report.md
  --only-missing       judge only the labelled answers with no valid verdict
                       from the current rubric and case notes yet
  --help               show this and exit, without calling the API

Paid: one judge call per labelled answer, on ANTHROPIC_API_KEY, which Bun
loads from app/.env.local.`;

interface Options {
  run: string;
  note: string;
  out: string | null;
  onlyMissing: boolean;
}

const parseArgs = (argv: string[]): Options | "help" => {
  if (argv.includes("--help") || argv.includes("-h")) return "help";
  const options: Options = {
    run: "",
    note: "",
    out: null,
    onlyMissing: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--only-missing") {
      options.onlyMissing = true;
      continue;
    }
    if (flag !== "--run" && flag !== "--note" && flag !== "--out") {
      throw new Error(`unknown argument ${flag}\n${USAGE}`);
    }
    if (!value || value.startsWith("--")) {
      throw new Error(`${flag} needs a value\n${USAGE}`);
    }
    if (flag === "--run") options.run = value;
    else if (flag === "--note") options.note = value;
    else options.out = resolve(value);
    i++;
  }
  if (!options.run) throw new Error(`--run is required\n${USAGE}`);
  if (!options.note) throw new Error(`--note is required\n${USAGE}`);
  return options;
};

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: APP_DIR, encoding: "utf8" }).trim();

/** Whether lib/properties.ts differs from `commit`; null if git cannot tell. */
const listingChangedSince = (commit: string): boolean | null => {
  try {
    execFileSync(
      "git",
      ["diff", "--quiet", commit, "--", "lib/properties.ts"],
      {
        cwd: APP_DIR,
        stdio: "ignore",
      },
    );
    return false;
  } catch (error) {
    return (error as { status?: number }).status === 1 ? true : null;
  }
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options === "help") {
    console.log(USAGE);
    return;
  }

  const dirs = options.out ? [options.out] : [];
  const run = loadRuns(...dirs).find(
    (candidate) => candidate.run === options.run,
  );
  if (!run) {
    throw new Error(
      `no run ${options.run} in evals/marketing/results/${options.out ? ` or ${options.out}` : ""}\n${USAGE}`,
    );
  }
  const labels = loadLabels().filter((label) => label.run === run.run);
  const labelled = labelledAnswers(run, labels);
  if (labelled.length === 0) {
    throw new Error(
      `${run.run} has no owner-labelled answers with copy to judge in labels.jsonl`,
    );
  }
  const rubric = judgeRubricSha();
  const { cases, sha: casesSha } = loadCases();
  const answers = options.onlyMissing
    ? withoutVerdict(run, labelled, rubric, casesSha)
    : labelled;
  if (answers.length === 0) {
    console.log(
      `Every labelled answer of ${run.run} already has a verdict from rubric ${rubric} with cases ${casesSha}: nothing to judge, no API call made.`,
    );
    return;
  }
  const refusal = rescoreRefusal(run, listingChangedSince(run.prompt_commit));
  if (refusal) throw new Error(refusal);

  const inputs = ["evals/marketing/judge.ts", "evals/marketing/cases.jsonl"];
  if (git("status", "--porcelain", "--", ...inputs)) {
    throw new Error(
      `commit ${inputs.join(" and ")} first, so the re-judge names the rubric and notes it used`,
    );
  }

  const work = answers.map((answer) => {
    const evalCase = cases.find((candidate) => candidate.id === answer.case);
    const property = evalCase && getPropertyById(evalCase.propertyId);
    if (!evalCase || !property) {
      throw new Error(`case ${answer.case} is no longer in cases.jsonl`);
    }
    if (evalCase.channels.join(",") !== answer.channels.join(",")) {
      throw new Error(
        `case ${answer.case} now asks for ${evalCase.channels.join(" and ")}, but ${run.run} answered ${answer.channels.join(" and ")}`,
      );
    }
    return { answer, evalCase, property };
  });

  // Checked up front so a missing key fails once instead of once per answer.
  // Only its presence is checked; the value is never read here.
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Put the app's key in app/.env.local (Bun loads it when run from app/).",
    );
  }

  const at = new Date().toISOString();
  process.stderr.write(
    `${run.run}: judging ${work.length} labelled answers again with rubric ${rubric}, ${MAX_CONCURRENCY} at a time\n`,
  );
  let done = 0;
  const rejudged = await pool(
    work.map(({ answer, evalCase, property }) => async () => {
      const calls: CallRecord[] = [];
      const throttled: ThrottleEvent[] = [];
      let judge: JudgeGrade;
      try {
        judge = await judgeCopy(
          property,
          evalCase.notes,
          answer.channels,
          answer.output as MarketingCopy,
          {
            generate: (args) => measuredCall("judge", args, calls, throttled),
          },
        );
      } catch (error) {
        judge = failedJudgeCall(error, describeError);
      }
      done++;
      process.stderr.write(
        `[${done}/${work.length}] ${answer.case} #${answer.trial} ${answer.grades?.judge.result} -> ${judge.result}\n`,
      );
      const record: RejudgedAnswer = {
        case: answer.case,
        trial: answer.trial,
        judge,
        calls,
        throttled,
      };
      return record;
    }),
    MAX_CONCURRENCY,
  );

  const updated = withRejudge(run, {
    at,
    commit: git("rev-parse", "--short", "HEAD"),
    model: MODEL,
    effort: EFFORT,
    judge_rubric_sha: rubric,
    cases_sha: casesSha,
    note: options.note,
    answers: rejudged,
  });
  const file = writeRun(updated, options.out ?? RESULTS_DIR);
  const runs = [
    updated,
    ...loadRuns(...dirs).filter(
      (other) => other.run !== updated.run,
    ),
  ];
  const report = writeReport(
    latestFullRun(runs) ?? updated,
    runs,
    options.out ? join(options.out, "report.md") : undefined,
  );

  const before = agreement(labels, [run], run.judge_rubric_sha);
  const after = agreement(labels, [updated], rubric);
  const unjudged = rejudged.filter((r) => r.judge.result === "n/a").length;
  console.log(`\n${run.run}, owner-labelled answers`);
  after.rows.forEach((row, index) => {
    const old = before.rows[index];
    console.log(
      `  ${`${row.case} #${row.trial}`.padEnd(32)} owner ${row.owner.padEnd(4)}  judge ${old.judge.padEnd(7)} -> ${row.judge.padEnd(7)} ${row.agree ? "agrees" : "DISAGREES"}`,
    );
  });
  for (const r of rejudged) {
    for (const reply of r.judge.rejected ?? []) {
      console.log(
        `  ${r.case} #${r.trial}: rejected a judge reply (${reply.problem}): ${JSON.stringify(reply.raw)}`,
      );
    }
  }
  const calls = rejudged.flatMap((r) => r.calls);
  console.log(
    `\n  judge calls ${calls.length}, answers left without a verdict ${unjudged}, cost $${callsCost(calls).toFixed(2)} at list prices`,
  );
  console.log(`\nWrote ${file}\nWrote ${report}`);
  console.log(
    `\nAI judge agrees with owner: ${before.agree} of ${before.graded} with rubric ${run.judge_rubric_sha}, ${after.agree} of ${after.graded} with rubric ${rubric}`,
  );
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
