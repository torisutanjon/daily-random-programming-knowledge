/** @jest-environment node */
import { handleBridgeMessage } from "./bridge";
import { ChatgptError } from "./chatgpt-errors";
import type { ChatgptSession } from "./chatgpt-session";

function fakeSession(over: Partial<Record<keyof ChatgptSession, jest.Mock>> = {}): ChatgptSession & Record<keyof ChatgptSession, jest.Mock> {
  return {
    status: jest.fn(() => ({ state: "signed_out" })),
    restore: jest.fn(),
    signIn: jest.fn(async () => ({ done: new Promise<void>(() => {}) })),
    cancelSignIn: jest.fn(),
    signOut: jest.fn(async () => ({ revokeConfirmed: true })),
    refreshModels: jest.fn(async () => [{ slug: "m", displayName: "M", extra: 1 }]),
    respond: jest.fn(async () => "text"),
    ...over,
  } as unknown as ChatgptSession & Record<keyof ChatgptSession, jest.Mock>;
}
const ask = (s: ChatgptSession, op: string, args?: unknown) => handleBridgeMessage(s, { id: "1", op, args });
const valid = { model: "m", instructions: "i", input: "x" };

describe("handleBridgeMessage", () => {
  it("status returns the public status", async () => {
    const s = fakeSession();
    expect(await ask(s, "status")).toEqual({ id: "1", ok: true, result: { state: "signed_out", plan: "chatgpt" } });
  });

  it("status never leaks scopes", async () => {
    const s = fakeSession({
      status: jest.fn(() => ({ state: "connected", email: "a@b.c", scopes: ["SENTINEL_SCOPE"], models: [{ slug: "m", displayName: "M" }] })),
    });
    const reply = await ask(s, "status");
    expect(JSON.stringify(reply)).not.toContain("SENTINEL_SCOPE");
    expect(reply).toMatchObject({ result: { state: "connected", email: "a@b.c", models: [{ slug: "m", displayName: "M" }] } });
  });

  it("error status carries only the reason", async () => {
    const s = fakeSession({ status: jest.fn(() => ({ state: "error", reason: "busy" })) });
    expect(await ask(s, "status")).toMatchObject({ result: { state: "error", reason: "busy", plan: "chatgpt" } });
  });

  it("signIn replies at once while done never settles", async () => {
    const s = fakeSession();
    expect(await ask(s, "signIn")).toEqual({ id: "1", ok: true, result: {} });
  });

  it("a rejecting done is handled", async () => {
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    const s = fakeSession({ signIn: jest.fn(async () => ({ done: Promise.reject(new Error("x")) })) });
    await ask(s, "signIn");
    await new Promise((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("cancelSignIn, signOut, refreshModels call their methods", async () => {
    const s = fakeSession();
    expect(await ask(s, "cancelSignIn")).toMatchObject({ ok: true, result: {} });
    expect(s.cancelSignIn).toHaveBeenCalled();
    expect(await ask(s, "signOut")).toMatchObject({ result: { revokeConfirmed: true } });
    expect(await ask(s, "refreshModels")).toMatchObject({ result: [{ slug: "m", displayName: "M" }] });
    expect(JSON.stringify(await ask(s, "refreshModels"))).not.toContain("extra");
  });

  it("respond passes valid args and returns the text", async () => {
    const s = fakeSession();
    const args = { ...valid, format: { type: "json_schema" } };
    expect(await ask(s, "respond", args)).toEqual({ id: "1", ok: true, result: "text" });
    expect(s.respond).toHaveBeenCalledWith(args);
  });

  it.each([
    ["missing model", { instructions: "i", input: "x" }],
    ["empty model", { ...valid, model: "" }],
    ["long model", { ...valid, model: "m".repeat(201) }],
    ["instructions not string", { ...valid, instructions: 1 }],
    ["long input", { ...valid, input: "x".repeat(100_001) }],
    ["format array", { ...valid, format: [] }],
    ["extra key", { ...valid, token: "t" }],
    ["no args", undefined],
  ])("rejects respond with %s", async (_n, args) => {
    const s = fakeSession();
    expect(await ask(s, "respond", args)).toEqual({ id: "1", ok: false, error: { reason: "rejected" } });
    expect(s.respond).not.toHaveBeenCalled();
  });

  it("rejects an unknown op", async () => {
    expect(await ask(fakeSession(), "nope")).toEqual({ id: "1", ok: false, error: { reason: "rejected" } });
  });

  it.each([[null], ["x"], [{ op: "status" }], [{ id: "1" }]])("returns null for %j", async (msg) => {
    expect(await handleBridgeMessage(fakeSession(), msg)).toBeNull();
  });

  it("maps ChatgptError to reason and code", async () => {
    const e = new ChatgptError("chatgpt_limit", { code: "subscription_sharing_usage_limit_exceeded" });
    const s = fakeSession({ respond: jest.fn(async () => { throw e; }) });
    expect(await ask(s, "respond", valid)).toEqual({
      id: "1",
      ok: false,
      error: { reason: "chatgpt_limit", code: "subscription_sharing_usage_limit_exceeded" },
    });
  });

  it("omits code when absent", async () => {
    const s = fakeSession({ signOut: jest.fn(async () => { throw new ChatgptError("busy"); }) });
    expect(await ask(s, "signOut")).toEqual({ id: "1", ok: false, error: { reason: "busy" } });
  });

  it("hides plain error text", async () => {
    const s = fakeSession({ respond: jest.fn(async () => { throw new Error("secret-text"); }) });
    const reply = await ask(s, "respond", valid);
    expect(reply).toEqual({ id: "1", ok: false, error: { reason: "unavailable" } });
    expect(JSON.stringify(reply)).not.toContain("secret-text");
  });
});
