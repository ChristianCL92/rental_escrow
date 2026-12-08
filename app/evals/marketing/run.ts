/**
 * The marketing copy eval. Sends every case in cases.jsonl through the same
 * generator the live route uses (lib/marketing/generate.ts, lib/llm.ts),
 * grades each answer with the code checks and the AI judge, and writes
 * results/<run>.json and report.md.
 *
 *   bun run eval:marketing --trials 3 --label baseline
 *   bun run eval:marketing --trials 1 --limit 2 --label smoke
 *   bun run eval:marketing --trials 3 --label baseline --out ~/handoff
 *
 * --out writes the results file and report.md to another folder instead of
 * results/ and report.md here, so a run can leave the repo clean.
 *
 * Paid: every answer is one or two generation calls plus a judge call, on the
 * ANTHROPIC_API_KEY in app/.env.local. It calls lib/llm.ts directly, never the
 * HTTP route, so the app's own rate limiter is not involved.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  EFFORT,
  generateText,
  LlmError,
  MODEL,
  type GenerateTextArgs,
} from "@/lib/llm";
import { getPropertyById } from "@/lib/properties";
import { generateMarketingCopy, SYSTEM } from "@/lib/marketing/generate";
import { extractTexts, runCodeChecks } from "@/lib/marketing/eval-checks";
import {
  JUDGE_RUBRIC,
  JUDGE_SYSTEM,
  judgeCopy,
  type JudgeGrade,
} from "./judge";
import {
  APP_DIR,
  loadCases,
  loadRuns,
  RESULTS_DIR,
  sha,
  writeReport,
  writeRun,
} from "./files";
import {
  errorKind,
  latestFullRun,
  PRICE_TABLE,
  summarise,
  type AnswerRecord,
  type CallRecord,
  type CallRole,
  type EvalCase,
  type RunResults,
  type ThrottleEvent,
} from "./results";

/** Anthropic's own limits still apply: keep at most this many calls in flight. */
const MAX_CONCURRENCY = 3;
const MAX_BUSY_RETRIES = 5;
const RAW_KEEP_CHARS = 500;

interface Options {
  trials: number;
  label: string;
  limit: number | null;
  concurrency: number;
  /** Folder for the results file and report.md; null means the repo's own. */
  out: string | null;
}

const USAGE = `usage: bun run eval:marketing --label <name> [options]

  --label <name>       name for this run, e.g. baseline (lowercase, digits, dashes)
  --trials <n>         answers per case (default 3)
  --limit <n>          only the first n cases, for a cheap smoke run
  --concurrency <n>    model calls in flight, 1 to 3 (default 3)
  --out <dir>          write the results file and report.md to <dir> instead of
                       evals/marketing/results/ and evals/marketing/report.md
  --help               show this and exit, without calling the API

Paid: needs ANTHROPIC_API_KEY, which Bun loads from app/.env.local.`;

const parseArgs = (argv: string[]): Options | "help" => {
  if (argv.includes("--help") || argv.includes("-h")) return "help";
  const options: Options = {
    trials: 3,
    label: "",
    limit: null,
    concurrency: MAX_CONCURRENCY,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    const positive = () => {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1) {
        throw new Error(`${flag} needs a positive whole number\n${USAGE}`);
      }
      i++;
      return number;
    };
    if (flag === "--trials") options.trials = positive();
    else if (flag === "--limit") options.limit = positive();
    else if (flag === "--concurrency")
      options.concurrency = Math.min(positive(), MAX_CONCURRENCY);
    else if (flag === "--label") {
      if (!value || !/^[a-z0-9-]+$/.test(value)) {
        throw new Error(
          `--label needs lowercase letters, digits and dashes\n${USAGE}`,
        );
      }
      options.label = value;
      i++;
    } else if (flag === "--out") {
      if (!value || value.startsWith("--")) {
        throw new Error(`--out needs a folder\n${USAGE}`);
      }
      options.out = resolve(value);
      i++;
    } else {
      throw new Error(`unknown argument ${flag}\n${USAGE}`);
    }
  }
  if (!options.label) throw new Error(`--label is required\n${USAGE}`);
  return options;
};

