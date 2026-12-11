import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPropertyById } from "../../lib/properties";
import type { Channel } from "../../lib/marketing/generate";
import {
  buildJudgePrompt,
  failedJudgeCall,
  judgeCopy,
  JudgeError,
  RAW_KEEP_CHARS,
  readJudgeAnswer,
} from "./judge";
import { loadLabels, loadRuns, writeRun } from "./files";
import {
  agreement,
  calibrations,
  errorKind,
  labelledAnswers,
  latestFullRun,
  previousComparable,
  previousFullRun,
  renderReport,
  rescoreRefusal,
  rescoreRun,
  summarise,
  withoutVerdict,
  withRejudge,
  type AnswerRecord,
  type LabelRow,
  type Rejudge,
  type RunResults,
} from "./results";

const cave = getPropertyById("apartment-cave")!;

const verdict = (fields: Record<string, string>) => JSON.stringify(fields);

/** The grade in a judge reply, failing the test when it is not a verdict. */
const gradeOf = (raw: string, channels: Channel[]) => {
  const reading = readJudgeAnswer(raw, channels);
  if (!reading.ok) throw new Error(reading.problem);
  return reading.grade;
};

/** Why a judge reply is not a verdict, failing the test when it is one. */
const problemOf = (raw: string, channels: Channel[]): string => {
  const reading = readJudgeAnswer(raw, channels);
  if (reading.ok) throw new Error("expected a rejected reply");
  return reading.problem;
};

const fullVerdict = (overrides: Record<string, string> = {}) =>
  verdict({
    faithful: "pass",
    call_to_action: "n/a",
    natural_spanish: "pass",
    reason: "ok",
    ...overrides,
  });

describe("readJudgeAnswer", () => {
  it("passes only when faithful passes and the Spanish does not fail", () => {
    expect(gradeOf(fullVerdict(), ["whatsapp"]).result).toBe("pass");
    expect(
      gradeOf(
        fullVerdict({ call_to_action: "pass", natural_spanish: "fail" }),
        ["whatsapp"],
      ).result,
    ).toBe("fail");
    expect(
      gradeOf(
        "```json\n" +
          fullVerdict({
            faithful: "fail",
            natural_spanish: "n/a",
            reason: "jacuzzi",
          }) +
          "\n```",
        ["instagram"],
      ),
    ).toEqual({
      result: "fail",
      faithful: "fail",
      call_to_action: "n/a",
      natural_spanish: "n/a",
      why: "jacuzzi",
    });
  });

  it("fails copy that skips the call to action the notes ask for", () => {
    const grade = gradeOf(
      fullVerdict({
        call_to_action: "fail",
        reason: "asks to book instead of checking the dates on the website",
      }),
      ["whatsapp"],
    );
    expect(grade).toMatchObject({ result: "fail", call_to_action: "fail" });
  });

  it("ignores a Spanish grade when there is no WhatsApp message", () => {
    const grade = gradeOf(fullVerdict({ natural_spanish: "fail" }), [
      "instagram",
    ]);
    expect(grade.natural_spanish).toBe("n/a");
    expect(grade.result).toBe("pass");
  });

  it("keeps the grades of a verdict with an empty reason", () => {
    // The likely shape of the two 32-token replies that voided r01-wa-long's
    // re-judge on 2026-12-11: every grade present, the reason left empty.
    const grade = gradeOf(fullVerdict({ call_to_action: "fail", reason: "" }), [
      "whatsapp",
    ]);
    expect(grade).toMatchObject({
      result: "fail",
      call_to_action: "fail",
      why: "(the judge gave no reason)",
    });
  });

  it("says why a reply is not a verdict", () => {
    expect(problemOf("Looks good to me!", ["instagram"])).toBe(
      "the response was not valid JSON",
    );
    expect(
      problemOf(fullVerdict({ faithful: "maybe" }), ["instagram"]),
    ).toContain("faithful");
    // A verdict without the call to action grade is not a complete verdict.
    expect(
      problemOf(
        verdict({ faithful: "pass", natural_spanish: "pass", reason: "x" }),
        ["whatsapp"],
      ),
    ).toContain("call_to_action");
  });
});

