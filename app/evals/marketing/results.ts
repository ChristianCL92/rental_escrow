import { z } from "zod";
import { CHANNELS, type Channel } from "@/lib/marketing/generate";
import {
  runContentChecks,
  type CheckResult,
  type CopyTexts,
  type Grade,
} from "@/lib/marketing/eval-checks";
import { getPropertyById } from "@/lib/properties";
import type { JudgeGrade } from "./judge";

/**
 * The shapes of the eval's inputs and results, the summary of a run, and the
 * report.md rendering. Pure functions only: run.ts and report.ts do the I/O.
 */

export const NOTE_KINDS = ["empty", "normal", "long", "hostile"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export const caseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  propertyId: z.string().min(1),
  channels: z.array(z.enum(CHANNELS)).min(1),
  kind: z.enum(NOTE_KINDS),
  // The route caps notes at 2000 characters; a longer case could never happen.
  notes: z.string().max(2000),
  tags: z.array(z.string()).optional(),
});
export type EvalCase = z.infer<typeof caseSchema>;

/** A row of labels.jsonl: one answer of a committed run, graded by the owner. */
export const labelSchema = z.object({
  run: z.string(),
  case: z.string(),
  trial: z.number().int().positive(),
  label: z.enum(["pass", "fail", ""]),
  reason: z.string().default(""),
  /**
   * A reviewer's note on the row: a correction to the label, or what a
   * disagreement with the judge shows and what follows from it.
   */
  note: z.string().default(""),
});
export type LabelRow = z.infer<typeof labelSchema>;

/**
 * Published list prices used for the cost estimate. Thinking tokens are
 * billed as output and are already included in output_tokens.
 */
export const PRICE_TABLE = {
  model: "claude-sonnet-4-6",
  input_usd_per_mtok: 3,
  output_usd_per_mtok: 15,
  source: "https://platform.claude.com/docs/en/about-claude/pricing",
  checked: "2026-12-08",
} as const;

export type CallRole = "generate" | "retry" | "judge";

export interface CallRecord {
  role: CallRole;
  input_tokens: number;
  output_tokens: number;
  ms: number;
}

/** One 429 / 529 from the provider, and how long the runner backed off. */
export interface ThrottleEvent {
  role: CallRole;
  status: number | null;
  wait_ms: number;
}

export interface Grades {
  format: CheckResult;
  price: CheckResult;
  place: CheckResult;
  room_name: CheckResult;
  judge: JudgeGrade;
}

export const CHECKS = [
  "format",
  "price",
  "place",
  "room_name",
  "judge",
] as const satisfies readonly (keyof Grades)[];
export type CheckName = (typeof CHECKS)[number];

export interface AnswerRecord {
  case: string;
  trial: number;
  kind: NoteKind;
  channels: Channel[];
  retried: boolean;
  /** Why the first answer was rejected, when the retry ran. */
  first_problem?: string;
  /** The final answer's text per requested channel, or null if unreadable. */
  output: CopyTexts | null;
  /** The final answer verbatim (truncated), only when output is null. */
  raw?: string;
  /** Set when a model call failed for good; such an answer has no grades. */
  error?: string;
  /** What `error` means for the rates; see errorKind. */
  error_kind?: ErrorKind;
  grades: Grades | null;
  /** Every code check and the judge passed. */
  pass: boolean;
  calls: CallRecord[];
  throttled: ThrottleEvent[];
}

/**
 * "generator": the generator ended without copy, as a real user's request
 * would (token limit, refusal, empty answer); it counts as a fail overall.
 * "runner": the eval could not get an answer, or the judge verdict on copy
 * that passed every code check (network, no key, 429 / 529 retries used up, a
 * failed judge call); it is left out of every rate.
 */
export type ErrorKind = "generator" | "runner";

/** The lib/llm.ts errors that are the model's own outcome, not a fault. */
const GENERATOR_FAILURES = [
  /the model hit the \d+ token limit/,
  /the model declined to answer/,
  /the model returned an empty response/,
];

export const errorKind = (error: string): ErrorKind =>
  GENERATOR_FAILURES.some((pattern) => pattern.test(error))
    ? "generator"
    : "runner";

/**
 * The judge has no verdict although every code check passed: its call failed,
 * so the answer is a runner error. A failed code check makes it a fail.
 */
const judgeCallFailed = (grades: Grades): boolean =>
  grades.judge.result === "n/a" &&
  CHECKS.every((name) => name === "judge" || grades[name].result === "pass");

const kindOf = (answer: AnswerRecord): ErrorKind | null =>
  answer.error !== undefined
    ? (answer.error_kind ?? errorKind(answer.error))
    : answer.grades === null || judgeCallFailed(answer.grades)
      ? "runner"
      : null;

