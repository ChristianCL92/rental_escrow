import { describe, expect, it } from "bun:test";
import { getPropertyById } from "../../lib/properties";
import { buildJudgePrompt, judgeCopy, readJudgeAnswer } from "./judge";
import {
  agreement,
  errorKind,
  latestFullRun,
  previousComparable,
  renderReport,
  rescoreRefusal,
  rescoreRun,
  summarise,
  type AnswerRecord,
  type RunResults,
} from "./results";

const cave = getPropertyById("apartment-cave")!;

const verdict = (fields: Record<string, string>) => JSON.stringify(fields);

describe("readJudgeAnswer", () => {
  it("passes only when faithful passes and the Spanish does not fail", () => {
    expect(
      readJudgeAnswer(
        verdict({ faithful: "pass", natural_spanish: "pass", reason: "ok" }),
        ["whatsapp"],
      )?.result,
    ).toBe("pass");
    expect(
      readJudgeAnswer(
        verdict({ faithful: "pass", natural_spanish: "fail", reason: "stiff" }),
        ["whatsapp"],
      )?.result,
    ).toBe("fail");
    expect(
      readJudgeAnswer(
        "```json\n" +
          verdict({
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
      natural_spanish: "n/a",
      why: "jacuzzi",
    });
  });

  it("ignores a Spanish grade when there is no WhatsApp message", () => {
    const grade = readJudgeAnswer(
      verdict({ faithful: "pass", natural_spanish: "fail", reason: "x" }),
      ["instagram"],
    );
    expect(grade?.natural_spanish).toBe("n/a");
    expect(grade?.result).toBe("pass");
  });

  it("rejects anything that is not a verdict", () => {
    expect(readJudgeAnswer("Looks good to me!", ["instagram"])).toBeNull();
    expect(
      readJudgeAnswer(verdict({ faithful: "maybe", reason: "x" }), [
        "instagram",
      ]),
    ).toBeNull();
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
  it("asks again once, then gives up with an error", async () => {
    let calls = 0;
    const grading = judgeCopy(
      cave,
      "",
      ["instagram"],
      { instagram_caption: "x" },
      {
        generate: async () => {
          calls++;
          return "no JSON here";
        },
      },
    );
    await expect(grading).rejects.toThrow(
      "the judge did not return a valid verdict twice",
    );
    expect(calls).toBe(2);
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
    );
    expect(result).toMatchObject({ graded: 1, agree: 0 });
    expect(result.rows[0].judge).toBe("missing");
  });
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
    const report = renderReport(after, before, {
      graded: 1,
      agree: 1,
      rows: [
        {
          run: "baseline",
          case: "c1",
          trial: 1,
          owner: "pass",
          owner_reason: "",
          note: "",
          judge: "pass",
          judge_reason: "ok",
          agree: true,
        },
      ],
    });
    expect(report).toContain(
      "| Check | Grader | baseline (`abc1234`) | after-fix (`def5678`) |",
    );
    expect(report).toContain(
      "| Place correct (no Spain) | code | 100% (1/1) | 100% (1/1) |",
    );
    expect(report).toContain(
      "| AI judge agrees with owner | owner | 1 of 1 | - |",
    );
    expect(report).toContain(
      '"You write short marketing copy for a rural guesthouse in the Colombian Andes."',
    );
    expect(report).not.toContain("\u2014");
  });

  it("lists each disagreement with its note, and flags under 8 of 10", () => {
    const base = run({ run: "baseline" });
    const rows = Array.from({ length: 10 }, (_, index) => ({
      run: "baseline",
      case: "c1",
      trial: 1,
      label: (index < 7 ? "pass" : "fail") as "pass" | "fail",
      reason: "",
      note: index === 9 ? "Rubric gap: queued as a follow-up." : "",
    }));
    const report = renderReport(base, null, agreement(rows, [base]));
    expect(report).toContain("the AI judge agreed on 7.");
    expect(report).toContain("That is under 8 of 10");
    expect(report).toContain(
      "- `c1` trial 1: owner fail, judge pass. Rubric gap: queued as a follow-up.",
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