describe("buildJudgePrompt", () => {
  it("gives the judge the listing facts, the notes and only the requested copy", () => {
    const prompt = buildJudgePrompt(cave, "Family trip", ["instagram"], {
      instagram_caption: "Cave apartment, 75 USDC. #a #b #c",
      whatsapp_message_es: "not requested",
    });
    expect(prompt).toContain("Colombian Andes");
    expect(prompt).toContain("Price: 75 USDC per night");
    expect(prompt).toContain("Equipped Kitchen");
    expect(prompt).toContain("Pool");
    expect(prompt).toContain("<notes>\nFamily trip\n</notes>");
    expect(prompt).toContain("Cave apartment, 75 USDC.");
    expect(prompt).not.toContain("not requested");
  });
});

describe("judgeCopy", () => {
  const judge = (replies: string[], prompts: string[]) =>
    judgeCopy(
      cave,
      "",
      ["instagram"],
      { instagram_caption: "x" },
      {
        generate: async ({ prompt }) => {
          prompts.push(prompt);
          return replies[prompts.length - 1];
        },
      },
    );

  it("asks again with the same prompt, and keeps the rejected reply", async () => {
    const prompts: string[] = [];
    const grade = await judge(
      [verdict({ faithful: "pass", reason: "short" }), fullVerdict()],
      prompts,
    );
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toBe(prompts[0]);
    expect(grade.result).toBe("pass");
    expect(grade.rejected).toEqual([
      {
        problem: expect.stringContaining("call_to_action"),
        raw: verdict({ faithful: "pass", reason: "short" }),
      },
    ]);
  });

  it("gives up after two rejected replies and keeps both, truncated", async () => {
    const long = `no JSON here ${"x".repeat(RAW_KEEP_CHARS)}`;
    const prompts: string[] = [];
    let error: unknown;
    try {
      await judge(["no JSON here", long], prompts);
    } catch (caught) {
      error = caught;
    }
    expect(prompts).toHaveLength(2);
    expect(error).toBeInstanceOf(JudgeError);
    const rejected = (error as JudgeError).rejected;
    expect(rejected.map((reply) => reply.raw)).toEqual([
      "no JSON here",
      long.slice(0, RAW_KEEP_CHARS),
    ]);

    // The failed grade a results file records carries both replies.
    const grade = failedJudgeCall(error, (e) => String(e));
    expect(grade).toMatchObject({
      result: "n/a",
      why: "judge call failed: JudgeError: the judge did not return a valid verdict twice",
    });
    expect(grade.rejected).toEqual(rejected);
  });

  it("records a failed call that never got a reply without replies", () => {
    const grade = failedJudgeCall(new Error("timeout"), (e) => String(e));
    expect(grade.result).toBe("n/a");
    expect(grade.rejected).toBeUndefined();
  });
});

const pass = { result: "pass" as const, why: "ok" };
const fail = { result: "fail" as const, why: "bad" };

const answer = (overrides: Partial<AnswerRecord> = {}): AnswerRecord => ({
  case: "c1",
  trial: 1,
  kind: "empty",
  channels: ["instagram"],
  retried: false,
  output: { instagram_caption: "x" },
  grades: {
    format: pass,
    price: pass,
    place: pass,
    room_name: pass,
    judge: { ...pass, faithful: "pass", natural_spanish: "n/a" },
  },
  pass: true,
  calls: [
    { role: "generate", input_tokens: 1_000_000, output_tokens: 0, ms: 2000 },
    { role: "judge", input_tokens: 0, output_tokens: 1_000_000, ms: 500 },
  ],
  throttled: [],
  ...overrides,
});

describe("summarise", () => {
  const answers = [
    answer(),
    answer({
      trial: 2,
      retried: true,
      pass: false,
      grades: { ...answer().grades!, place: fail },
      throttled: [{ role: "generate", status: 429, wait_ms: 2500 }],
    }),
    answer({ trial: 3, grades: null, pass: false, error: "LlmError: down" }),
  ];
  const summary = summarise(answers);

  it("counts pass rates over graded answers, leaving errors out", () => {
    expect(summary.answers).toBe(3);
    expect(summary.errors).toBe(1);
    expect(summary.checks.place).toEqual({
      pass: 1,
      fail: 1,
      na: 0,
      rate: 0.5,
    });
    expect(summary.checks.format.rate).toBe(1);
    expect(summary.overall.rate).toBe(0.5);
    expect(summary.needed_retry).toEqual({ count: 1, rate: 0.5 });
    expect(summary.by_case.c1).toEqual({ pass: 1, fail: 1, na: 1, rate: 0.5 });
  });

  it("prices tokens at the list price table", () => {
    // 3 generation calls at 1M input tokens ($3 each) and 3 judge calls at 1M
    // output tokens ($15 each).
    expect(summary.cost_usd).toEqual({ generation: 9, judge: 45, total: 54 });
    expect(summary.calls).toEqual({ generate: 3, retry: 0, judge: 3 });
  });

  it("measures generation latency and throttling", () => {
    expect(summary.latency.median_seconds).toBe(2);
    expect(summary.throttling).toEqual({ events: 1, waited_seconds: 2.5 });
  });
});