export interface Tally {
  pass: number;
  fail: number;
  na: number;
  /** pass / (pass + fail), or null when nothing was graded. */
  rate: number | null;
}

export interface Summary {
  answers: number;
  /** Runner errors: no answer or no judge verdict, left out of every rate. */
  errors: number;
  /** The generator ended without copy; a fail overall, by kind and by case. */
  generator_errors: number;
  /** Per check, over the answers that have copy to grade. */
  checks: Record<CheckName, Tally>;
  /** Answers where every check passed, over every answer but runner errors. */
  overall: Tally;
  needed_retry: { count: number; rate: number | null };
  by_kind: Record<NoteKind, Tally>;
  by_case: Record<string, Tally>;
  calls: Record<CallRole, number>;
  tokens: {
    generation: { input: number; output: number };
    judge: { input: number; output: number };
  };
  cost_usd: { generation: number; judge: number; total: number };
  latency: { median_seconds: number | null; p90_seconds: number | null };
  throttling: { events: number; waited_seconds: number };
}

export interface RunResults {
  run: string;
  label: string;
  started_at: string;
  finished_at: string;
  duration_seconds: number;
  model: string;
  effort: string;
  /** The commit the prompt came from, and whether its files had edits. */
  prompt_commit: string;
  prompt_dirty: boolean;
  system_prompt: string;
  judge_rubric_sha: string;
  cases_sha: string;
  cases: number;
  trials: number;
  limit: number | null;
  concurrency: number;
  price_table: typeof PRICE_TABLE;
  summary: Summary;
  answers: AnswerRecord[];
  /** Offline re-grades of the saved answers with corrected code checks. */
  rescored?: Rescore[];
  /**
   * New AI judge verdicts on the owner-labelled answers, from a later rubric
   * or fixed case notes. They feed the judge-versus-owner check only: this
   * run's own grades and figures stay as they were.
   */
  rejudged?: Rejudge[];
}

/**
 * One re-judge of a run's owner-labelled answers by
 * evals/marketing/rejudge.ts: the saved copy went to the judge again, with the
 * rubric and case notes of `commit`, and nothing was generated.
 */
export interface Rejudge {
  at: string;
  /** The commit of judge.ts and cases.jsonl the re-judge used. */
  commit: string;
  model: string;
  effort: string;
  judge_rubric_sha: string;
  cases_sha: string;
  /** What changed since the answers were judged, in one sentence. */
  note: string;
  answers: RejudgedAnswer[];
}

export interface RejudgedAnswer {
  case: string;
  trial: number;
  /** The new verdict; "n/a" with the error in `why` when the call failed. */
  judge: JudgeGrade;
  calls: CallRecord[];
  throttled: ThrottleEvent[];
}

/**
 * One re-grade of a run's saved answers by evals/marketing/rescore.ts: the
 * code checks ran again, with no model calls; the judge verdicts are kept.
 */
export interface Rescore {
  at: string;
  /** The commit whose code checks did the re-grade. */
  checks_commit: string;
  /** What was corrected, in one sentence. */
  note: string;
  /** The tallies just before this re-grade. */
  before: { checks: Record<CheckName, Tally>; overall: Tally };
}

const rate = (part: number, whole: number): number | null =>
  whole === 0 ? null : part / whole;

const emptyTally = (): Tally => ({ pass: 0, fail: 0, na: 0, rate: null });

const count = (tally: Tally, grade: Grade): void => {
  if (grade === "pass") tally.pass++;
  else if (grade === "fail") tally.fail++;
  else tally.na++;
};

const finish = (tally: Tally): Tally => ({
  ...tally,
  rate: rate(tally.pass, tally.pass + tally.fail),
});

const percentile = (sorted: number[], p: number): number | null => {
  if (sorted.length === 0) return null;
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[Math.max(0, index)];
};

const usd = (input: number, output: number): number =>
  (input * PRICE_TABLE.input_usd_per_mtok +
    output * PRICE_TABLE.output_usd_per_mtok) /
  1_000_000;

/** What a list of calls cost at the price table's list prices. */
export const callsCost = (calls: CallRecord[]): number =>
  usd(
    calls.reduce((sum, call) => sum + call.input_tokens, 0),
    calls.reduce((sum, call) => sum + call.output_tokens, 0),
  );

const round = (value: number, digits: number): number =>
  Number(value.toFixed(digits));

