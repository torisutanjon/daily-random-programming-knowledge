/** @jest-environment node */
import { callBridge } from "@/lib/llm/bridge";
import { POST } from "./route";

jest.mock("@/lib/llm/bridge", () => ({ ...jest.requireActual("@/lib/llm/bridge"), callBridge: jest.fn() }));
const bridge = jest.mocked(callBridge);
const { BridgeError } = jest.requireActual("@/lib/llm/bridge");
const saved = process.env.PORT;
const post = (headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/chatgpt/models", { method: "POST", headers: { host: "localhost", ...headers } });

beforeEach(() => {
  bridge.mockReset();
  delete process.env.PORT;
});
afterAll(() => {
  if (saved !== undefined) process.env.PORT = saved;
});

describe("POST /api/chatgpt/models", () => {
  it("returns allowlisted models only", async () => {
    bridge.mockResolvedValue([{ slug: "m", displayName: "M", accessToken: "SENTINEL_TOKEN", scopes: ["SENTINEL_SCOPE"] }]);
    const res = await POST(post());
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ models: [{ slug: "m", displayName: "M" }] });
    expect(text).not.toContain("SENTINEL");
  });

  it("maps a bridge error", async () => {
    bridge.mockRejectedValue(new BridgeError("desktop_only"));
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("chatgpt_desktop_only");
  });

  it("403s a foreign Origin without calling the bridge", async () => {
    process.env.PORT = "4321";
    const res = await POST(post({ host: "127.0.0.1:4321", origin: "http://evil.test" }));
    expect(res.status).toBe(403);
    expect(bridge).not.toHaveBeenCalled();
  });
});