const run = (overrides: Partial<RunResults>): RunResults => {
  const answers = [answer()];
  return {
    run: "r",
    label: "r",
    started_at: "2026-12-08T10:00:00.000Z",
    finished_at: "2026-12-08T10:05:00.000Z",
    duration_seconds: 300,
    model: "claude-sonnet-4-6",
    effort: "low",
    prompt_commit: "abc1234",
    prompt_dirty: false,
    system_prompt:
      "You write short marketing copy for a rural guesthouse in Spain. More.",
    judge_rubric_sha: "j",
    cases_sha: "c",
    cases: 1,
    trials: 3,
    limit: null,
    concurrency: 3,
    price_table: {
      model: "claude-sonnet-4-6",
      input_usd_per_mtok: 3,
      output_usd_per_mtok: 15,
      source: "https://platform.claude.com/docs/en/about-claude/pricing",
      checked: "2026-12-08",
    },
    summary: summarise(answers),
    answers,
    ...overrides,
  };
};

describe("previousComparable", () => {
  const baseline = run({
    run: "baseline",
    started_at: "2026-12-08T09:00:00.000Z",
  });
  const smoke = run({
    run: "smoke",
    started_at: "2026-12-08T09:30:00.000Z",
    limit: 2,
  });
  const otherCases = run({
    run: "other",
    started_at: "2026-12-08T09:40:00.000Z",
    cases_sha: "x",
  });
  const after = run({ run: "after", started_at: "2026-12-08T10:00:00.000Z" });

  it("picks the latest earlier full run of the same cases and trials", () => {
    expect(
      previousComparable(after, [baseline, smoke, otherCases, after])?.run,
    ).toBe("baseline");
  });

  it("returns null for the first run and for limited runs", () => {
    expect(previousComparable(baseline, [baseline, after])).toBeNull();
    expect(previousComparable(smoke, [baseline, smoke])).toBeNull();
  });

  it("starts a new line when only the judge rubric changed", () => {
    const newRubric = run({
      run: "new-rubric",
      started_at: "2026-12-08T11:00:00.000Z",
      judge_rubric_sha: "j2",
    });
    const runs = [baseline, after, newRubric];
    expect(previousComparable(newRubric, runs)).toBeNull();
    const report = renderReport(
      newRubric,
      previousComparable(newRubric, runs),
      null,
      previousFullRun(newRubric, runs),
    );
    expect(report).toContain(
      "- Not compared with `results/after.json`, which ran with a different AI judge rubric (`j`, now `j2`): its figures are not comparable with this run's, so this run is the baseline later runs are compared with.",
    );
    expect(report).toContain("| Check | Grader | r (`abc1234`) |");
  });
});

describe("agreement", () => {
  const baseline = run({ run: "baseline" });

  it("compares owner labels with the judge and skips ungraded rows", () => {
    const result = agreement(
      [
        {
          run: "baseline",
          case: "c1",
          trial: 1,
          label: "pass",
          reason: "",
          note: "",
        },
        {
          run: "baseline",
          case: "c1",
          trial: 1,
          label: "fail",
          reason: "Spain",
          note: "",
        },
        {
          run: "baseline",
          case: "c1",
          trial: 1,
          label: "",
          reason: "",
          note: "",
        },
      ],
      [baseline],
      "j",
    );
    expect(result.graded).toBe(2);
    expect(result.agree).toBe(1);
  });

  it("counts a label whose answer is missing as a disagreement", () => {
    const result = agreement(
      [
        {
          run: "baseline",
          case: "nope",
          trial: 1,
          label: "pass",
          reason: "",
          note: "",
        },
      ],
      [baseline],
      "j",
    );
    expect(result).toMatchObject({ graded: 1, agree: 0 });
    expect(result.rows[0].judge).toBe("missing");
  });
});

const label = (
  overrides: Partial<LabelRow> & Pick<LabelRow, "case" | "label">,
): LabelRow => ({
  run: "baseline",
  trial: 1,
  reason: "",
  note: "",
  ...overrides,
});