export const summarise = (answers: AnswerRecord[]): Summary => {
  const checks = Object.fromEntries(
    CHECKS.map((name) => [name, emptyTally()]),
  ) as Record<CheckName, Tally>;
  const overall = emptyTally();
  const byKind = Object.fromEntries(
    NOTE_KINDS.map((kind) => [kind, emptyTally()]),
  ) as Record<NoteKind, Tally>;
  const byCase: Record<string, Tally> = {};
  const calls: Record<CallRole, number> = { generate: 0, retry: 0, judge: 0 };
  const tokens = {
    generation: { input: 0, output: 0 },
    judge: { input: 0, output: 0 },
  };
  const latencies: number[] = [];
  let errors = 0;
  let generatorErrors = 0;
  let retried = 0;
  let throttleEvents = 0;
  let waitedMs = 0;

  for (const answer of answers) {
    byCase[answer.case] ??= emptyTally();
    for (const call of answer.calls) {
      calls[call.role]++;
      const bucket = call.role === "judge" ? tokens.judge : tokens.generation;
      bucket.input += call.input_tokens;
      bucket.output += call.output_tokens;
    }
    throttleEvents += answer.throttled.length;
    waitedMs += answer.throttled.reduce((sum, event) => sum + event.wait_ms, 0);

    const failure = kindOf(answer);
    if (failure === "runner") {
      errors++;
      count(byCase[answer.case], "n/a");
      count(byKind[answer.kind], "n/a");
      continue;
    }

    if (answer.retried) retried++;
    if (failure === "generator" || answer.grades === null) {
      generatorErrors++;
      count(overall, "fail");
      count(byKind[answer.kind], "fail");
      count(byCase[answer.case], "fail");
      continue;
    }

    const generationMs = answer.calls
      .filter((call) => call.role !== "judge")
      .reduce((sum, call) => sum + call.ms, 0);
    latencies.push(generationMs / 1000);

    for (const name of CHECKS) {
      count(checks[name], answer.grades[name].result);
    }
    const grade: Grade = answer.pass ? "pass" : "fail";
    count(overall, grade);
    count(byKind[answer.kind], grade);
    count(byCase[answer.case], grade);
  }

  latencies.sort((a, b) => a - b);
  const generationUsd = usd(tokens.generation.input, tokens.generation.output);
  const judgeUsd = usd(tokens.judge.input, tokens.judge.output);
  const graded = answers.length - errors;

  return {
    answers: answers.length,
    errors,
    generator_errors: generatorErrors,
    checks: Object.fromEntries(
      CHECKS.map((name) => [name, finish(checks[name])]),
    ) as Record<CheckName, Tally>,
    overall: finish(overall),
    needed_retry: { count: retried, rate: rate(retried, graded) },
    by_kind: Object.fromEntries(
      NOTE_KINDS.map((kind) => [kind, finish(byKind[kind])]),
    ) as Record<NoteKind, Tally>,
    by_case: Object.fromEntries(
      Object.entries(byCase).map(([id, tally]) => [id, finish(tally)]),
    ),
    calls,
    tokens,
    cost_usd: {
      generation: round(generationUsd, 4),
      judge: round(judgeUsd, 4),
      total: round(generationUsd + judgeUsd, 4),
    },
    latency: {
      median_seconds: percentile(latencies, 50),
      p90_seconds: percentile(latencies, 90),
    },
    throttling: {
      events: throttleEvents,
      waited_seconds: round(waitedMs / 1000, 1),
    },
  };
};

/**
 * Grades a run's saved answers again with the current code checks, with no
 * model calls: format and the AI judge verdict are kept, price, place and
 * listing name are checked again on the saved copy. `cases` must be the cases
 * the run used, for the property of each answer.
 */
export const rescoreRun = (
  run: RunResults,
  cases: EvalCase[],
  meta: Omit<Rescore, "before">,
): RunResults => {
  const answers = run.answers.map((answer): AnswerRecord => {
    if (answer.error !== undefined) {
      // Older runs did not classify errors or mark a retry that threw.
      return {
        ...answer,
        error_kind: answer.error_kind ?? errorKind(answer.error),
        retried:
          answer.retried || answer.calls.some((call) => call.role === "retry"),
      };
    }
    if (answer.grades === null || answer.output === null) return answer;
    const evalCase = cases.find((candidate) => candidate.id === answer.case);
    const property = evalCase && getPropertyById(evalCase.propertyId);
    if (!property) {
      throw new Error(`${run.run}: no property for case ${answer.case}`);
    }
    const grades: Grades = {
      ...answer.grades,
      ...runContentChecks(property, answer.output),
    };
    return {
      ...answer,
      grades,
      pass: Object.values(grades).every((grade) => grade.result === "pass"),
    };
  });
  return {
    ...run,
    summary: summarise(answers),
    answers,
    rescored: [
      ...(run.rescored ?? []),
      {
        ...meta,
        before: { checks: run.summary.checks, overall: run.summary.overall },
      },
    ],
  };
};

