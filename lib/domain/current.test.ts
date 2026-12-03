import { makeWord } from "@/lib/test-utils/word";
import { currentWord } from "@/lib/domain/current";

const D = "2026-10-08";

describe("currentWord", () => {
  it("returns undefined when no word has that dayKey", () => {
    expect(currentWord([makeWord("2026-10-07")], D)).toBeUndefined();
    expect(currentWord([], D)).toBeUndefined();
  });

  it("returns the daily word alone", () => {
    expect(currentWord([makeWord(D)], D)?.id).toBe(D);
  });

  it("returns <dayKey>-2 over <dayKey> and <dayKey>-1", () => {
    const words = [makeWord(D, `${D}-2`), makeWord(D), makeWord(D, `${D}-1`)];
    expect(currentWord(words, D)?.id).toBe(`${D}-2`);
  });

  it("ignores other days' words", () => {
    const words = [makeWord(D), makeWord("2026-10-09", "2026-10-09-5"), makeWord("2026-10-07", "2026-10-07-3")];
    expect(currentWord(words, D)?.id).toBe(D);
  });

  it("orders numerically: -10 beats -9", () => {
    const words = [makeWord(D, `${D}-9`), makeWord(D, `${D}-10`), makeWord(D)];
    expect(currentWord(words, D)?.id).toBe(`${D}-10`);
  });
});