describe("renderReport", () => {
  it("puts the previous run and this run side by side", () => {
    const before = run({ run: "baseline", label: "baseline" });
    const after = run({
      run: "after-fix",
      label: "after-fix",
      prompt_commit: "def5678",
      system_prompt:
        "You write short marketing copy for a rural guesthouse in the Colombian Andes. More.",
    });
    const report = renderReport(
      after,
      before,
      calibrations([label({ case: "c1", label: "pass" })], [before, after]),
    );
    expect(report).toContain(
      "| Check | Grader | baseline (`abc1234`) | after-fix (`def5678`) |",
    );
    expect(report).toContain(
      "| Place correct (no Spain) | code | 100% (1/1) | 100% (1/1) |",
    );
    // Both runs were judged with rubric j, which the label checked.
    expect(report).toContain(
      "| AI judge agrees with owner | owner | 1 of 1 | 1 of 1 |",
    );
    expect(report).toContain("- AI judge rubric: `j` (`judge.ts`)");
    expect(report).toContain(
      '"You write short marketing copy for a rural guesthouse in the Colombian Andes."',
    );
    expect(report).not.toContain("\u2014");
  });

  it("lists each disagreement with its note, and flags under 8 of 10", () => {
    const base = run({ run: "baseline" });
    const rows = Array.from({ length: 10 }, (_, index) =>
      label({
        case: "c1",
        label: index < 7 ? "pass" : "fail",
        note: index === 9 ? "Rubric gap: queued as a follow-up." : "",
      }),
    );
    const report = renderReport(base, null, calibrations(rows, [base]));
    expect(report).toContain(
      "| `j` (this run) | baseline | as judged in the run | 7 of 10 |",
    );
    expect(report).toContain("That is under 8 of 10");
    expect(report).toContain(
      "- `c1` trial 1: owner fail, judge pass. Judge's reason: ok Note: Rubric gap: queued as a follow-up.",
    );
    expect(report).not.toContain("optimistic");
  });
});

