/** @jest-environment node */
import { createChatgptProvider } from "./chatgpt";
import type { CallBridge } from "./bridge";
import { generationPrompt } from "./prompts";
import { generatedWordSchema, type GenerateWordInput } from "./types";

const genInput: GenerateWordInput = { area: "databases", level: "mid-senior", stackProfile: ["React"], pastTerms: [] };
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
});
