/** @jest-environment node */
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MARKER = "sk-ant-oat01-SYNTHETIC-TOKEN-MARKER";

let binDir: string;
let dataDir: string;
let savedPath: string | undefined;

async function writeFakeClaude(exitCode: number): Promise<void> {
  const file = path.join(binDir, "claude");
  const argsFile = path.join(binDir, "args.json");
  const script = [
    "#!/usr/bin/env node",
    'const { writeFileSync } = require("node:fs");',
    `writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));`,
    `process.stdout.write(${JSON.stringify(MARKER)});`,
    `process.stderr.write(${JSON.stringify(MARKER)});`,
    `process.exit(${exitCode});`,
    "",
  ].join("\n");
  await writeFile(file, script);
  await chmod(file, 0o755);
}

beforeEach(async () => {
  binDir = await mkdtemp(path.join(os.tmpdir(), "drpk-claude-bin-"));
  dataDir = await mkdtemp(path.join(os.tmpdir(), "drpk-claude-data-"));
  process.env.DATA_DIR = dataDir;
  savedPath = process.env.PATH;
  process.env.PATH = `${binDir}${path.delimiter}${savedPath}`;
  jest.resetModules();
});

afterEach(async () => {
  if (savedPath === undefined) delete process.env.PATH;
  else process.env.PATH = savedPath;
  delete process.env.DATA_DIR;
  await rm(binDir, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
  jest.restoreAllMocks();
});

async function post(headers: Record<string, string> = { host: "localhost" }): Promise<Response> {
  const { POST } = await import("@/app/api/claude-code/sign-in/route");
  return POST(
    new Request("http://localhost/api/claude-code/sign-in", {
      method: "POST",
      headers,
    }),
  );
}

describe("POST /api/claude-code/sign-in", () => {
  it("runs the CLI's own login and returns 200 when it exits 0", async () => {
    await writeFakeClaude(0);

    const response = await post();

    expect(response.status).toBe(200);
    const args = JSON.parse(await readFile(path.join(binDir, "args.json"), "utf8"));
    expect(args).toEqual(["auth", "login", "--claudeai"]);
  });

  it("never passes CLI output on (AC3)", async () => {
    await writeFakeClaude(0);
    const spies = [
      jest.spyOn(console, "log").mockImplementation(() => {}),
      jest.spyOn(console, "error").mockImplementation(() => {}),
      jest.spyOn(console, "warn").mockImplementation(() => {}),
    ];

    const response = await post();

    expect(await response.text()).not.toContain(MARKER);
    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(MARKER);
      }
    }
    for (const name of await readdir(dataDir, { recursive: true })) {
      const full = path.join(dataDir, name);
      const content = await readFile(full, "utf8").catch(() => "");
      expect(content).not.toContain(MARKER);
    }
  });

  it("returns 502 claude_code_login_failed with a retry message when the CLI exits non-zero (AC4)", async () => {
    await writeFakeClaude(1);

    const response = await post();
    const text = await response.text();

    expect(response.status).toBe(502);
    const body = JSON.parse(text);
    expect(body.error.code).toBe("claude_code_login_failed");
    expect(body.error.message).toMatch(/try again/i);
    expect(text).not.toContain(MARKER);
  });

  it("returns 503 claude_code_missing with an install message when the CLI isn't on PATH (AC4)", async () => {
    process.env.PATH = binDir;

    const response = await post();

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error.code).toBe("claude_code_missing");
    expect(body.error.message).toMatch(/install/i);
  });

  it("403s a cross-site request", async () => {
    await writeFakeClaude(0);

    const response = await post({ host: "localhost", "sec-fetch-site": "cross-site" });

    expect(response.status).toBe(403);
  });
});