describe("re-judging the owner-labelled answers", () => {
  const judged = (result: "pass" | "fail", why = result) => ({
    result,
    faithful: result,
    natural_spanish: "n/a" as const,
    why,
  });
  const answers = [
    answer({ case: "c1" }),
    answer({ case: "c2" }),
    answer({
      case: "c3",
      grades: {
        ...answer().grades!,
        format: fail,
        judge: {
          result: "n/a",
          faithful: "n/a",
          natural_spanish: "n/a",
          why: "not judged: the copy failed the format rules",
        },
      },
      pass: false,
    }),
  ];
  const baseline = run({
    run: "baseline",
    label: "baseline",
    judge_rubric_sha: "old",
    started_at: "2026-12-08T09:00:00.000Z",
    answers,
    summary: summarise(answers),
  });
  const labels = [
    label({ case: "c1", label: "pass" }),
    label({ case: "c2", label: "fail", reason: "false season" }),
    label({ case: "c3", label: "fail" }),
    label({ case: "c1", label: "" }),
    label({ run: "other", case: "c1", label: "pass" }),
  ];
  const rejudge = (
    at: string,
    rubric: string,
    verdicts: Record<string, "pass" | "fail">,
  ): Rejudge => ({
    at,
    commit: "fff0000",
    model: "claude-sonnet-4-6",
    effort: "low",
    judge_rubric_sha: rubric,
    cases_sha: "c2",
    note: "rubric: sierra, call to action; birds notes fixed.",
    answers: Object.entries(verdicts).map(([id, result]) => ({
      case: id,
      trial: 1,
      judge: { ...judged(result), call_to_action: "n/a" },
      calls: [
        { role: "judge", input_tokens: 1000, output_tokens: 100, ms: 900 },
      ],
      throttled: [],
    })),
  });
  const updated = withRejudge(
    baseline,
    rejudge("2026-12-12T10:00:00.000Z", "new", { c1: "pass", c2: "fail" }),
  );
  const own = labels.filter((row) => row.run === "baseline");

  it("judges only this run's labelled answers that have copy in format", () => {
    expect(
      labelledAnswers(baseline, labels).map((a) => `${a.case}#${a.trial}`),
    ).toEqual(["c1#1", "c2#1"]);
  });

  it("keeps the run's own grades and figures", () => {
    expect(updated.answers).toEqual(baseline.answers);
    expect(updated.summary).toEqual(baseline.summary);
    expect(updated.rejudged).toHaveLength(1);
  });

  it("scores each rubric with its own verdicts", () => {
    // c2's answer passed the old rubric but the owner failed it.
    expect(agreement(own, [updated], "old")).toMatchObject({
      graded: 3,
      agree: 1,
    });
    // The new rubric fails c2; c3 was never judged, which counts against it.
    const fresh = agreement(own, [updated], "new");
    expect(fresh).toMatchObject({ graded: 3, agree: 2 });
    expect(fresh.rows[2]).toMatchObject({
      judge: "missing",
      judge_reason: "not judged with this rubric",
    });
  });

  it("adds up every re-judge of a rubric in the report", () => {
    const retried = withRejudge(
      updated,
      rejudge("2026-12-13T10:00:00.000Z", "new", { c3: "fail" }),
    );
    const [, fresh] = calibrations(own, [retried]);
    expect(fresh).toMatchObject({ agree: 3, graded: 3 });
    expect(fresh.rejudge).toEqual({
      dates: ["2026-12-12", "2026-12-13"],
      notes: ["rubric: sierra, call to action; birds notes fixed."],
      calls: 3,
      cost_usd: 0.0135,
    });
  });

  it("uses the latest re-judge of a rubric", () => {
    const again = withRejudge(
      updated,
      rejudge("2026-12-13T10:00:00.000Z", "new", { c2: "pass" }),
    );
    expect(agreement(own, [again], "new").rows[1].judge).toBe("pass");
    expect(agreement(own, [again], "new").rows[0].judge).toBe("pass");
  });

  it("re-judges an answer whose case notes changed since its verdict", () => {
    const pair = labelledAnswers(updated, labels);
    // The re-judge used rubric new with cases c2.
    expect(withoutVerdict(updated, pair, "new", "c2")).toEqual([]);
    // Only the notes changed: every verdict was given with the old notes.
    expect(withoutVerdict(updated, pair, "new", "c3")).toEqual(pair);
    // The run's own verdicts count only with the notes it ran with.
    expect(withoutVerdict(baseline, pair, "old", "c")).toEqual([]);
    expect(withoutVerdict(baseline, pair, "old", "c2")).toEqual(pair);
  });

  const later = run({
    run: "rubric-v2",
    label: "rubric-v2",
    judge_rubric_sha: "new",
    cases_sha: "c2",
    prompt_commit: "aaa1111",
    started_at: "2026-12-12T11:00:00.000Z",
  });
  const checked = calibrations(own, [updated, later]);

  it("lists every rubric that judged the labelled answers, oldest first", () => {
    expect(checked.map((c) => c.rubric_sha)).toEqual(["old", "new"]);
    expect(checked[0]).toMatchObject({ runs: ["baseline"], rejudge: null });
    expect(checked[1]).toMatchObject({
      runs: ["rubric-v2"],
      agree: 2,
      rejudge: { dates: ["2026-12-12"], calls: 2, cost_usd: 0.009 },
    });
  });

  it("reports the rubric change and the new agreement", () => {
    const report = renderReport(later, null, checked);
    expect(report).toContain("| AI judge agrees with owner | owner | 2 of 3 |");
    expect(report).toContain(
      "| `old` | baseline | as judged in the run | 1 of 3 |",
    );
    expect(report).toContain(
      "| `new` (this run) | rubric-v2 | re-judged on 2026-12-12, 2 judge calls, $0.01: rubric: sierra, call to action; birds notes fixed. | 2 of 3 |",
    );
    expect(report).toContain(
      "judge scores under different rubrics cannot be compared",
    );
    expect(report).toContain("so its figure is optimistic");
    expect(report).toContain(
      "| Case | Trial | Owner | Judge `old` | Judge `new` (this run) | Owner's reason | Judge's reason, `new` | Note |",
    );
    expect(report).toContain(
      "| c2 | 1 | fail | pass | fail | false season | fail |  |",
    );
    expect(report).toContain(
      "- `c3` trial 1: owner fail, judge missing. Judge's reason: not judged with this rubric",
    );
    expect(report).not.toContain("\u2014");
  });

  it("says why an earlier full run is not compared", () => {
    const old = run({
      run: "2026-12-08-after-fix",
      started_at: "2026-12-08T08:00:00.000Z",
    });
    const smoke = run({
      run: "smoke",
      started_at: "2026-12-12T10:30:00.000Z",
      limit: 2,
    });
    expect(previousFullRun(later, [old, updated, smoke, later])?.run).toBe(
      "baseline",
    );
    const report = renderReport(later, null, checked, old);
    expect(report).toContain(
      "- Not compared with `results/2026-12-08-after-fix.json`, which ran with a different AI judge rubric (`j`, now `new`) and different cases (`c`, now `c2`): its figures are not comparable with this run's, so this run is the baseline later runs are compared with.",
    );
    expect(renderReport(later, old, checked, old)).not.toContain(
      "Not compared with",
    );
  });

  it("says when this run's rubric was never checked", () => {
    const unchecked = run({ run: "x", judge_rubric_sha: "zzz" });
    const report = renderReport(unchecked, null, checked);
    expect(report).toContain(
      "| AI judge agrees with owner | owner | not checked |",
    );
    expect(report).toContain(
      "This run's rubric (`zzz`) has not been checked against the owner's labels yet",
    );
  });
});

