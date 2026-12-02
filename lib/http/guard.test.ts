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

describe("guard Sec-Fetch-Site", () => {
  beforeEach(() => {
    delete process.env.PORT;
  });
  const h = (site?: string) => ({ host: "localhost:3000", ...(site ? { "sec-fetch-site": site } : {}) });
  it.each([["cross-site"], ["same-site"]])("403s %s on GET and POST", (site) => {
    expect(guard(req(h(site)), "GET")?.status).toBe(403);
    expect(guard(req(h(site)), "POST")?.status).toBe(403);
  });
  it.each([["same-origin"], ["none"], [undefined]])("allows %s", (site) => {
    expect(guard(req(h(site)), "GET")).toBeNull();
    expect(guard(req(h(site)), "POST")).toBeNull();
  });
});

describe("guard without PORT", () => {
  beforeEach(() => {
    delete process.env.PORT;
  });
  it("allows a loopback Host with its own Origin, or none", () => {
    expect(guard(req({ host: "localhost:3000", origin: "http://localhost:3000" }), "POST")).toBeNull();
    expect(guard(req({ host: "127.0.0.1:3000" }), "PUT")).toBeNull();
    expect(guard(req({ host: "localhost" }), "GET")).toBeNull();
  });
  it("403s a non-loopback Host, GET included", () => {
    expect(guard(req({ host: "evil.test:3000" }), "GET")?.status).toBe(403);
    expect(guard(req({ host: "localhost.evil.test" }), "GET")?.status).toBe(403);
  });
  it("403s a missing Host", () => {
    expect(guard(req({}), "GET")?.status).toBe(403);
  });
  it("403s a foreign Origin", () => {
    expect(guard(req({ host: "localhost:3000", origin: "http://evil.test" }), "POST")?.status).toBe(403);
  });
});
