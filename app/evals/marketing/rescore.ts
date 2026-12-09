/**
 * Grades the saved answers of a committed run again with the current code
 * checks and error classification, with no API calls, rewrites its results
 * file, and rebuilds report.md for the latest full run. Use it after fixing a
 * false failure in lib/marketing/eval-checks.ts or a scoring rule in
 * results.ts. The AI judge verdicts and the format grades are kept as they
 * were.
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
import {
  CHECKS,
  latestFullRun,
  rescoreRefusal,
  rescoreRun,
  type RunResults,
} from "./results";

const USAGE =
  'usage: bun run eval:marketing:rescore --run <id> --note "<what was corrected>"';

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
  const refusal = rescoreRefusal(run, listingChangedSince(run.prompt_commit));
  if (refusal) throw new Error(refusal);

  const graders = [
    "lib/marketing/eval-checks.ts",
    "evals/marketing/results.ts",
  ];
  if (git("status", "--porcelain", "--", ...graders)) {
    throw new Error(
      `commit ${graders.join(" and ")} first, so the re-grade names the code it used`,
    );
  }

  const rescored = rescoreRun(run, cases, {
    at: new Date().toISOString(),
    checks_commit: git("rev-parse", "--short", "HEAD"),
    note,
  });
  const file = writeRun(rescored);
  // report.md always shows the latest full run against its comparison run,
  // whichever run was re-graded, as `bun run eval:marketing:report` does.
  const runs = loadRuns();
  const report = writeReport(latestFullRun(runs) ?? rescored, runs);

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
