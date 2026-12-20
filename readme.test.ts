/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";

const readme = fs.readFileSync(path.join(__dirname, "README.md"), "utf8");

/** Text from the "## <title>" heading up to the next "## " heading. */
function section(title: string): string {
  const start = readme.indexOf(`\n## ${title}\n`);
  if (start === -1) throw new Error(`README has no "## ${title}" section`);
  const rest = readme.slice(start + 1);
  const end = rest.indexOf("\n## ", 1);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("README", () => {
  it("embeds the three screenshots and each file exists", () => {
    for (const name of ["today", "backlog", "settings"]) {
      const rel = `docs/screenshots/${name}.png`;
      expect(readme).toContain(`(${rel})`);
      expect(fs.existsSync(path.join(__dirname, rel))).toBe(true);
    }
  });

  it("shows the CI and release badges", () => {
    expect(readme).toContain("actions/workflows/ci.yml/badge.svg");
    expect(readme).toContain("img.shields.io/github/v/release/torisutanjon/daily-random-programming-knowledge");
  });

  it("contains no path from the author's machine", () => {
    expect(readme).not.toMatch(/clarisfanhere|C:\\Users\\Acer/);
  });

  it("documents the Claude Code provider", () => {
    const s = section("Claude Code subscription");
    expect(s).toContain("Sign in with Claude");
    expect(s).toContain("`claude`");
  });

  it("Install step 3 lists every provider", () => {
    const s = section("Install");
    expect(s).toContain("Anthropic API key");
    expect(s).toContain("Claude Code");
    expect(s).toContain("ChatGPT subscription");
  });

  it("documents generating an extra word", () => {
    expect(readme).toContain("Generate new word");
    expect(readme).toContain("same day");
  });

  it("documents deleting a past word", () => {
    const s = section("What it does");
    expect(s).toContain("Delete");
    expect(s).toContain("progress");
  });

  it("privacy covers Claude Code", () => {
    const s = section("Privacy and security");
    expect(s).toContain("Claude Code");
    expect(s).toContain("`claude`");
  });

  it("lib/llm row names every provider", () => {
    const row = readme.split("\n").find((l) => l.startsWith("| `lib/llm/` |")) ?? "";
    expect(row).toContain("Claude Code");
    expect(row).toContain("ChatGPT");
  });

  it("shows the hero image right under the title, with alt text", () => {
    const hero = readme.match(/!\[([^\]]+)\]\(docs\/hero\.png\)/);
    expect(hero?.[1].trim()).toBeTruthy();
    expect(readme.startsWith(`# drpk — Daily Random Programming Knowledge\n\n${hero?.[0]}\n`)).toBe(true);
    expect(fs.existsSync(path.join(__dirname, "docs/hero.png"))).toBe(true);
  });
});
