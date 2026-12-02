/** @jest-environment node */
import { createChatgptProvider } from "./chatgpt";
import type { CallBridge } from "./bridge";
import { BridgeError } from "./bridge";
import { generationPrompt, gradingPrompt } from "./prompts";
import { generatedWordSchema, gradeSchema, type GenerateWordInput, type GradeAnswerInput } from "./types";

const genInput: GenerateWordInput = { area: "databases", level: "mid-senior", stackProfile: ["React"], pastTerms: [] };
const gradeInput: GradeAnswerInput = { prompt: "Why?", rubric: ["a"], answer: "b" };
const word = {
  term: "t",
  subtitle: "s",
  topics: [1, 2, 3, 4].map((n) => ({
    title: `topic ${n}`,
    questions: [{ prompt: "p", rubric: ["r"], modelAnswer: "a" }],
  })),
};
const connected = {
  state: "connected",
  email: null,
  models: [{ slug: "m1", displayName: "M1" }],
  plan: "chatgpt",
};

describe("createChatgptProvider", () => {
  it("generates a word through the desktop bridge and validates it with zod", async () => {
    const call = jest.fn(async (op: string) => (op === "status" ? connected : JSON.stringify(word)));
    const result = await createChatgptProvider({ model: "m1", call: call as unknown as CallBridge }).generateWord(genInput);
    expect(generatedWordSchema.safeParse(result).success).toBe(true);
    const prompt = generationPrompt(genInput);
    const [op, args] = call.mock.calls[1] as unknown as [string, { instructions: string; format: { schema: Record<string, unknown> } }];
    expect(op).toBe("respond");
    expect(args).toEqual({
      model: "m1",
      instructions: expect.stringContaining(prompt.system),
      input: prompt.user,
      format: { type: "json_schema", name: "word", strict: false, schema: expect.any(Object) },
    });
    expect(args.format.schema.$schema).toBeUndefined();
  });

  type Reply = { status?: unknown; refresh?: unknown; respond?: unknown | Error };
  function fake(r: Reply): jest.Mock {
    return jest.fn(async (op: string) => {
      const v = op === "status" ? (r.status ?? connected) : op === "refreshModels" ? r.refresh : (r.respond ?? "{}");
      if (v instanceof Error) throw v;
      return v;
    });
  }
  const provider = (call: jest.Mock, model: string | null = "m1") =>
    createChatgptProvider({ model, call: call as unknown as CallBridge });
  const ops = (call: jest.Mock): string[] => call.mock.calls.map((c) => c[0]);

  it("uses the first catalog model when model is null", async () => {
    const call = fake({ status: { ...connected, models: [{ slug: "a" }, { slug: "b" }] } });
    await provider(call, null).generateWord(genInput);
    expect(call.mock.calls[1][1].model).toBe("a");
  });

  it("rejects a model missing from the catalog with chatgpt_model", async () => {
    const call = fake({});
    await expect(provider(call, "nope").generateWord(genInput)).rejects.toMatchObject({ reason: "chatgpt_model" });
    expect(ops(call)).not.toContain("respond");
  });

  it("refreshes an empty catalog once and uses it", async () => {
    const call = fake({ status: { ...connected, models: [] }, refresh: [{ slug: "m1", displayName: "M1" }] });
    await provider(call).generateWord(genInput);
    expect(ops(call)).toEqual(["status", "refreshModels", "respond"]);
  });

  it("fails chatgpt_model when the refreshed catalog is empty", async () => {
    const call = fake({ status: { ...connected, models: [] }, refresh: [] });
    await expect(provider(call, null).generateWord(genInput)).rejects.toMatchObject({ reason: "chatgpt_model" });
    expect(ops(call)).toEqual(["status", "refreshModels"]);
  });

  it("fails chatgpt_login without calling respond when not connected", async () => {
    const call = fake({ status: { state: "signed_out", plan: "chatgpt" } });
    await expect(provider(call).generateWord(genInput)).rejects.toMatchObject({ reason: "chatgpt_login" });
    expect(ops(call)).toEqual(["status"]);
  });

  it.each([
    ["chatgpt_login", "chatgpt_login"],
    ["chatgpt_ineligible", "chatgpt_ineligible"],
    ["chatgpt_limit", "chatgpt_limit"],
    ["chatgpt_model", "chatgpt_model"],
    ["desktop_only", "chatgpt_desktop_only"],
    ["rejected", "rejected"],
    ["busy", "unavailable"],
    ["timeout", "unavailable"],
  ])("maps bridge reason %s to %s", async (reason, expected) => {
    const cause = new BridgeError(reason);
    const call = fake({ respond: cause });
    const err = await provider(call).generateWord(genInput).catch((e) => e);
    expect(err).toMatchObject({ name: "ProviderError", reason: expected });
    expect(err.cause).toBe(cause);
  });

  it("maps a bridge failure on status too", async () => {
    const call = fake({ status: new BridgeError("desktop_only") });
    await expect(provider(call).generateWord(genInput)).rejects.toMatchObject({ reason: "chatgpt_desktop_only" });
  });

  it("returns the raw text when it is not JSON", async () => {
    const call = fake({ respond: "not json" });
    await expect(provider(call).generateWord(genInput)).resolves.toBe("not json");
  });

  it("gradeAnswer uses the grading prompt, name grade and gradeSchema", async () => {
    const call = fake({ respond: JSON.stringify({ verdict: "pass", feedback: "ok" }) });
    const result = await provider(call).gradeAnswer(gradeInput);
    const prompt = gradingPrompt(gradeInput);
    const args = call.mock.calls[1][1];
    expect(result).toEqual({ verdict: "pass", feedback: "ok" });
    expect(args.instructions).toContain(prompt.system);
    expect(args.input).toBe(prompt.user);
    expect(args.format.name).toBe("grade");
    expect(args.format.strict).toBe(false);
    expect(args.format.schema.properties.verdict).toBeDefined();
    expect(gradeSchema.safeParse(result).success).toBe(true);
  });
});