describe("rescoreRun", () => {
  const spanish = answer({
    channels: ["whatsapp"],
    output: {
      whatsapp_message_es:
        "Hola, la Habitación 01 te espera por 30 USDC la noche. ¿Vienes?",
    },
    grades: {
      ...answer().grades!,
      room_name: fail,
      judge: { ...fail, faithful: "fail", natural_spanish: "pass" },
    },
    pass: false,
  });
  const first = run({ answers: [spanish], summary: summarise([spanish]) });
  const cases = [
    {
      id: "c1",
      propertyId: "room-001",
      channels: ["whatsapp" as const],
      kind: "empty" as const,
      notes: "",
    },
  ];
  const rescored = rescoreRun(first, cases, {
    at: "2026-12-08T12:00:00.000Z",
    checks_commit: "fff0000",
    note: "the listing name check now accepts the Spanish name.",
  });

  it("checks the saved copy again and keeps the judge verdict", () => {
    const grades = rescored.answers[0].grades!;
    expect(grades.room_name.result).toBe("pass");
    expect(grades.price.result).toBe("pass");
    expect(grades.judge.result).toBe("fail");
    expect(rescored.answers[0].pass).toBe(false);
    expect(rescored.summary.checks.room_name.rate).toBe(1);
    expect(rescored.rescored?.[0].before.checks.room_name.rate).toBe(0);
  });

  it("puts both figures in the report", () => {
    const report = renderReport(rescored, null, null);
    expect(report).toContain(
      "re-graded offline on 2026-12-08 with the checks at `fff0000`",
    );
    expect(report).toContain(
      "  - Listing name present (site name or an accepted form): 0% (0/1) before, 100% (1/1) after",
    );
    expect(report).not.toContain("Every check passes: ");
  });

  it("gives each later re-grade its own before and after", () => {
    const again = rescoreRun(rescored, cases, {
      at: "2026-12-09T09:00:00.000Z",
      checks_commit: "fff0001",
      note: "nothing new for this answer.",
    });
    expect(again.rescored).toHaveLength(2);
    const report = renderReport(again, null, null);
    expect(report).toContain(
      "  - Listing name present (site name or an accepted form): 0% (0/1) before, 100% (1/1) after",
    );
    expect(report).toContain(
      "with the checks at `fff0001`, with no new model calls and the AI judge verdicts unchanged: nothing new for this answer.\n  - No figure changed.",
    );
  });

  const judgeFailed = {
    result: "n/a" as const,
    faithful: "n/a" as const,
    natural_spanish: "n/a" as const,
    why: "judge call failed: LlmError: timeout",
  };
  const regrade = (unjudged: AnswerRecord) =>
    rescoreRun(
      run({ answers: [unjudged], summary: summarise([unjudged]) }),
      cases,
      { at: "2026-12-09T09:00:00.000Z", checks_commit: "fff0001", note: "n" },
    );

  it("turns a failed judge call into a runner error once the code checks all pass", () => {
    const unjudged = answer({
      ...spanish,
      grades: { ...spanish.grades!, judge: judgeFailed },
    });
    expect(summarise([unjudged]).overall).toMatchObject({ pass: 0, fail: 1 });
    const regraded = regrade(unjudged);
    expect(regraded.summary.errors).toBe(1);
    expect(regraded.summary.overall).toMatchObject({ pass: 0, fail: 0 });
    expect(regraded.summary.checks.room_name).toMatchObject({
      pass: 0,
      fail: 0,
    });
    expect(renderReport(regraded, null, null)).toContain(
      "| c1 | 1 | runner error | judge call failed: LlmError: timeout |",
    );
  });

  it("turns a failed judge call into a fail once a code check fails", () => {
    const unjudged = answer({
      ...spanish,
      output: {
        whatsapp_message_es:
          "Hola, la Habitación 01 te espera por 30 € la noche. ¿Vienes?",
      },
      grades: { ...answer().grades!, judge: judgeFailed },
      pass: false,
    });
    expect(summarise([unjudged]).errors).toBe(1);
    const regraded = regrade(unjudged);
    expect(regraded.summary.errors).toBe(0);
    expect(regraded.summary.overall).toMatchObject({ pass: 0, fail: 1 });
    expect(regraded.summary.checks.price).toMatchObject({ pass: 0, fail: 1 });
  });
});