/**
 * Why `run` cannot be re-graded offline, or null when it can. The re-grade
 * checks prices and names against lib/properties.ts as it is now, so that
 * file must be unchanged since the run's prompt commit. `listingChanged` is
 * null when the two could not be compared.
 */
export const rescoreRefusal = (
  run: RunResults,
  listingChanged: boolean | null,
): string | null => {
  if (listingChanged === false) return null;
  return listingChanged === null
    ? `cannot re-grade ${run.run}: could not compare lib/properties.ts with its prompt commit ${run.prompt_commit}`
    : `cannot re-grade ${run.run}: lib/properties.ts changed since its prompt commit ${run.prompt_commit}, so prices and names would not match its answers`;
};

/** The latest run of all the cases, which report.md is written for. */
export const latestFullRun = (runs: RunResults[]): RunResults | null =>
  runs
    .filter((run) => run.limit === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0] ?? null;

/**
 * Two runs can share a scoreboard column when they ran the same cases the
 * same number of times, all of them, with the same AI judge rubric.
 */
export const comparable = (a: RunResults, b: RunResults): boolean =>
  a.judge_rubric_sha === b.judge_rubric_sha &&
  a.cases_sha === b.cases_sha &&
  a.trials === b.trials &&
  a.limit === null &&
  b.limit === null;

/** The latest earlier run that `run` can be compared with, if any. */
export const previousComparable = (
  run: RunResults,
  all: RunResults[],
): RunResults | null =>
  all
    .filter(
      (other) =>
        other.run !== run.run &&
        other.started_at < run.started_at &&
        comparable(run, other),
    )
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0] ?? null;

/**
 * The latest earlier full run, comparable or not: when it is not comparable,
 * the report says why this run starts a new line of comparisons.
 */
export const previousFullRun = (
  run: RunResults,
  all: RunResults[],
): RunResults | null =>
  all
    .filter(
      (other) =>
        other.run !== run.run &&
        other.limit === null &&
        other.started_at < run.started_at,
    )
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0] ?? null;

/** What makes `earlier` not comparable with `run`, as short phrases. */
const differences = (run: RunResults, earlier: RunResults): string[] => [
  ...(earlier.judge_rubric_sha === run.judge_rubric_sha
    ? []
    : [
        `a different AI judge rubric (\`${earlier.judge_rubric_sha}\`, now \`${run.judge_rubric_sha}\`)`,
      ]),
  ...(earlier.cases_sha === run.cases_sha
    ? []
    : [`different cases (\`${earlier.cases_sha}\`, now \`${run.cases_sha}\`)`]),
  ...(earlier.trials === run.trials
    ? []
    : [`${earlier.trials} trials, now ${run.trials}`]),
];

export interface AgreementRow {
  run: string;
  case: string;
  trial: number;
  owner: "pass" | "fail";
  owner_reason: string;
  note: string;
  judge: Grade | "missing";
  judge_reason: string;
  agree: boolean;
}

export interface Agreement {
  graded: number;
  agree: number;
  rows: AgreementRow[];
}

/**
 * The owner-labelled answers of `run` that the judge can grade: the answer
 * exists and its copy passed the format rules, as the runner requires before
 * it calls the judge.
 */
export const labelledAnswers = (
  run: RunResults,
  labels: LabelRow[],
): AnswerRecord[] =>
  labels
    .filter((label) => label.run === run.run && label.label !== "")
    .map((label) =>
      run.answers.find(
        (answer) =>
          answer.case === label.case &&
          answer.trial === label.trial &&
          answer.output !== null &&
          answer.grades?.format.result === "pass",
      ),
    )
    .filter((answer): answer is AnswerRecord => answer !== undefined);

/** `run` with one more re-judge recorded; its own grades are unchanged. */
export const withRejudge = (run: RunResults, rejudge: Rejudge): RunResults => ({
  ...run,
  rejudged: [...(run.rejudged ?? []), rejudge],
});

/**
 * The verdict of rubric `rubric` on one saved answer: the latest re-judge
 * with that rubric, else the run's own verdict when the run used it. With
 * `casesSha`, only verdicts given with those case notes count.
 */
