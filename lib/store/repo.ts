import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { defaultSettings, migrateSettings, type Settings } from "../domain/settings";
import type { Word } from "../domain/types";

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
export const WORD_ID = /^\d{4}-\d{2}-\d{2}(-\d{1,3})?$/;

export class CorruptFileError extends Error {
  readonly file: string;

  constructor(file: string, options?: { cause?: unknown }) {
    super(`Corrupt data file moved aside: ${file}.corrupt`, options);
    this.name = "CorruptFileError";
    this.file = file;
  }
}

export interface Repo {
  getWord(id: string): Promise<Word | null>;
  /** Writes <word.id>.json. */
  saveWord(word: Word): Promise<void>;
  /** Removes <id>.json. false when it was already gone. Deletes by full id only. */
  deleteWord(id: string): Promise<boolean>;
  /** Daily words and extras, newest first. */
  listWords(): Promise<Word[]>;
  /** First free "<dayKey>-<n>", n >= 2. */
  nextExtraId(dayKey: string): Promise<string>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
}

export function getDataDir(): string {
  return process.env.DATA_DIR || path.resolve(".data");
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  // A unique temp name per write, so concurrent saves never share one.
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}

/** Parsed JSON, or null if the file doesn't exist. Unparsable files are moved aside and throw. */
async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    await rename(file, `${file}.corrupt`);
    throw new CorruptFileError(file, { cause });
  }
}

export function createRepo(dataDir: string): Repo {
  const wordsDir = path.join(dataDir, "words");
  const settingsFile = path.join(dataDir, "settings.json");

  // Validated before any path is built: the id comes from the URL.
  function wordFile(id: string): string {
    if (!WORD_ID.test(id)) throw new Error(`Invalid word id: ${id}`);
    return path.join(wordsDir, `${id}.json`);
  }

  // The file stem wins, which fills legacy records that have no id.
  async function readWord(id: string): Promise<Word | null> {
    const raw = await readJson(wordFile(id));
    return raw === null ? null : { ...(raw as Word), id };
  }

  async function wordNames(): Promise<string[]> {
    try {
      return await readdir(wordsDir);
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }

  return {
    getWord: readWord,

    async saveWord(word) {
      await writeJsonAtomic(wordFile(word.id), word);
    },

    async deleteWord(id) {
      try {
        await unlink(wordFile(id));
        return true;
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },

    async listWords() {
      const ids = (await wordNames())
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -".json".length))
        .filter((id) => WORD_ID.test(id))
        .sort()
        .reverse();

      const words: Word[] = [];
      for (const id of ids) {
        try {
          const word = await readWord(id);
          if (word) words.push(word);
        } catch (error) {
          if (!(error instanceof CorruptFileError)) throw error;
          console.warn(error.message);
        }
      }
      return words;
    },

    async nextExtraId(dayKey) {
      if (!DAY_KEY.test(dayKey)) throw new Error(`Invalid dayKey: ${dayKey}`);
      const prefix = `${dayKey}-`;
      let max = 1;
      for (const name of await wordNames()) {
        const match = name.startsWith(prefix) ? /^(\d+)\.json$/.exec(name.slice(prefix.length)) : null;
        if (match) max = Math.max(max, Number(match[1]));
      }
      if (max + 1 >= 1000) throw new Error("Too many words for one day");
      return `${prefix}${max + 1}`;
    },

    async getSettings() {
      let stored: unknown;
      try {
        stored = await readJson(settingsFile);
      } catch (error) {
        if (!(error instanceof CorruptFileError)) throw error;
        console.warn(error.message);
        return defaultSettings();
      }
      if (stored === null) return defaultSettings();
      if (typeof stored !== "object" || Array.isArray(stored)) {
        await rename(settingsFile, `${settingsFile}.corrupt`);
        console.warn(`Corrupt data file moved aside: ${settingsFile}.corrupt`);
        return defaultSettings();
      }
      return migrateSettings(stored as Record<string, unknown>);
    },

    async saveSettings(settings) {
      await writeJsonAtomic(settingsFile, settings);
    },
  };
}
