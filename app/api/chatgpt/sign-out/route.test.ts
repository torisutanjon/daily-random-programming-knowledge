/** @jest-environment node */
import { callBridge } from "@/lib/llm/bridge";
import { POST } from "./route";

jest.mock("@/lib/llm/bridge", () => ({ ...jest.requireActual("@/lib/llm/bridge"), callBridge: jest.fn() }));
const bridge = jest.mocked(callBridge);
const saved = process.env.PORT;
const post = (headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/chatgpt/sign-out", { method: "POST", headers: { host: "localhost", ...headers } });

beforeEach(() => {
  bridge.mockReset();
  delete process.env.PORT;
});
afterAll(() => {
  if (saved !== undefined) process.env.PORT = saved;
});

describe("POST /api/chatgpt/sign-out", () => {
  it("returns only revokeConfirmed", async () => {
    bridge.mockResolvedValue({ revokeConfirmed: true, refreshToken: "SENTINEL_TOKEN" });
    const res = await POST(post());
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ revokeConfirmed: true });
    expect(text).not.toContain("SENTINEL");
  });

  it("403s a foreign Origin without calling the bridge", async () => {
    process.env.PORT = "4321";
    const res = await POST(post({ host: "127.0.0.1:4321", origin: "http://evil.test" }));
    expect(res.status).toBe(403);
    expect(bridge).not.toHaveBeenCalled();
  });
});