const git = (...args: string[]): string | null => {
  try {
    return execFileSync("git", args, { cwd: APP_DIR, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
};

/** Files whose edits change what the eval measures. */
const PROMPT_PATHS = [
  "lib/llm.ts",
  "lib/marketing",
  "app/api/marketing",
  "evals/marketing/judge.ts",
  "evals/marketing/cases.jsonl",
];

/** `<date>-<label>`, numbered if a run of that name exists in either folder. */
const runId = (label: string, startedAt: Date, dirs: string[]): string => {
  const base = `${startedAt.toISOString().slice(0, 10)}-${label}`;
  let id = base;
  const taken = (candidate: string) =>
    dirs.some((dir) => existsSync(join(dir, `${candidate}.json`)));
  for (let n = 2; taken(id); n++) {
    id = `${base}-${n}`;
  }
  return id;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One model call through lib/llm.ts, recording its tokens and time, and
 * backing off on 429 / 529 (provider rate limit or overload).
 */
const measuredCall = async (
  role: CallRole,
  args: GenerateTextArgs,
  calls: CallRecord[],
  throttled: ThrottleEvent[],
): Promise<string> => {
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    try {
      return await generateText({
        ...args,
        onUsage: (usage) =>
          calls.push({
            role,
            input_tokens: usage.inputTokens,
            output_tokens: usage.outputTokens,
            ms: Math.round(performance.now() - started),
          }),
      });
    } catch (error) {
      if (
        error instanceof LlmError &&
        error.isUpstreamBusy &&
        attempt < MAX_BUSY_RETRIES
      ) {
        const wait =
          Math.min(60_000, 2_000 * 2 ** attempt) +
          Math.round(Math.random() * 1_000);
        throttled.push({ role, status: error.status, wait_ms: wait });
        process.stderr.write(
          `  ${role} throttled (${error.status}), waiting ${Math.round(wait / 1000)} s\n`,
        );
        await sleep(wait);
        continue;
      }
      throw error;
    }
  }
};

const describeError = (error: unknown): string =>
  error instanceof LlmError
    ? `LlmError${error.status === null ? "" : ` ${error.status}`}: ${error.message}`
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error);

const runAnswer = async (
  evalCase: EvalCase,
  trial: number,
): Promise<AnswerRecord> => {
  const property = getPropertyById(evalCase.propertyId);
  if (!property)
    throw new Error(
      `case ${evalCase.id}: unknown property ${evalCase.propertyId}`,
    );

  const calls: CallRecord[] = [];
  const throttled: ThrottleEvent[] = [];
  const record: AnswerRecord = {
    case: evalCase.id,
    trial,
    kind: evalCase.kind,
    channels: evalCase.channels,
    retried: false,
    output: null,
    grades: null,
    pass: false,
    calls,
    throttled,
  };

  let generationCalls = 0;
  let result;
  try {
    result = await generateMarketingCopy(
      property,
      evalCase.notes,
      evalCase.channels,
      {
        generate: (args) =>
          measuredCall(
            generationCalls++ === 0 ? "generate" : "retry",
            args,
            calls,
            throttled,
          ),
        onInvalid: (problem, attempt) => {
          if (attempt === 1) record.first_problem = problem;
        },
      },
    );
  } catch (error) {
    // A retry that threw still ran: the first answer was rejected.
    record.retried = generationCalls > 1;
    record.error = describeError(error);
    record.error_kind = errorKind(record.error);
    return record;
  }

  record.retried = result.retried;
  const checks = runCodeChecks(property, evalCase.channels, result.raw);
  record.output = result.ok
    ? { ...result.copy }
    : extractTexts(result.raw, evalCase.channels);
  if (record.output === null || Object.keys(record.output).length === 0) {
    record.raw = result.raw.slice(0, RAW_KEEP_CHARS);
  }

  let judge: JudgeGrade = {
    result: "n/a",
    faithful: "n/a",
    natural_spanish: "n/a",
    why: "not judged: the copy failed the format rules",
  };
  if (result.ok) {
    try {
      judge = await judgeCopy(
        property,
        evalCase.notes,
        evalCase.channels,
        result.copy,
        {
          generate: (args) => measuredCall("judge", args, calls, throttled),
        },
      );
    } catch (error) {
      const message = describeError(error);
      if (Object.values(checks).every((check) => check.result === "pass")) {
        record.error = `judge: ${message}`;
        record.error_kind = "runner";
        return record;
      }
      judge = { ...judge, why: `judge call failed: ${message}` };
    }
  }

  record.grades = { ...checks, judge };
  record.pass = Object.values(record.grades).every(
    (grade) => grade.result === "pass",
  );
  return record;
};

/** Runs tasks with at most `limit` in flight, keeping their order in the output. */
const pool = async <T>(
  tasks: (() => Promise<T>)[],
  limit: number,
): Promise<T[]> => {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker),
  );
  return results;
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options === "help") {
    console.log(USAGE);
    return;
  }
  const resultsDir = options.out ?? RESULTS_DIR;

  // Checked up front so a missing key fails once instead of once per answer.
  // Only its presence is checked; the value is never read here.
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Put the app's key in app/.env.local (Bun loads it when run from app/).",
    );
  }

  const { cases: allCases, sha: casesSha } = loadCases();
  const cases =
    options.limit === null ? allCases : allCases.slice(0, options.limit);
  for (const evalCase of cases) {
    if (!getPropertyById(evalCase.propertyId)) {
      throw new Error(
        `case ${evalCase.id}: unknown property ${evalCase.propertyId}`,
      );
    }
  }

  const startedAt = new Date();
  const run = runId(options.label, startedAt, [RESULTS_DIR, resultsDir]);
  const total = cases.length * options.trials;
  process.stderr.write(
    `${run}: ${cases.length} cases x ${options.trials} trials = ${total} answers, ${options.concurrency} at a time\n`,
  );

  let done = 0;
  const tasks = cases.flatMap((evalCase) =>
    Array.from({ length: options.trials }, (_, index) => async () => {
      const answer = await runAnswer(evalCase, index + 1);
      done++;
      const verdict = answer.error
        ? `${answer.error_kind === "generator" ? "no copy" : "error"} (${answer.error})`
        : answer.pass
          ? "pass"
          : `fail (${Object.entries(answer.grades ?? {})
              .filter(([, grade]) => grade.result === "fail")
              .map(([name]) => name)
              .join(", ")})`;
      process.stderr.write(
        `[${done}/${total}] ${answer.case} #${answer.trial} ${verdict}\n`,
      );
      return answer;
    }),
  );
  const answers = await pool(tasks, options.concurrency);
  const finishedAt = new Date();

  const dirty = git("status", "--porcelain", "--", ...PROMPT_PATHS);
  const results: RunResults = {
    run,
    label: options.label,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_seconds: Math.round(
      (finishedAt.getTime() - startedAt.getTime()) / 1000,
    ),
    model: MODEL,
    effort: EFFORT,
    prompt_commit: git("rev-parse", "--short", "HEAD") ?? "unknown",
    prompt_dirty: dirty === null ? false : dirty !== "",
    system_prompt: SYSTEM,
    judge_rubric_sha: sha(JUDGE_SYSTEM + JUDGE_RUBRIC),
    cases_sha: casesSha,
    cases: cases.length,
    trials: options.trials,
    limit: options.limit,
    concurrency: options.concurrency,
    price_table: PRICE_TABLE,
    summary: summarise(answers),
    answers,
  };

  const resultsFile = writeRun(results, resultsDir);
  const runs = loadRuns(resultsDir);
  const reportFile = writeReport(
    latestFullRun(runs) ?? results,
    runs,
    options.out ? join(options.out, "report.md") : undefined,
  );

  const s = results.summary;
  const pct = (rate: number | null) =>
    rate === null ? "n/a" : `${Math.round(rate * 100)}%`;
  console.log(`\n${run}`);
  for (const [name, tally] of Object.entries(s.checks)) {
    console.log(
      `  ${name.padEnd(10)} ${pct(tally.rate)} (${tally.pass}/${tally.pass + tally.fail})`,
    );
  }
  console.log(
    `  ${"overall".padEnd(10)} ${pct(s.overall.rate)} (${s.overall.pass}/${s.overall.pass + s.overall.fail})`,
  );
  console.log(
    `  retried    ${s.needed_retry.count}, no copy ${s.generator_errors}, errors ${s.errors}, throttled ${s.throttling.events}`,
  );
  console.log(`  cost       $${s.cost_usd.total.toFixed(2)} at list prices`);
  console.log(`\nWrote ${resultsFile}\nWrote ${reportFile}`);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
