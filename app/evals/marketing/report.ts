/**
 * Rewrites report.md from the committed results, with no API calls. Use it
 * after adding owner labels to labels.jsonl, or to show an older run.
 *
 *   bun run eval:marketing:report              # the latest full run
 *   bun run eval:marketing:report --run <id>   # a given results/<id>.json
 */
import { loadRuns, writeReport } from "./files";

const main = () => {
  const args = process.argv.slice(2);
  const runs = loadRuns();
  let run;
  if (args[0] === "--run" && args[1]) {
    run = runs.find((candidate) => candidate.run === args[1]);
    if (!run) throw new Error(`no results/${args[1]}.json`);
  } else if (args.length === 0) {
    run = runs
      .filter((candidate) => candidate.limit === null)
      .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
    if (!run) throw new Error("no full run in results/ yet");
  } else {
    throw new Error("usage: bun run eval:marketing:report [--run <id>]");
  }
  console.log(`Wrote ${writeReport(run, runs)} for ${run.run}`);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