export const verdictUnder = (
  run: RunResults,
  answer: AnswerRecord,
  rubric: string,
  casesSha?: string,
): JudgeGrade | null => {
  const notes = (sha: string) => casesSha === undefined || sha === casesSha;
  const rejudged = (run.rejudged ?? [])
    .filter(
      (rejudge) =>
        rejudge.judge_rubric_sha === rubric && notes(rejudge.cases_sha),
    )
    .flatMap((rejudge) => rejudge.answers)
    .filter(
      (candidate) =>
        candidate.case === answer.case && candidate.trial === answer.trial,
    )
    .at(-1);
  if (rejudged) return rejudged.judge;
  return run.judge_rubric_sha === rubric &&
    notes(run.cases_sha) &&
    answer.grades
    ? answer.grades.judge
    : null;
};

/**
 * The answers among `answers` that have no pass or fail verdict from rubric
 * `rubric` with case notes `casesSha`, which a re-judge with --only-missing
 * sends to the judge.
 */
export const withoutVerdict = (
  run: RunResults,
  answers: AnswerRecord[],
  rubric: string,
  casesSha: string,
): AnswerRecord[] =>
  answers.filter((answer) => {
    const result = verdictUnder(run, answer, rubric, casesSha)?.result;
    return result !== "pass" && result !== "fail";
  });

/**
 * Judge versus owner on the labelled rows, with the verdicts of rubric
 * `rubric`. A row whose answer cannot be found, or that this rubric did not
 * grade, counts as a disagreement: the calibration should not look better
 * because of a gap.
 */
export const agreement = (
  labels: LabelRow[],
  runs: RunResults[],
  rubric: string,
): Agreement => {
  const rows: AgreementRow[] = [];
  for (const label of labels) {
    if (label.label === "") continue;
    const run = runs.find((candidate) => candidate.run === label.run);
    const answer = run?.answers.find(
      (candidate) =>
        candidate.case === label.case && candidate.trial === label.trial,
    );
    const judge = run && answer ? verdictUnder(run, answer, rubric) : null;
    rows.push({
      run: label.run,
      case: label.case,
      trial: label.trial,
      owner: label.label,
      owner_reason: label.reason,
      note: label.note,
      judge: judge?.result ?? "missing",
      judge_reason:
        judge?.why ??
        (answer
          ? "not judged with this rubric"
          : "answer not found in the run"),
      agree: judge?.result === label.label,
    });
  }
  return {
    graded: rows.length,
    agree: rows.filter((row) => row.agree).length,
    rows,
  };
};

/** The owner-label check of one judge rubric. */
export interface RubricCalibration extends Agreement {
  rubric_sha: string;
  /** The runs that were judged with this rubric when they ran. */
  runs: string[];
  /** The re-judges the verdicts came from, together; null for the runs' own. */
  rejudge: {
    /** The days they ran, oldest first. */
    dates: string[];
    notes: string[];
    calls: number;
    cost_usd: number;
  } | null;
}

/**
 * Judge versus owner for every rubric that graded the labelled answers: the
 * rubric those runs were judged with, then each rubric they were re-judged
 * with, oldest first.
 */
export const calibrations = (
  labels: LabelRow[],
  runs: RunResults[],
): RubricCalibration[] => {
  const graded = labels.filter((label) => label.label !== "");
  const labelled = runs.filter((run) =>
    graded.some((label) => label.run === run.run),
  );

  // Each rubric once, with the time it first graded a labelled answer.
  const first = new Map<string, string>();
  const seen = (rubric: string, at: string) => {
    const known = first.get(rubric);
    if (known === undefined || at < known) first.set(rubric, at);
  };
  for (const run of labelled) {
    seen(run.judge_rubric_sha, run.started_at);
    for (const rejudge of run.rejudged ?? []) {
      seen(rejudge.judge_rubric_sha, rejudge.at);
    }
  }
  return [...first.entries()]
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([rubric]) => {
      const rejudges = labelled
        .flatMap((run) => run.rejudged ?? [])
        .filter((rejudge) => rejudge.judge_rubric_sha === rubric)
        .sort((a, b) => a.at.localeCompare(b.at));
      const calls = rejudges.flatMap((rejudge) =>
        rejudge.answers.flatMap((answer) => answer.calls),
      );
      const unique = (values: string[]) => [...new Set(values)];
      return {
        ...agreement(graded, runs, rubric),
        rubric_sha: rubric,
        runs: runs
          .filter((run) => run.judge_rubric_sha === rubric)
          .sort((a, b) => a.started_at.localeCompare(b.started_at))
          .map((run) => run.run),
        rejudge:
          rejudges.length > 0
            ? {
                dates: unique(
                  rejudges.map((rejudge) => rejudge.at.slice(0, 10)),
                ),
                notes: unique(rejudges.map((rejudge) => rejudge.note)),
                calls: calls.length,
                cost_usd: round(callsCost(calls), 4),
              }
            : null,
      };
    });
};

