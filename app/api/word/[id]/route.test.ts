/** @jest-environment node */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { currentDayKey } from "@/lib/domain/day";
import { defaultSettings } from "@/lib/domain/settings";
import { createRepo } from "@/lib/store/repo";
import { makeWord } from "@/lib/test-utils/word";

const DAY = "2026-10-01";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "drpk-word-route-"));
  process.env.DATA_DIR = dir;
  jest.resetModules();
  await createRepo(dir).saveWord(makeWord(DAY));
});

afterEach(async () => {
  delete process.env.DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function del(id: string, headers: Record<string, string> = {}): Promise<Response> {
  const { DELETE } = await import("@/app/api/word/[id]/route");
  return DELETE(
    new Request(`http://localhost/api/word/${id}`, { method: "DELETE", headers: { host: "localhost", ...headers } }),
    { params: Promise.resolve({ id }) } as never,
  );
}

const files = async (): Promise<string[]> => readdir(path.join(dir, "words"));

describe("DELETE /api/word/[id]", () => {
  it("DRPK-031 deletes an existing word with 204", async () => {
    const response = await del(DAY);
    expect(response.status).toBe(204);
    expect(await files()).toEqual([]);
  });

  it("DRPK-031 returns 404 not_found for a missing word", async () => {
    const response = await del("2026-10-02");
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("not_found");
  });

  it("DRPK-031 returns 400 invalid_request for a bad id", async () => {
    const response = await del("..%2Fx");
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("invalid_request");
  });

  it("DRPK-031 returns 403 cross-origin and keeps the file", async () => {
    const response = await del(DAY, { origin: "http://evil.example" });
    expect(response.status).toBe(403);
    expect(await files()).toEqual([`${DAY}.json`]);
  });

  it("DRPK-031: refuses to delete today's word", async () => {
    const today = currentDayKey(new Date(), defaultSettings().notifyTime);
    const stored = makeWord(today);
    await createRepo(dir).saveWord(stored);
    const response = await del(today);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("current_word");
    expect(await createRepo(dir).getWord(today)).toEqual(stored);
  });

  it("DRPK-032: refuses to delete the current extra word", async () => {
    const today = currentDayKey(new Date(), defaultSettings().notifyTime);
    const extraId = `${today}-2`;
    await createRepo(dir).saveWord(makeWord(today));
    await createRepo(dir).saveWord(makeWord(today, extraId));
    const response = await del(extraId);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("current_word");
    expect(await createRepo(dir).getWord(extraId)).not.toBeNull();
  });

  it("DRPK-032: deletes a replaced daily word", async () => {
    const today = currentDayKey(new Date(), defaultSettings().notifyTime);
    const extraId = `${today}-2`;
    await createRepo(dir).saveWord(makeWord(today));
    await createRepo(dir).saveWord(makeWord(today, extraId));
    const response = await del(today);
    expect(response.status).toBe(204);
    expect(await createRepo(dir).getWord(extraId)).not.toBeNull();
  });
});
