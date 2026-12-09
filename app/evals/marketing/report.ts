/**
 * Rewrites report.md for the latest full run from the committed results, with
 * no API calls. Use it after adding owner labels to labels.jsonl.
 *
 *   bun run eval:marketing:report
 */
import { loadRuns, writeReport } from "./files";
import { latestFullRun } from "./results";

const main = () => {
  if (process.argv.length > 2) {
    throw new Error("usage: bun run eval:marketing:report");
  }
  const runs = loadRuns();
  const run = latestFullRun(runs);
  if (!run) throw new Error("no full run in results/ yet");
  console.log(`Wrote ${writeReport(run, runs)} for ${run.run}`);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