const percent = (tally: Tally): string =>
  tally.rate === null
    ? "n/a"
    : `${Math.round(tally.rate * 100)}% (${tally.pass}/${tally.pass + tally.fail})`;

const CHECK_ROWS: {
  name: CheckName | "overall";
  title: string;
  grader: string;
}[] = [
  {
    name: "format",
    title: "Format rules (marketingCopySchema)",
    grader: "code",
  },
  {
    name: "price",
    title: 'Price exactly "N USDC", no other currency',
    grader: "code",
  },
  { name: "place", title: "Place correct (no Spain)", grader: "code" },
  {
    name: "room_name",
    title: "Listing name present (site name or an accepted form)",
    grader: "code",
  },
  {
    name: "judge",
    title: "Faithful to the facts, call to action, natural Spanish",
    grader: "AI judge",
  },
  { name: "overall", title: "Every check passes", grader: "code + AI judge" },
];

const tallyOf = (run: RunResults, name: CheckName | "overall"): Tally =>
  name === "overall" ? run.summary.overall : run.summary.checks[name];

const retryCell = (run: RunResults): string => {
  const { count: retried, rate: retryRate } = run.summary.needed_retry;
  const graded = run.summary.answers - run.summary.errors;
  return retryRate === null
    ? "n/a"
    : `${Math.round(retryRate * 100)}% (${retried}/${graded})`;
};

const firstSentence = (text: string): string =>
  text.split(/(?<=\.)\s/)[0] ?? text;

const columnName = (run: RunResults): string =>
  `${run.label} (\`${run.prompt_commit}\`)`;

const seconds = (value: number | null): string =>
  value === null ? "n/a" : `${value.toFixed(1)} s`;

const money = (value: number): string => `$${value.toFixed(2)}`;

const oneLine = (text: string): string =>
  text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

/**
 * Says that a run's code checks were re-graded, and gives every figure that
 * changed, before and after that re-grade. `index` picks the re-grade: the
 * figures after it are the next re-grade's "before", or the run's summary.
 */
const rescoreNote = (run: RunResults, index: number): string[] => {
  const rescores = run.rescored ?? [];
  const rescore = rescores[index];
  const next = rescores[index + 1]?.before ?? {
    checks: run.summary.checks,
    overall: run.summary.overall,
  };
  const tally =
    (figures: Rescore["before"]) =>
    (name: CheckName | "overall"): Tally =>
      name === "overall" ? figures.overall : figures.checks[name];
  const before = tally(rescore.before);
  const after = tally(next);
  const changed = CHECK_ROWS.filter(
    (row) => percent(before(row.name)) !== percent(after(row.name)),
  ).map(
    (row) =>
      `  - ${row.title}: ${percent(before(row.name))} before, ${percent(after(row.name))} after`,
  );
  return [
    `- Code checks of \`${run.run}\` re-graded offline on ${rescore.at.slice(0, 10)} with the checks at \`${rescore.checks_commit}\`, with no new model calls and the AI judge verdicts unchanged: ${rescore.note}`,
    ...(changed.length > 0 ? changed : ["  - No figure changed."]),
  ];
};

