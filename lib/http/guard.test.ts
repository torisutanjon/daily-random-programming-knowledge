/** @jest-environment node */
import { guard } from "./guard";

const req = (headers: Record<string, string>): Request => new Request("http://localhost/x", { headers });
const saved = process.env.PORT;
afterEach(() => {
  if (saved === undefined) delete process.env.PORT;
  else process.env.PORT = saved;
});

describe("guard with PORT set", () => {
  beforeEach(() => {
    process.env.PORT = "4321";
  });
  const good = { host: "127.0.0.1:4321" };

  it("allows the right Host with no Origin", () => {
    expect(guard(req(good), "POST")).toBeNull();
    expect(guard(req(good), "GET")).toBeNull();
  });
  it("403s a foreign Host", async () => {
    for (const m of ["GET", "POST"] as const) {
      const r = guard(req({ host: "evil.test:4321" }), m);
      expect(r?.status).toBe(403);
      expect(await r?.json()).toEqual({ error: { code: "forbidden", message: "Forbidden" } });
    }
  });
  it("403s a foreign Origin on POST", () => {
    expect(guard(req({ ...good, origin: "http://evil.test" }), "POST")?.status).toBe(403);
  });
  it("checks Origin on PUT like POST", () => {
    expect(guard(req({ ...good, origin: "http://evil.test" }), "PUT")?.status).toBe(403);
    expect(guard(req(good), "PUT")).toBeNull();
  });
  it("allows the own Origin on POST", () => {
    expect(guard(req({ ...good, origin: "http://127.0.0.1:4321" }), "POST")).toBeNull();
  });
  it("ignores Origin on GET", () => {
    expect(guard(req({ ...good, origin: "http://evil.test" }), "GET")).toBeNull();
  });
});

describe("guard without PORT", () => {
  beforeEach(() => {
    delete process.env.PORT;
  });
  it("allows any Host", () => {
    expect(guard(req({ host: "anything" }), "GET")).toBeNull();
  });
  it("allows a POST whose Origin is the request's own origin, rejects a foreign one", () => {
    const own = new Request("http://localhost:3000/api/x", { headers: { origin: "http://localhost:3000" } });
    expect(guard(own, "POST")).toBeNull();
    const foreign = new Request("http://localhost:3000/api/x", { headers: { origin: "http://evil.test" } });
    expect(guard(foreign, "POST")?.status).toBe(403);
    expect(guard(req({}), "POST")).toBeNull();
  });
});
