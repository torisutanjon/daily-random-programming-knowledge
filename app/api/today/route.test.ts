/**
 * @jest-environment node
 */
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { currentDayKey } from "@/lib/domain/day";
import { defaultSettings } from "@/lib/domain/settings";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "drpk-route-"));
  process.env.DATA_DIR = dir;
  jest.resetModules();
  // Fake only Date, so todayKey() and the route agree on the day.
  jest.useFakeTimers({
    now: new Date(2026, 9, 4, 12, 0),
    doNotFake: [
      "nextTick",
      "setImmediate",
      "clearImmediate",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "queueMicrotask",
      "hrtime",
      "performance",
    ],
  });
});

afterEach(async () => {
  jest.dontMock("@/lib/llm/provider");
  jest.useRealTimers();
  delete process.env.DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function loadGet(): Promise<() => Promise<Response>> {
  const { GET } = await import("@/app/api/today/route");
  return () => GET(new Request("http://localhost/api/today", { headers: { host: "localhost" } }));
}

function todayKey(): string {
  return currentDayKey(new Date(), defaultSettings().notifyTime);
}

interface Body {
  dayKey: string;
  topics: Array<{ id: string; questions: Array<Record<string, unknown>> }>;
}

describe("GET /api/today", () => {
  it("returns today's sanitized word and writes it to disk", async () => {
    const GET = await loadGet();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Body;
    expect(body.dayKey).toBe(todayKey());
    for (const question of body.topics.flatMap((t) => t.questions)) {
      expect(question).not.toHaveProperty("rubric");
      expect(question).not.toHaveProperty("modelAnswer");
    }
    await expect(stat(path.join(dir, "words", `${todayKey()}.json`))).resolves.toBeDefined();
  });

  it("returns the same word on sequential calls", async () => {
    const GET = await loadGet();
    const a = (await (await GET()).json()) as Body;
    const b = (await (await GET()).json()) as Body;
    expect(b.topics.map((t) => t.id)).toEqual(a.topics.map((t) => t.id));
  });

  it("generates once under 10 concurrent calls", async () => {
    const GET = await loadGet();
    const responses = await Promise.all(Array.from({ length: 10 }, () => GET()));
    for (const res of responses) expect(res.status).toBe(200);
    const bodies = (await Promise.all(responses.map((r) => r.json()))) as Body[];
    const ids = bodies[0].topics.map((t) => t.id);
    for (const body of bodies) expect(body.topics.map((t) => t.id)).toEqual(ids);
    const files = (await readdir(path.join(dir, "words"))).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
  });

  it("returns 500 corrupt_file for an unparsable word file", async () => {
    await mkdir(path.join(dir, "words"), { recursive: true });
    const file = path.join(dir, "words", `${todayKey()}.json`);
    await writeFile(file, "{not json");
    const GET = await loadGet();
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: { code: "corrupt_file" } });
    await expect(stat(`${file}.corrupt`)).resolves.toBeDefined();
  });

  it("returns 502 invalid_key when provider.generateWord throws ProviderError(auth)", async () => {
    jest.resetModules();
    const { ProviderError } = await import("@/lib/llm/errors");
    jest.doMock("@/lib/llm/provider", () => ({
      getProvider: () => ({
        name: "anthropic",
        llm: {
          generateWord: () => Promise.reject(new ProviderError("auth")),
          gradeAnswer: jest.fn(),
        },
      }),
    }));
    const GET = await loadGet();
    const res = await GET();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: "invalid_key" } });
  });
});

describe("today Host guard", () => {
  const saved = process.env.PORT;
  afterEach(() => {
    if (saved === undefined) delete process.env.PORT;
    else process.env.PORT = saved;
  });

  it("GET returns 403 for a foreign Host", async () => {
    process.env.PORT = "4321";
    const route = await import("@/app/api/today/route");
    const res = await route.GET(
      new Request("http://localhost/api/today", { method: "GET", headers: { host: "evil.test:4321" } }),
    );
    expect(res.status).toBe(403);
  });

  it("GET returns 403 for a cross-site request and never touches the provider", async () => {
    delete process.env.PORT;
    const getProvider = jest.fn();
    jest.doMock("@/lib/llm/provider", () => ({ getProvider }));
    const route = await import("@/app/api/today/route");
    const res = await route.GET(
      new Request("http://localhost/api/today", { headers: { host: "localhost", "sec-fetch-site": "cross-site" } }),
    );
    expect(res.status).toBe(403);
    expect(getProvider).not.toHaveBeenCalled();
  });

  it("GET ?unattended=1 with chatgpt returns 409 attended_only and never calls the provider", async () => {
    delete process.env.PORT;
    const { createRepo } = await import("@/lib/store/repo");
    await createRepo(dir).saveSettings({ ...defaultSettings(), provider: "chatgpt" });
    const generateWord = jest.fn();
    jest.doMock("@/lib/llm/provider", () => ({
      getProvider: () => ({ name: "chatgpt", llm: { generateWord, gradeAnswer: jest.fn() } }),
    }));
    const route = await import("@/app/api/today/route");
    const res = await route.GET(new Request("http://localhost/api/today?unattended=1", { headers: { host: "localhost" } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "attended_only", message: "Open drpk to generate today's word." } });
    expect(generateWord).not.toHaveBeenCalled();
  });
});

describe("POST /api/today", () => {
  const post = async (headers: Record<string, string> = {}): Promise<Response> => {
    const { POST } = await import("@/app/api/today/route");
    return POST(new Request("http://localhost/api/today", { method: "POST", headers: { host: "localhost", ...headers } }));
  };

  it("returns 201 with a sanitized extra word", async () => {
    const { GET } = await import("@/app/api/today/route");
    await GET(new Request("http://localhost/api/today", { headers: { host: "localhost" } }));
    const res = await post({ origin: "http://localhost" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Body & { id: string };
    expect(body.id).toBe(`${todayKey()}-2`);
    for (const question of body.topics.flatMap((t) => t.questions)) {
      expect(question).not.toHaveProperty("rubric");
      expect(question).not.toHaveProperty("modelAnswer");
    }
  });

  it("rejects a cross-origin POST and never touches the provider", async () => {
    const getProvider = jest.fn();
    jest.doMock("@/lib/llm/provider", () => ({ getProvider }));
    const res = await post({ origin: "http://evil.test" });
    expect(res.status).toBe(403);
    expect(getProvider).not.toHaveBeenCalled();
  });
});
