/** @jest-environment node */
import { callBridge } from "@/lib/llm/bridge";
import { GET } from "./route";

jest.mock("@/lib/llm/bridge", () => ({ ...jest.requireActual("@/lib/llm/bridge"), callBridge: jest.fn() }));
const bridge = jest.mocked(callBridge);
const { BridgeError } = jest.requireActual("@/lib/llm/bridge");
const saved = process.env.PORT;
const get = (headers: Record<string, string> = {}): Request => new Request("http://localhost/api/chatgpt", { headers: { host: "localhost", ...headers } });

beforeEach(() => {
  bridge.mockReset();
  delete process.env.PORT;
});
afterAll(() => {
  if (saved !== undefined) process.env.PORT = saved;
});

describe("GET /api/chatgpt", () => {
  it("returns only allowlisted fields", async () => {
    bridge.mockResolvedValue({
      state: "connected",
      email: "a@b.c",
      models: [{ slug: "m", displayName: "M", accessToken: "SENTINEL_TOKEN" }],
      plan: "chatgpt",
      scopes: ["SENTINEL_SCOPE"],
      accessToken: "SENTINEL_TOKEN",
    });
    const res = await GET(get());
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ state: "connected", email: "a@b.c", models: [{ slug: "m", displayName: "M" }] });
    expect(text).not.toContain("SENTINEL");
  });

  it("passes error reasons through", async () => {
    bridge.mockResolvedValue({ state: "error", reason: "busy", plan: "chatgpt" });
    expect(await (await GET(get())).json()).toEqual({ state: "error", reason: "busy" });
  });

  it("is 200 unavailable outside the desktop app", async () => {
    bridge.mockRejectedValue(new BridgeError("desktop_only"));
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "unavailable", reason: "desktop_only" });
  });

  it("maps other bridge errors", async () => {
    bridge.mockRejectedValue(new BridgeError("timeout"));
    const res = await GET(get());
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("timeout");
  });

  it("500s on a non-bridge error without leaking its message", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    bridge.mockRejectedValue(new Error("secret-text"));
    const res = await GET(get());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret-text");
  });

  it("403s a foreign Host", async () => {
    process.env.PORT = "4321";
    expect((await GET(get({ host: "evil.test:4321" }))).status).toBe(403);
    expect(bridge).not.toHaveBeenCalled();
  });
});
