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
 * same number of times, all of them.
 */
export const comparable = (a: RunResults, b: RunResults): boolean =>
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
 * Judge versus owner on the labelled rows. A row whose answer cannot be found,
 * or that the judge did not grade, counts as a disagreement: the calibration
 * should not look better because of a gap.
 */
export const agreement = (
  labels: LabelRow[],
  runs: RunResults[],
): Agreement => {
  const rows: AgreementRow[] = [];
  for (const label of labels) {
    if (label.label === "") continue;
    const answer = runs
      .find((run) => run.run === label.run)
      ?.answers.find(
        (candidate) =>
          candidate.case === label.case && candidate.trial === label.trial,
      );
    const judge = answer?.grades?.judge;
    rows.push({
      run: label.run,
      case: label.case,
      trial: label.trial,
      owner: label.label,
      owner_reason: label.reason,
      note: label.note,
      judge: judge?.result ?? "missing",
      judge_reason: judge?.why ?? "answer not found in the run",
      agree: judge?.result === label.label,
    });
  }
  return {
    graded: rows.length,
    agree: rows.filter((row) => row.agree).length,
    rows,
  };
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
    title: "Faithful to the facts, natural Spanish",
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

/** report.md: the scoreboard for `run`, next to `previous` when given. */
export const renderReport = (
  run: RunResults,
  previous: RunResults | null,
  calibration: Agreement | null,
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
    `- ${run.cases} cases x ${run.trials} trials = ${s.answers} answers${run.limit === null ? "" : ` (limited to the first ${run.limit} cases)`}`,
  );
  if (previous) {
    lines.push(
      `- Compared with: \`results/${previous.run}.json\` ("${firstSentence(previous.system_prompt)}")`,
    );
    if (previous.judge_rubric_sha !== run.judge_rubric_sha) {
      lines.push(
        "- The judge rubric changed between these runs, so the AI judge rows are not directly comparable.",
      );
    }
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
  if (calibration && calibration.graded > 0) {
    // The owner labels answers of one run; the other column shows a dash.
    const cell = (r: RunResults): string => {
      const rows = calibration.rows.filter((row) => row.run === r.run);
      return rows.length === 0
        ? "-"
        : `${rows.filter((row) => row.agree).length} of ${rows.length}`;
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

  if (calibration && calibration.graded > 0) {
    lines.push("## AI judge versus owner", "");
    lines.push(
      `The owner graded ${calibration.graded} answers in \`labels.jsonl\`; the AI judge agreed on ${calibration.agree}.`,
    );
    if (calibration.agree < 8 * (calibration.graded / 10)) {
      lines.push(
        "That is under 8 of 10, so the judge's scores should not be trusted on their own yet.",
        "The rubric was not tuned to raise this figure; what each disagreement shows is a follow-up.",
      );
    }
    const disagreements = calibration.rows.filter((row) => !row.agree);
    if (disagreements.length > 0) {
      lines.push("", "Disagreements:", "");
      for (const row of disagreements) {
        lines.push(
          `- \`${row.case}\` trial ${row.trial}: owner ${row.owner}, judge ${row.judge}.${row.note === "" ? "" : ` ${oneLine(row.note)}`}`,
        );
      }
    }
    lines.push(
      "",
      "| Case | Trial | Owner | Judge | Agree | Owner's reason | Judge's reason | Note |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const row of calibration.rows) {
      lines.push(
        `| ${row.case} | ${row.trial} | ${row.owner} | ${row.judge} | ${row.agree ? "yes" : "no"} | ${oneLine(row.owner_reason)} | ${oneLine(row.judge_reason)} | ${oneLine(row.note)} |`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
};
