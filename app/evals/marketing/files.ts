import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JUDGE_RUBRIC, JUDGE_SYSTEM } from "./judge";
import {
  calibrations,
  caseSchema,
  labelSchema,
  previousComparable,
  previousFullRun,
  renderReport,
  type EvalCase,
  type LabelRow,
  type RunResults,
} from "./results";

/** File locations and reading / writing for the eval. */

export const EVAL_DIR = dirname(fileURLToPath(import.meta.url));
export const APP_DIR = join(EVAL_DIR, "..", "..");
export const CASES_FILE = join(EVAL_DIR, "cases.jsonl");
export const LABELS_FILE = join(EVAL_DIR, "labels.jsonl");
export const RESULTS_DIR = join(EVAL_DIR, "results");
export const REPORT_FILE = join(EVAL_DIR, "report.md");

export const sha = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

/** Names the judge's system prompt and rubric as they are now. */
export const judgeRubricSha = (): string => sha(JUDGE_SYSTEM + JUDGE_RUBRIC);

const jsonLines = (text: string): { line: number; value: unknown }[] =>
  text
    .split("\n")
    .map((line, index) => ({ line: index + 1, text: line.trim() }))
    .filter(({ text: line }) => line !== "")
    .map(({ line, text: content }) => {
      try {
        return { line, value: JSON.parse(content) as unknown };
      } catch {
        throw new Error(`line ${line} is not valid JSON`);
      }
    });

export const loadCases = (): { cases: EvalCase[]; sha: string } => {
  const text = readFileSync(CASES_FILE, "utf8");
  const cases = jsonLines(text).map(({ line, value }) => {
    const parsed = caseSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(`cases.jsonl line ${line}: ${parsed.error.message}`);
    }
    return parsed.data;
  });
  const ids = new Set<string>();
  for (const evalCase of cases) {
    if (ids.has(evalCase.id)) {
      throw new Error(`cases.jsonl: duplicate case id ${evalCase.id}`);
    }
    ids.add(evalCase.id);
  }
  return { cases, sha: sha(text) };
};

export const loadLabels = (): LabelRow[] => {
  if (!existsSync(LABELS_FILE)) return [];
  return jsonLines(readFileSync(LABELS_FILE, "utf8")).map(({ line, value }) => {
    const parsed = labelSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(`labels.jsonl line ${line}: ${parsed.error.message}`);
    }
    return parsed.data;
  });
};

/** Whether `later` holds every record of `earlier`, in order, and maybe more. */
const extendsRecords = (earlier: unknown[] = [], later: unknown[] = []) =>
  earlier.length <= later.length &&
  earlier.every(
    (record, index) => JSON.stringify(record) === JSON.stringify(later[index]),
  );

/**
 * Every run in the committed results/ folder plus any extra folders (a run's
 * --out folder), once each. A run in an extra folder replaces the committed
 * copy of the same run when it is a later version of it: it keeps every
 * re-grade and re-judge the committed copy has. Otherwise it is stale, and
 * this throws rather than drop those records.
 */
export const loadRuns = (...extraDirs: string[]): RunResults[] => {
  const runs = new Map<string, { run: RunResults; file: string }>();
  for (const dir of [RESULTS_DIR, ...extraDirs]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      const file = join(dir, name);
      const run = JSON.parse(readFileSync(file, "utf8")) as RunResults;
      const known = runs.get(run.run);
      if (
        known &&
        !(
          extendsRecords(known.run.rescored, run.rescored) &&
          extendsRecords(known.run.rejudged, run.rejudged)
        )
      ) {
        throw new Error(
          `${file} lacks re-grades or re-judges that ${known.file} has: delete it, or copy ${known.file} over it, and run again`,
        );
      }
      runs.set(run.run, { run, file });
    }
  }
  return [...runs.values()].map(({ run }) => run);
};

export const writeRun = (run: RunResults, dir = RESULTS_DIR): string => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${run.run}.json`);
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
};

/** Rewrites report.md for `run`, against the latest comparable earlier run. */
export const writeReport = (
  run: RunResults,
  all: RunResults[],
  file = REPORT_FILE,
): string => {
  const previous = previousComparable(run, all);
  const calibration = calibrations(loadLabels(), all);
  writeFileSync(
    file,
    renderReport(run, previous, calibration, previousFullRun(run, all)),
  );
  return file;
};
