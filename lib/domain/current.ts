import type { Word } from "./types";

/** Today's current word: the newest word saved for dayKey. Rank: `<dayKey>` = 0, `<dayKey>-<n>` = n. */
export function currentWord(words: readonly Word[], dayKey: string): Word | undefined {
  const rank = (word: Word): number => (word.id === dayKey ? 0 : Number(word.id.slice(dayKey.length + 1)));
  return words
    .filter((word) => word.dayKey === dayKey)
    .reduce<Word | undefined>((best, word) => (best === undefined || rank(word) > rank(best) ? word : best), undefined);
}
