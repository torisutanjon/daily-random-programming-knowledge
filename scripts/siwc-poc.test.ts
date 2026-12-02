/**
 * @jest-environment node
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkLesson, formatReport, STEPS } = require("./siwc-poc.cjs") as {
  checkLesson(obj: unknown): { ok: true } | { ok: false; why: string };
  formatReport(results: { step: string; pass: boolean; detail: string }[]): string;
  STEPS: Record<string, string>;
};

const question = () => ({ prompt: "Why?", rubric: ["point"], modelAnswer: "Because." });
const topic = (n = 1) => ({ title: "T", questions: Array.from({ length: n }, question) });
const lesson = (topics = 4, perTopic = 1) => ({
  term: "Mutex",
  subtitle: "Locks",
  topics: Array.from({ length: topics }, () => topic(perTopic)),
});

describe("formatReport", () => {
  const out = formatReport([
    { step: "1 secure storage", pass: true, detail: "available" },
    { step: "2 sign-in", pass: false, detail: "token eyJhbGciOiJ.AT-SENTINEL-payload.sig-nature-123 for me@example.com" },
    { step: "3 inference grant", pass: true, detail: "see https://x.test/cb?sub=user-sub-SENTINEL ok" },
    { step: "4 model list", pass: true, detail: `blob ${"a".repeat(90)}` },
    { step: "5 streamed lesson", pass: true, detail: "scopes: openid chatgpt.tokens.use.direct" },
  ]);

  it("leaks no sentinel", () => {
    for (const s of ["AT-SENTINEL", "me@example.com", "user-sub-SENTINEL", "aaaaaaaaaa"]) expect(out).not.toContain(s);
    expect(out).toContain("[redacted]");
  });

  it("keeps step names, PASS/FAIL, harmless details and a final RESULT line", () => {
    for (const s of ["1 secure storage", "2 sign-in", "5 streamed lesson", "PASS", "FAIL"]) expect(out).toContain(s);
    expect(out).toContain("scopes: openid chatgpt.tokens.use.direct");
    expect(out.split("\n")).toContain("RESULT: FAIL");
  });

  it("ends RESULT: PASS when all pass", () => {
    expect(formatReport([{ step: "a", pass: true, detail: "x" }]).split("\n")).toContain("RESULT: PASS");
  });

  it("ignores the informational format step in RESULT", () => {
    const r = formatReport([
      { step: STEPS.lesson, pass: true, detail: "x" },
      { step: STEPS.format, pass: false, detail: "not accepted" },
    ]);
    expect(r.split("\n")).toContain("RESULT: PASS");
    expect(r).toContain("(step 6 is informational: decides Phase 2 output mode)");
  });

  it("fails RESULT when the lesson step fails", () => {
    const r = formatReport([
      { step: STEPS.lesson, pass: false, detail: "x" },
      { step: STEPS.format, pass: true, detail: "accepted" },
    ]);
    expect(r.split("\n")).toContain("RESULT: FAIL");
  });
});

describe("checkLesson", () => {
  it("accepts a valid lesson", () => expect(checkLesson(lesson())).toEqual({ ok: true }));
  it("accepts 8 topics", () => expect(checkLesson(lesson(8, 1))).toEqual({ ok: true }));

  const bad: [string, unknown][] = [
    ["missing term", { ...lesson(), term: undefined }],
    ["3 topics", lesson(3)],
    ["9 topics", lesson(9)],
    ["topic with 0 questions", { ...lesson(), topics: [topic(0), ...lesson(3).topics] }],
    ["topic with 3 questions", { ...lesson(), topics: [topic(3), ...lesson(3).topics] }],
    ["empty rubric", { ...lesson(), topics: [{ title: "T", questions: [{ ...question(), rubric: [] }] }, ...lesson(3).topics] }],
    ["13 questions", { ...lesson(), topics: [...lesson(6, 2).topics, topic(1)] }],
    ["non-object", "nope"],
  ];
  it.each(bad)("rejects %s", (_name, input) => {
    const r = checkLesson(input);
    expect(r.ok).toBe(false);
    expect((r as { why: string }).why).toEqual(expect.any(String));
  });
});
