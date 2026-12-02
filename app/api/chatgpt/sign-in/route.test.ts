/** @jest-environment node */
import { callBridge } from "@/lib/llm/bridge";
import { POST } from "./route";

jest.mock("@/lib/llm/bridge", () => ({ ...jest.requireActual("@/lib/llm/bridge"), callBridge: jest.fn() }));
const bridge = jest.mocked(callBridge);
const { BridgeError } = jest.requireActual("@/lib/llm/bridge");
const saved = process.env.PORT;
const post = (headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/chatgpt/sign-in", { method: "POST", headers: { host: "localhost", ...headers } });

beforeEach(() => {
  bridge.mockReset();
  delete process.env.PORT;
});
afterAll(() => {
  if (saved !== undefined) process.env.PORT = saved;
});

describe("POST /api/chatgpt/sign-in", () => {
  it("calls signIn and returns 202", async () => {
    bridge.mockResolvedValue({});
    const res = await POST(post());
    expect(bridge).toHaveBeenCalledWith("signIn");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({});
  });

  it("403s a foreign Origin without calling the bridge", async () => {
    process.env.PORT = "4321";
    const res = await POST(post({ host: "127.0.0.1:4321", origin: "http://evil.test" }));
    expect(res.status).toBe(403);
    expect(bridge).not.toHaveBeenCalled();
  });

  it("maps busy to 409 and storage_unavailable to 503", async () => {
    bridge.mockRejectedValueOnce(new BridgeError("busy"));
    expect((await POST(post())).status).toBe(409);
    bridge.mockRejectedValueOnce(new BridgeError("storage_unavailable"));
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("storage_unavailable");
  });
});