describe("errorKind", () => {
  it("treats the model's own failures as generator outcomes", () => {
    for (const error of [
      "LlmError: the model hit the 1000 token limit",
      "LlmError: the model declined to answer this prompt",
      "LlmError: the model returned an empty response",
    ]) {
      expect(errorKind(error)).toBe("generator");
    }
  });

  it("treats network, key and provider status failures as runner errors", () => {
    for (const error of [
      "LlmError 529: model provider returned 529",
      "LlmError: could not reach the model provider: timeout",
      "LlmError: ANTHROPIC_API_KEY is not configured",
      "TypeError: boom",
    ]) {
      expect(errorKind(error)).toBe("runner");
    }
  });
});

describe("generator errors", () => {
  const noCopy = answer({
    trial: 2,
    grades: null,
    pass: false,
    output: null,
    retried: true,
    error: "LlmError: the model hit the 1000 token limit",
    error_kind: "generator",
  });
  const down = answer({
    trial: 3,
    grades: null,
    pass: false,
    output: null,
    error: "LlmError: could not reach the model provider: timeout",
    error_kind: "runner",
  });
  const summary = summarise([answer(), noCopy, down]);

  it("count as a fail overall but are left out of each check", () => {
    expect(summary.overall).toEqual({ pass: 1, fail: 1, na: 0, rate: 0.5 });
    expect(summary.by_kind.empty).toEqual({
      pass: 1,
      fail: 1,
      na: 1,
      rate: 0.5,
    });
    expect(summary.checks.place).toEqual({
      pass: 1,
      fail: 0,
      na: 0,
      rate: 1,
    });
    expect(summary.generator_errors).toBe(1);
    expect(summary.errors).toBe(1);
    expect(summary.needed_retry).toEqual({ count: 1, rate: 0.5 });
  });

  it("show in the scoreboard and the failures table", () => {
    const report = renderReport(
      run({ answers: [answer(), noCopy, down], summary }),
      null,
      null,
    );
    expect(report).toContain(
      "| No copy: generator error, a fail overall | generator | 1 |",
    );
    expect(report).toContain(
      "| Runner errors, left out of every rate | runner | 1 |",
    );
    expect(report).toContain("| c1 | 2 | no copy | LlmError: the model hit");
    expect(report).toContain("| c1 | 3 | runner error | LlmError: could not");
  });

  it("are classified when an older run is re-graded", () => {
    const older = answer({
      grades: null,
      pass: false,
      output: null,
      retried: false,
      error: "LlmError: the model hit the 1000 token limit",
      calls: [
        { role: "generate", input_tokens: 1, output_tokens: 1, ms: 1 },
        { role: "retry", input_tokens: 1, output_tokens: 1000, ms: 1 },
      ],
    });
    const rescored = rescoreRun(
      run({ answers: [older], summary: summarise([older]) }),
      [],
      { at: "2026-12-08T12:00:00.000Z", checks_commit: "f", note: "n" },
    );
    expect(rescored.answers[0]).toMatchObject({
      error_kind: "generator",
      retried: true,
    });
    expect(rescored.summary.overall).toMatchObject({ pass: 0, fail: 1 });
  });
});