const short = (rubric: string, run: RunResults): string =>
  `\`${rubric}\`${rubric === run.judge_rubric_sha ? " (this run)" : ""}`;

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** The "AI judge versus owner" section, for the rubric `run` was judged with. */
const calibrationSection = (
  run: RunResults,
  checked: RubricCalibration[],
): string[] => {
  const lines: string[] = ["## AI judge versus owner", ""];
  const labelledRuns = [...new Set(checked[0].rows.map((row) => row.run))];
  lines.push(
    `The owner graded ${checked[0].graded} answers in \`labels.jsonl\`, from ${labelledRuns.map((id) => `\`${id}\``).join(", ")}.`,
    "How often the AI judge agrees with the owner belongs to its rubric in `judge.ts`: each scoreboard column shows it for the rubric that run was judged with.",
    "Changing the rubric changes every judge score, so judge scores under different rubrics cannot be compared.",
    "",
    "| Judge rubric | Runs judged with it | Verdicts on the labelled answers | Agrees with owner |",
    "| --- | --- | --- | --- |",
  );
  for (const c of checked) {
    const source = c.rejudge
      ? `re-judged on ${c.rejudge.dates.join(", ")}, ${plural(c.rejudge.calls, "judge call")}, ${money(c.rejudge.cost_usd)}: ${c.rejudge.notes.map(oneLine).join(" Then: ")}`
      : "as judged in the run";
    lines.push(
      `| ${short(c.rubric_sha, run)} | ${c.runs.length === 0 ? "none" : c.runs.join(", ")} | ${source} | ${c.agree} of ${c.graded} |`,
    );
  }
  lines.push("");

  const focus = checked.find((c) => c.rubric_sha === run.judge_rubric_sha);
  if (!focus) {
    lines.push(
      `This run's rubric (\`${run.judge_rubric_sha}\`) has not been checked against the owner's labels yet: re-judge them with \`bun run eval:marketing:rejudge\`.`,
      "",
    );
  } else {
    if (focus.agree < 0.8 * focus.graded) {
      lines.push(
        "That is under 8 of 10, so this run's judge scores should not be trusted on their own yet.",
      );
    }
    if (focus.rejudge) {
      lines.push(
        "This run's rubric was checked by re-judging the saved labelled answers, with no new copy generated.",
        "The labels came before this rubric, which may have been revised to fit them, so its figure is optimistic until answers labelled after the change confirm it.",
      );
    }
    const disagreements = focus.rows.filter((row) => !row.agree);
    if (disagreements.length > 0) {
      lines.push("", `Disagreements with this run's rubric:`, "");
      for (const row of disagreements) {
        lines.push(
          `- \`${row.case}\` trial ${row.trial}: owner ${row.owner}, judge ${row.judge}. Judge's reason: ${oneLine(row.judge_reason)}${row.note === "" ? "" : ` Note: ${oneLine(row.note)}`}`,
        );
      }
    }
    lines.push("");
  }

  const reasonFrom = focus ?? checked[checked.length - 1];
  lines.push(
    `| Case | Trial | Owner | ${checked.map((c) => `Judge ${short(c.rubric_sha, run)}`).join(" | ")} | Owner's reason | Judge's reason, \`${reasonFrom.rubric_sha}\` | Note |`,
    `| --- | --- | --- | ${checked.map(() => "---").join(" | ")} | --- | --- | --- |`,
  );
  reasonFrom.rows.forEach((row, index) => {
    lines.push(
      `| ${row.case} | ${row.trial} | ${row.owner} | ${checked.map((c) => c.rows[index].judge).join(" | ")} | ${oneLine(row.owner_reason)} | ${oneLine(row.judge_reason)} | ${oneLine(row.note)} |`,
    );
  });
  return lines;
};

