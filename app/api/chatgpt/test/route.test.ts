/** @jest-environment node */
import { createChatgptProvider } from "@/lib/llm/chatgpt";
import { ProviderError } from "@/lib/llm/errors";
import { POST } from "./route";

jest.mock("@/lib/llm/chatgpt", () => ({ createChatgptProvider: jest.fn() }));
jest.mock("@/lib/store/repo", () => ({
  getDataDir: () => "/unused",
  createRepo: () => ({ getSettings: async () => ({ chatgptModel: "gpt-x" }) }),
}));
const create = jest.mocked(createChatgptProvider);
const saved = process.env.PORT;
const post = (headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/chatgpt/test", { method: "POST", headers: { host: "localhost", ...headers } });

beforeEach(() => {
  create.mockReset();
  delete process.env.PORT;
});
afterAll(() => {
  if (saved !== undefined) process.env.PORT = saved;
});

describe("POST /api/chatgpt/test", () => {
  it("grades a trivial answer with the stored model and returns ok", async () => {
    const gradeAnswer = jest.fn().mockResolvedValue({ verdict: "pass", feedback: "ok" });
    create.mockReturnValue({ gradeAnswer, generateWord: jest.fn() });
    const res = await POST(post());
    expect(create).toHaveBeenCalledWith({ model: "gpt-x" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it.each([["raw non-JSON text", "not json"], ["JSON without a verdict", { feedback: "x" }]])(
    "502 invalid_output for %s",
    async (_n, result) => {
      create.mockReturnValue({ gradeAnswer: jest.fn().mockResolvedValue(result), generateWord: jest.fn() });
      const res = await POST(post());
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        error: { code: "invalid_output", message: "ChatGPT replied in an unexpected format — try again." },
      });
    },
  );

  it("maps a ProviderError to 502 with its code", async () => {
    create.mockReturnValue({ gradeAnswer: jest.fn().mockRejectedValue(new ProviderError("chatgpt_limit")), generateWord: jest.fn() });
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("chatgpt_usage_limit");
  });

  it("500s on any other error", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    create.mockReturnValue({ gradeAnswer: jest.fn().mockRejectedValue(new Error("secret-text")), generateWord: jest.fn() });
    const res = await POST(post());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret-text");
  });

  it("403s a foreign Origin", async () => {
    process.env.PORT = "4321";
    expect((await POST(post({ host: "127.0.0.1:4321", origin: "http://evil.test" }))).status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });
});
