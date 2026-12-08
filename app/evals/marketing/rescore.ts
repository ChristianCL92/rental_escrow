/**
 * Grades the saved answers of a committed run again with the current code
 * checks, with no API calls, and rewrites its results file and report.md. Use
 * it after fixing a false failure in lib/marketing/eval-checks.ts. The AI judge
 * verdicts and the format grades are kept as they were.
 *
 *   bun run eval:marketing:rescore --run <id> --note "<what was corrected>"
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APP_DIR,
  loadCases,
  loadRuns,
  RESULTS_DIR,
  writeReport,
  writeRun,
} from "./files";
import { CHECKS, rescoreRun, type RunResults } from "./results";

const USAGE =
  'usage: bun run eval:marketing:rescore --run <id> --note "<what was corrected>"';

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: APP_DIR, encoding: "utf8" }).trim();

const main = () => {
  const args = process.argv.slice(2);
  const flag = (name: string): string => {
    const index = args.indexOf(name);
    const value = index === -1 ? undefined : args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${name} is required\n${USAGE}`);
    }
    return value;
  };
  const id = flag("--run");
  const note = flag("--note");

  const run = JSON.parse(
    readFileSync(join(RESULTS_DIR, `${id}.json`), "utf8"),
  ) as RunResults;
  const { cases, sha } = loadCases();
  if (sha !== run.cases_sha) {
    throw new Error(
      `${id} ran cases ${run.cases_sha}, but cases.jsonl is now ${sha}; the answers cannot be matched to their listings`,
    );
  }
  if (git("status", "--porcelain", "--", "lib/marketing/eval-checks.ts")) {
    throw new Error(
      "commit lib/marketing/eval-checks.ts first, so the re-grade names the checks it used",
    );
  }

  const rescored = rescoreRun(run, cases, {
    at: new Date().toISOString(),
    checks_commit: git("rev-parse", "--short", "HEAD"),
    note,
  });
  const file = writeRun(rescored);
  const report = writeReport(
    rescored,
    loadRuns().map((r) => (r.run === id ? rescored : r)),
  );

  const pct = (pass: number, fail: number) =>
    `${pass + fail === 0 ? "n/a" : `${Math.round((pass / (pass + fail)) * 100)}%`} (${pass}/${pass + fail})`;
  console.log(id);
  for (const name of CHECKS) {
    const before = run.summary.checks[name];
    const after = rescored.summary.checks[name];
    console.log(
      `  ${name.padEnd(10)} ${pct(before.pass, before.fail)} -> ${pct(after.pass, after.fail)}`,
    );
  }
  const { overall: before } = run.summary;
  const { overall: after } = rescored.summary;
  console.log(
    `  ${"overall".padEnd(10)} ${pct(before.pass, before.fail)} -> ${pct(after.pass, after.fail)}`,
  );
  console.log(`\nWrote ${file}\nWrote ${report}`);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