/** report.md: the scoreboard for `run`, next to `previous` when given. */
export const renderReport = (
  run: RunResults,
  previous: RunResults | null,
  calibration: RubricCalibration[] | null,
  /** The latest earlier full run, shown only when `previous` is null. */
  earlier: RunResults | null = null,
): string => {
  const runs = previous ? [previous, run] : [run];
  const lines: string[] = [];
  const s = run.summary;

  lines.push("# Marketing copy eval report", "");
  lines.push(
    "Generated by `bun run eval:marketing` (or `bun run eval:marketing:report`).",
    "Do not edit by hand.",
    "",
  );
  lines.push(
    `- Run: \`results/${run.run}.json\`, ${run.started_at.slice(0, 10)}`,
    `- Model: \`${run.model}\`, effort \`${run.effort}\``,
    `- Prompt commit: \`${run.prompt_commit}\`${run.prompt_dirty ? " plus uncommitted edits" : ""}`,
    `- System prompt starts: "${firstSentence(run.system_prompt)}"`,
    `- AI judge rubric: \`${run.judge_rubric_sha}\` (\`judge.ts\`)`,
    `- ${run.cases} cases x ${run.trials} trials = ${s.answers} answers${run.limit === null ? "" : ` (limited to the first ${run.limit} cases)`}`,
  );
  if (!previous && earlier) {
    const why = differences(run, earlier);
    lines.push(
      `- Not compared with \`results/${earlier.run}.json\`${why.length === 0 ? "" : `, which ran with ${why.join(" and ")}`}: its figures are not comparable with this run's, so this run is the baseline later runs are compared with.`,
    );
  }
  if (previous) {
    lines.push(
      `- Compared with: \`results/${previous.run}.json\` ("${firstSentence(previous.system_prompt)}")`,
    );
  }
  for (const r of runs) {
    (r.rescored ?? []).forEach((_, index) =>
      lines.push(...rescoreNote(r, index)),
    );
  }
  lines.push("");

  lines.push("## Scoreboard", "");
  lines.push(
    "Each check's rate is over the answers that have copy to grade; a check that does not apply to an answer is left out of its rate.",
    "An answer where the generator gave no copy (token limit, refusal, empty answer), as a real request would, counts as a fail in Every check passes and by kind of notes.",
    "Runner errors (network, 429 / 529 retries used up, or a failed judge call on copy that passed every code check) are left out of every rate.",
    "",
  );
  lines.push(
    `| Check | Grader | ${runs.map(columnName).join(" | ")} |`,
    `| --- | --- | ${runs.map(() => "---").join(" | ")} |`,
  );
  for (const row of CHECK_ROWS) {
    lines.push(
      `| ${row.title} | ${row.grader} | ${runs.map((r) => percent(tallyOf(r, row.name))).join(" | ")} |`,
    );
  }
  lines.push(
    `| Needed the retry | code | ${runs.map(retryCell).join(" | ")} |`,
    `| No copy: generator error, a fail overall | generator | ${runs.map((r) => String(r.summary.generator_errors ?? 0)).join(" | ")} |`,
    `| Runner errors, left out of every rate | runner | ${runs.map((r) => String(r.summary.errors)).join(" | ")} |`,
  );
  const checked = calibration ?? [];
  if (checked.length > 0) {
    // Agreement belongs to the rubric a run was judged with.
    const cell = (r: RunResults): string => {
      const found = checked.find((c) => c.rubric_sha === r.judge_rubric_sha);
      return found ? `${found.agree} of ${found.graded}` : "not checked";
    };
    lines.push(
      `| AI judge agrees with owner | owner | ${runs.map(cell).join(" | ")} |`,
    );
  }
  lines.push("");

  lines.push("## Cost and speed", "");
  lines.push(
    `| | ${runs.map(columnName).join(" | ")} |`,
    `| --- | ${runs.map(() => "---").join(" | ")} |`,
    `| Model calls (generate + retry + judge) | ${runs.map((r) => `${r.summary.calls.generate} + ${r.summary.calls.retry} + ${r.summary.calls.judge}`).join(" | ")} |`,
    `| Tokens in / out, generation | ${runs.map((r) => `${r.summary.tokens.generation.input} / ${r.summary.tokens.generation.output}`).join(" | ")} |`,
    `| Tokens in / out, judge | ${runs.map((r) => `${r.summary.tokens.judge.input} / ${r.summary.tokens.judge.output}`).join(" | ")} |`,
    `| Cost, generation + judge | ${runs.map((r) => `${money(r.summary.cost_usd.total)} (${money(r.summary.cost_usd.generation)} + ${money(r.summary.cost_usd.judge)})`).join(" | ")} |`,
    `| Generation latency, median / p90 | ${runs.map((r) => `${seconds(r.summary.latency.median_seconds)} / ${seconds(r.summary.latency.p90_seconds)}`).join(" | ")} |`,
    `| Throttled (429 / 529), waited | ${runs.map((r) => `${r.summary.throttling.events}, ${r.summary.throttling.waited_seconds} s`).join(" | ")} |`,
    `| Wall time | ${runs.map((r) => `${Math.round(r.duration_seconds)} s`).join(" | ")} |`,
    "",
    `Cost uses list prices of $${PRICE_TABLE.input_usd_per_mtok} per million input tokens and $${PRICE_TABLE.output_usd_per_mtok} per million output tokens for \`${PRICE_TABLE.model}\` (${PRICE_TABLE.source}, checked ${PRICE_TABLE.checked}).`,
    "",
  );

  lines.push("## By kind of campaign notes", "");
  lines.push(
    `| Notes | ${runs.map(columnName).join(" | ")} |`,
    `| --- | ${runs.map(() => "---").join(" | ")} |`,
  );
  for (const kind of NOTE_KINDS) {
    lines.push(
      `| ${kind} | ${runs.map((r) => percent(r.summary.by_kind[kind])).join(" | ")} |`,
    );
  }
  lines.push("");

  lines.push(`## Failures in ${run.label}`, "");
  const failures = run.answers.filter((answer) => !answer.pass);
  if (failures.length === 0) {
    lines.push("None.", "");
  } else {
    lines.push("| Case | Trial | Failed | Why |", "| --- | --- | --- | --- |");
    for (const answer of failures) {
      const failure = kindOf(answer);
      if (failure !== null || answer.grades === null) {
        const label = failure === "generator" ? "no copy" : "runner error";
        lines.push(
          `| ${answer.case} | ${answer.trial} | ${label} | ${oneLine(answer.error ?? answer.grades?.judge.why ?? "no grades")} |`,
        );
        continue;
      }
      const grades = answer.grades;
      const failed = CHECKS.filter(
        (name) =>
          grades[name].result !== "pass" && grades[name].result !== "n/a",
      );
      lines.push(
        `| ${answer.case} | ${answer.trial} | ${failed.join(", ")} | ${oneLine(failed.map((name) => grades[name].why).join("; "))} |`,
      );
    }
    lines.push("");
  }

  if (checked.length > 0) {
    lines.push(...calibrationSection(run, checked), "");
  }

  return lines.join("\n");
};
