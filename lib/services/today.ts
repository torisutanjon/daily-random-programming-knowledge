import { randomUUID } from "node:crypto";
import { pickArea } from "../domain/coverage";
import { currentWord } from "../domain/current";
import { currentDayKey } from "../domain/day";
import type { Settings } from "../domain/settings";
import type { Question, Topic, Word } from "../domain/types";
import { generatedWordSchema, type GeneratedWord, type LlmProvider } from "../llm/types";
import type { Repo } from "../store/repo";

export interface TodayDeps {
  repo: Repo;
  getProvider(settings: Settings): { llm: LlmProvider; name: Word["provider"] };
  now(): Date;
  rng(): number;
}

export interface TodayService {
  /** unattended: nobody is present, so a ChatGPT word is never generated (a stored word is still returned), and a stored demo word is replaced by a real one on the next attended load once a real provider is set. */
  getToday(options?: { unattended?: boolean }): Promise<Word>;
  /** A user click: always attended. Saves a new word for the current day, which becomes the current word; the previous one moves to Backlog. */
  addWord(): Promise<Word>;
}

export type GenerationFailure = "invalid_output" | "repeat" | "attended_only";

export class GenerationError extends Error {
  readonly reason: GenerationFailure;

  constructor(reason: GenerationFailure) {
    super(
      reason === "repeat"
        ? "The model repeated a past word twice"
        : reason === "attended_only"
          ? "Open drpk to generate today's word."
          : "The model returned an invalid word twice",
    );
    this.name = "GenerationError";
    this.reason = reason;
  }
}

const MAX_ATTEMPTS = 2;

function normalize(term: string): string {
  return term.trim().toLowerCase();
}

function toWord(
  id: string,
  dayKey: string,
  generated: GeneratedWord,
  meta: Pick<Word, "area" | "level" | "createdAt" | "provider">,
): Word {
  const topics: Topic[] = generated.topics.map((topic) => ({
    id: randomUUID(),
    title: topic.title,
    questions: topic.questions.map(
      (question): Question => ({
        id: randomUUID(),
        prompt: question.prompt,
        rubric: question.rubric,
        modelAnswer: question.modelAnswer,
        status: "unanswered",
        revealedAt: null,
        attempts: [],
      }),
    ),
  }));
  return { id, dayKey, term: generated.term, subtitle: generated.subtitle, ...meta, topics };
}

export function createTodayService(deps: TodayDeps): TodayService {
  const { repo, getProvider, now, rng } = deps;
  // In-flight generations, keyed by dayKey: concurrent callers share one promise.
  const inFlight = new Map<string, Promise<Word>>();
  // Generations run one at a time, so each sees the terms saved by the one before it.
  let queue: Promise<unknown> = Promise.resolve();

  async function generate(dayKey: string, settings: Settings, unattended: boolean): Promise<Word> {
    const daily = await repo.getWord(dayKey); // throws CorruptFileError on a bad daily file
    const existing = currentWord(await repo.listWords(), dayKey) ?? daily;
    // A demo word gives way to a real provider, but only with someone present to wait for it.
    const replaceDemo = existing?.provider === "fake" && !unattended && getProvider(settings).name !== "fake";
    if (existing && !replaceDemo) return existing;
    if (unattended && settings.provider === "chatgpt") throw new GenerationError("attended_only");
    return createWord(dayKey, existing?.id ?? dayKey, settings);
  }

  async function createWord(dayKey: string, id: string, settings: Settings): Promise<Word> {
    const words = await repo.listWords();
    const area = pickArea(
      words.map((w) => w.area),
      settings.areas,
      rng,
    );
    const { llm, name } = getProvider(settings);
    const pastTerms = new Set(words.map((w) => normalize(w.term)));
    let failure: GenerationFailure = "invalid_output";
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const raw = await llm.generateWord({
        area,
        level: settings.level,
        stackProfile: settings.stackProfile,
        pastTerms: words.map((w) => w.term),
      });
      const result = generatedWordSchema.safeParse(raw);
      if (!result.success) {
        failure = "invalid_output";
        continue;
      }
      if (pastTerms.has(normalize(result.data.term))) {
        failure = "repeat";
        continue;
      }
      const word = toWord(id, dayKey, result.data, {
        area,
        level: settings.level,
        createdAt: now().toISOString(),
        provider: name,
      });
      await repo.saveWord(word);
      return word;
    }
    throw new GenerationError(failure);
  }

  return {
    async getToday(options) {
      const unattended = options?.unattended === true;
      const settings = await repo.getSettings();
      const dayKey = currentDayKey(now(), settings.notifyTime);
      // Keyed by attendance too, so an attended caller never inherits an unattended refusal.
      const key = `${dayKey}:${unattended}`;
      const pending = inFlight.get(key);
      if (pending) return pending;
      const promise = queue.then(() => generate(dayKey, settings, unattended)).finally(() => inFlight.delete(key));
      queue = promise.catch(() => undefined); // a failure must not block later generations
      inFlight.set(key, promise);
      return promise;
    },

    async addWord() {
      const settings = await repo.getSettings();
      const dayKey = currentDayKey(now(), settings.notifyTime);
      // The id is picked inside the queue, so concurrent clicks can't collide.
      const promise = queue.then(async () => createWord(dayKey, await repo.nextExtraId(dayKey), settings));
      queue = promise.catch(() => undefined);
      return promise;
    },
  };
}