describe("re-grading the baseline after an after-fix run exists", () => {
  const cases = [
    {
      id: "c1",
      propertyId: "room-001",
      channels: ["instagram" as const],
      kind: "empty" as const,
      notes: "",
    },
  ];
  const baseline = run({
    run: "baseline",
    label: "baseline",
    started_at: "2026-12-08T09:00:00.000Z",
  });
  const after = run({
    run: "after-fix",
    label: "after-fix",
    prompt_commit: "def5678",
    started_at: "2026-12-08T10:00:00.000Z",
  });

  it("keeps the report on the latest full run, next to the baseline", () => {
    const rescored = rescoreRun(baseline, cases, {
      at: "2026-12-08T12:00:00.000Z",
      checks_commit: "fff0000",
      note: "n",
    });
    const runs = [rescored, after];
    const latest = latestFullRun(runs)!;
    expect(latest.run).toBe("after-fix");
    const report = renderReport(latest, previousComparable(latest, runs), null);
    expect(report).toContain(
      "| Check | Grader | baseline (`abc1234`) | after-fix (`def5678`) |",
    );
  });

  it("ignores limited runs when picking the latest", () => {
    const smoke = run({
      run: "smoke",
      started_at: "2026-12-08T11:00:00.000Z",
      limit: 2,
    });
    expect(latestFullRun([baseline, after, smoke])?.run).toBe("after-fix");
    expect(latestFullRun([smoke])).toBeNull();
  });
});

describe("rescoreRefusal", () => {
  const baseline = run({ run: "baseline", prompt_commit: "abc1234" });

  it("allows a re-grade when the listing data is unchanged", () => {
    expect(rescoreRefusal(baseline, false)).toBeNull();
  });

  it("refuses when lib/properties.ts changed since the prompt commit", () => {
    expect(rescoreRefusal(baseline, true)).toBe(
      "cannot re-grade baseline: lib/properties.ts changed since its prompt commit abc1234, so prices and names would not match its answers",
    );
  });

  it("refuses when the two cannot be compared", () => {
    expect(rescoreRefusal(baseline, null)).toContain(
      "could not compare lib/properties.ts with its prompt commit abc1234",
    );
  });
});

describe("re-judging twice into the same --out folder", () => {
  it("refuses an --out copy that lacks a record the committed copy has", () => {
    const committed = loadRuns().find(
      (candidate) => candidate.run === "2026-12-08-baseline",
    )!;
    expect(committed.rejudged?.length).toBeGreaterThan(0);
    const out = mkdtempSync(join(tmpdir(), "rejudge-out-"));
    try {
      const stale = writeRun(
        { ...committed, rejudged: committed.rejudged!.slice(0, -1) },
        out,
      );
      expect(() => loadRuns(out)).toThrow(
        `${stale} lacks re-grades or re-judges that`,
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("starts round 2 from round 1's file and keeps its verdicts", () => {
    const committed = loadRuns().find(
      (candidate) => candidate.run === "2026-12-08-baseline",
    )!;
    const labelled = labelledAnswers(committed, loadLabels());
    expect(labelled.length).toBeGreaterThan(1);
    const round = (
      at: string,
      results: [AnswerRecord, "pass" | "fail" | "n/a"][],
    ): Rejudge => ({
      at,
      commit: "fff0000",
      model: "claude-sonnet-4-6",
      effort: "low",
      judge_rubric_sha: "test-rubric",
      cases_sha: "test-cases",
      note: "test",
      answers: results.map(([answer, result]) => ({
        case: answer.case,
        trial: answer.trial,
        judge: {
          result,
          faithful: result,
          call_to_action: "n/a",
          natural_spanish: "n/a",
          why: result,
        },
        calls: [],
        throttled: [],
      })),
    });
    const [failed, ...judged] = labelled;
    const out = mkdtempSync(join(tmpdir(), "rejudge-out-"));
    try {
      const first = withRejudge(
        committed,
        round(
          "2026-12-20T10:00:00.000Z",
          [
            [failed, "n/a"],
            ...judged.map((a): [AnswerRecord, "pass"] => [a, "pass"]),
          ],
        ),
      );
      writeRun(first, out);

      const before2 = loadRuns(out).find((r) => r.run === committed.run)!;
      expect(before2.rejudged).toEqual(first.rejudged);
      expect(
        withoutVerdict(before2, labelled, "test-rubric", "test-cases"),
      ).toEqual([failed]);

      const second = withRejudge(
        before2,
        round("2026-12-20T11:00:00.000Z", [[failed, "fail"]]),
      );
      writeRun(second, out);
      const after2 = loadRuns(out).find((r) => r.run === committed.run)!;
      expect(after2.rejudged).toHaveLength(
        (committed.rejudged ?? []).length + 2,
      );
      expect(
        withoutVerdict(after2, labelled, "test-rubric", "test-cases"),
      ).toEqual([]);
      // The committed results file is untouched.
      expect(
        loadRuns().find((r) => r.run === committed.run)!.rejudged,
      ).toEqual(committed.rejudged);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
