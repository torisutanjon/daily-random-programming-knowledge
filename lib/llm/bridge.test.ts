/** @jest-environment node */
import { BRIDGE_TIMEOUT_MS, BridgeError, callBridge, type BridgePort } from "./bridge";

function fakePort(): { port: BridgePort; sent: { id: string; op: string; args: unknown }[]; reply: (data: unknown) => void; listeners: number } {
  const sent: { id: string; op: string; args: unknown }[] = [];
  const handlers: ((e: { data: unknown }) => void)[] = [];
  const port: BridgePort = {
    on: (_event, listener) => void handlers.push(listener),
    postMessage: (m) => void sent.push(m as { id: string; op: string; args: unknown }),
  };
  return {
    port,
    sent,
    reply: (data) => handlers.forEach((h) => h({ data })),
    get listeners() {
      return handlers.length;
    },
  };
}

describe("callBridge", () => {
  afterEach(() => jest.useRealTimers());

  it("posts { id, op, args } and resolves the matching reply", async () => {
    const f = fakePort();
    const p = callBridge<string>("respond", { a: 1 }, f.port);
    expect(f.sent).toEqual([{ id: expect.any(String), op: "respond", args: { a: 1 } }]);
    f.reply({ id: f.sent[0].id, ok: true, result: "hi" });
    await expect(p).resolves.toBe("hi");
  });

  it("ignores other ids and malformed data", async () => {
    const f = fakePort();
    const p = callBridge<string>("status", undefined, f.port);
    f.reply({ id: "other", ok: true, result: "no" });
    f.reply(null);
    f.reply("junk");
    f.reply({ id: f.sent[0].id, ok: true, result: "yes" });
    await expect(p).resolves.toBe("yes");
  });

  it("resolves concurrent calls independently", async () => {
    const f = fakePort();
    const a = callBridge<string>("status", undefined, f.port);
    const b = callBridge<string>("signOut", undefined, f.port);
    f.reply({ id: f.sent[1].id, ok: true, result: "B" });
    f.reply({ id: f.sent[0].id, ok: true, result: "A" });
    await expect(a).resolves.toBe("A");
    await expect(b).resolves.toBe("B");
  });

  it("rejects ok:false with BridgeError reason and code", async () => {
    const f = fakePort();
    const p = callBridge("respond", undefined, f.port);
    f.reply({ id: f.sent[0].id, ok: false, error: { reason: "busy", code: "x" } });
    await expect(p).rejects.toMatchObject({ name: "BridgeError", reason: "busy", code: "x" });
  });

  it("rejects desktop_only when there is no port", async () => {
    await expect(callBridge("status", undefined, undefined)).rejects.toMatchObject({ reason: "desktop_only" });
    await expect(callBridge("status", undefined, undefined)).rejects.toBeInstanceOf(BridgeError);
  });

  it("rejects timeout when no reply arrives", async () => {
    jest.useFakeTimers();
    const f = fakePort();
    const p = callBridge("respond", undefined, f.port);
    const assertion = expect(p).rejects.toMatchObject({ reason: "timeout" });
    jest.advanceTimersByTime(BRIDGE_TIMEOUT_MS);
    await assertion;
  });

  it("registers one listener across many calls", async () => {
    const f = fakePort();
    const calls = [1, 2, 3, 4, 5].map(() => callBridge("status", undefined, f.port));
    expect(f.listeners).toBe(1);
    f.sent.forEach((m) => f.reply({ id: m.id, ok: true, result: null }));
    await Promise.all(calls);
  });
});
