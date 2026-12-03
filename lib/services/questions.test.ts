/**
 * @jest-environment node
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { QuestionStatus, Word } from "../domain/types";
import type { GradeAnswerInput, LlmProvider } from "../llm/types";
import { createRepo, type Repo } from "../store/repo";
import { makeWord } from "../test-utils/word";
import { createQuestionService, GradingError, NotFoundError, questionService, type QuestionService } from "./questions";

const NOW = new Date("2026-10-04T14:00:00.000Z");
const DAY = "2026-10-01";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "drpk-questions-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function stubGrader(results: Array<unknown | Error>): { llm: LlmProvider; calls(): number; inputs: GradeAnswerInput[] } {
  const inputs: GradeAnswerInput[] = [];
  let index = 0;
  const llm: LlmProvider = {
    async generateWord() {
      throw new Error("unused");
    },
    async gradeAnswer(input) {
      inputs.push(input);
      const next = results[index++];
      if (next instanceof Error) throw next;
      return next as Awaited<ReturnType<LlmProvider["gradeAnswer"]>>;
    },
  };
  return { llm, calls: () => inputs.length, inputs };
}

async function setup(
  results: Array<unknown | Error>,
  status?: QuestionStatus,
): Promise<{ repo: Repo; service: QuestionService; stub: ReturnType<typeof stubGrader>; word: Word }> {
  const repo = createRepo(dir);
  const word = makeWord(DAY);
  if (status) word.topics[0].questions[0].status = status;
  await repo.saveWord(word);
  const stub = stubGrader(results);
  const service = createQuestionService({ repo, getProvider: () => ({ llm: stub.llm, name: "fake" }), now: () => NOW });
  return { repo, service, stub, word };
}

const pass = { verdict: "pass", feedback: "Good." };
const partial = { verdict: "partial", feedback: "Close." };
const fail = { verdict: "fail", feedback: "Not quite." };

describe("answer", () => {
  it("records a pass on an unanswered question and marks it learned", async () => {
    const { repo, service, stub, word } = await setup([pass]);
    const q = word.topics[0].questions[0];
    const result = await service.answer({ id: DAY, questionId: q.id, answer: "my answer" });
    const attempts = [{ answer: "my answer", verdict: "pass", feedback: "Good.", at: NOW.toISOString() }];
    expect(result.status).toBe("learned");
    expect(result.attempts).toEqual(attempts);
    expect(result).not.toHaveProperty("rubric");
    expect(result).not.toHaveProperty("modelAnswer");
    const stored = (await repo.getWord(DAY))!.topics[0].questions[0];
    expect(stored.status).toBe("learned");
    expect(stored.attempts).toEqual(attempts);
    expect(stub.inputs[0]).toEqual({ prompt: q.prompt, rubric: q.rubric, answer: "my answer" });
  });

  it("marks a partial on an unanswered question as partial", async () => {
    const { service, word } = await setup([partial]);
    const result = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    expect(result.status).toBe("partial");
  });

  it("keeps an unanswered question unanswered on fail, with one attempt", async () => {
    const { service, word } = await setup([fail]);
    const result = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    expect(result.status).toBe("unanswered");
    expect(result.attempts).toHaveLength(1);
  });

  it("keeps a learned question learned on fail", async () => {
    const { service, word } = await setup([fail], "learned");
    const result = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    expect(result.status).toBe("learned");
  });

  it("keeps a revealed question revealed and appends the attempt", async () => {
    const { service, word } = await setup([pass], "revealed");
    const result = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    expect(result.status).toBe("revealed");
    expect(result.attempts).toHaveLength(1);
  });

  it("leaves the other question untouched", async () => {
    const { repo, service, word } = await setup([pass]);
    await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    const stored = await repo.getWord(DAY);
    expect(stored!.topics[1].questions[0]).toEqual(word.topics[1].questions[0]);
  });

  it("rejects an unknown day or question with NotFoundError and never calls the grader", async () => {
    const { service, stub, word } = await setup([pass]);
    await expect(service.answer({ id: "2026-09-30", questionId: word.topics[0].questions[0].id, answer: "a" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.answer({ id: DAY, questionId: "nope", answer: "a" })).rejects.toBeInstanceOf(NotFoundError);
    expect(stub.calls()).toBe(0);
  });
});

describe("answer — failures and concurrency", () => {
  const file = (): string => path.join(dir, "words", `${DAY}.json`);

  it("wraps a provider error in GradingError and writes nothing", async () => {
    const cause = new Error("network");
    const { service, word } = await setup([cause]);
    const before = await readFile(file(), "utf8");
    const error = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GradingError);
    expect((error as GradingError).reason).toBe("provider");
    expect((error as GradingError).cause).toBe(cause);
    expect(await readFile(file(), "utf8")).toBe(before);
  });

  it("rejects an invalid grade with GradingError and writes nothing", async () => {
    const { service, word } = await setup([{ verdict: "maybe", feedback: "" }]);
    const before = await readFile(file(), "utf8");
    const error = await service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GradingError);
    expect((error as GradingError).reason).toBe("invalid_output");
    expect(await readFile(file(), "utf8")).toBe(before);
  });

  it("keeps both attempts when two answers to one word run concurrently", async () => {
    const realRepo = createRepo(dir);
    const word = makeWord(DAY);
    await realRepo.saveWord(word);
    const repo: Repo = {
      ...realRepo,
      getWord: async (id) => {
        const found = await realRepo.getWord(id);
        await new Promise((resolve) => setImmediate(resolve));
        return found;
      },
    };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const llm: LlmProvider = {
      async generateWord() {
        throw new Error("unused");
      },
      async gradeAnswer() {
        calls++;
        await gate;
        return { verdict: "pass", feedback: "Good." };
      },
    };
    const service = createQuestionService({ repo, getProvider: () => ({ llm, name: "fake" }), now: () => NOW });
    const first = service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    const second = service.answer({ id: DAY, questionId: word.topics[1].questions[0].id, answer: "b" });
    while (calls < 2) await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([first, second]);
    const stored = (await realRepo.getWord(DAY))!;
    expect(stored.topics[0].questions[0].attempts).toHaveLength(1);
    expect(stored.topics[1].questions[0].attempts).toHaveLength(1);
  });
});

describe("reveal", () => {
  const file = (): string => path.join(dir, "words", `${DAY}.json`);

  it("reveals a question and exposes its rubric and model answer", async () => {
    const { repo, service, word } = await setup([]);
    const q = word.topics[0].questions[0];
    const result = await service.reveal({ id: DAY, questionId: q.id });
    expect(result.status).toBe("revealed");
    expect(result.revealedAt).toBe(NOW.toISOString());
    expect(result.rubric).toEqual(q.rubric);
    expect(result.modelAnswer).toBe(q.modelAnswer);
    const stored = (await repo.getWord(DAY))!.topics[0].questions[0];
    expect(stored.status).toBe("revealed");
    expect(stored.revealedAt).toBe(NOW.toISOString());
  });

  it("keeps the first revealedAt and writes nothing on a second reveal", async () => {
    const { repo, service, word } = await setup([]);
    const questionId = word.topics[0].questions[0].id;
    await service.reveal({ id: DAY, questionId });
    const before = await readFile(file(), "utf8");
    const later = createQuestionService({
      repo,
      getProvider: () => ({ llm: stubGrader([]).llm, name: "fake" }),
      now: () => new Date("2026-10-05T09:00:00.000Z"),
    });
    const result = await later.reveal({ id: DAY, questionId });
    expect(result.revealedAt).toBe(NOW.toISOString());
    expect(await readFile(file(), "utf8")).toBe(before);
  });

  it("persists both a reveal and a concurrent answer on the other question", async () => {
    const realRepo = createRepo(dir);
    const word = makeWord(DAY);
    await realRepo.saveWord(word);
    let calls = 0;
    // Once grading has started, every read waits until both writers' reads are pending (or a short timeout,
    // if the lock serialises them), so without a lock both would read the same stale state.
    const held: Array<() => void> = [];
    const flush = (): void => {
      held.splice(0).forEach((resolve) => resolve());
    };
    const repo: Repo = {
      ...realRepo,
      getWord: async (id) => {
        const found = await realRepo.getWord(id);
        if (calls >= 1) {
          await new Promise<void>((resolve) => {
            held.push(resolve);
            if (held.length >= 2) flush();
            else setTimeout(flush, 50);
          });
        }
        return found;
      },
    };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const llm: LlmProvider = {
      async generateWord() {
        throw new Error("unused");
      },
      async gradeAnswer() {
        calls++;
        await gate;
        return { verdict: "pass", feedback: "Good." };
      },
    };
    const service = createQuestionService({ repo, getProvider: () => ({ llm, name: "fake" }), now: () => NOW });
    const answering = service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    while (calls < 1) await new Promise((resolve) => setImmediate(resolve));
    const revealing = service.reveal({ id: DAY, questionId: word.topics[1].questions[0].id });
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([answering, revealing]);
    const stored = (await realRepo.getWord(DAY))!;
    expect(stored.topics[0].questions[0].attempts).toHaveLength(1);
    expect(stored.topics[1].questions[0].status).toBe("revealed");
  });

  it("rejects an unknown day or question with NotFoundError", async () => {
    const { service, word } = await setup([]);
    await expect(service.reveal({ id: "2026-09-30", questionId: word.topics[0].questions[0].id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.reveal({ id: DAY, questionId: "nope" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("leaves the other question untouched", async () => {
    const { repo, service, word } = await setup([]);
    await service.reveal({ id: DAY, questionId: word.topics[0].questions[0].id });
    const other = (await repo.getWord(DAY))!.topics[1].questions[0];
    expect(other.status).toBe("unanswered");
    expect(other.attempts).toEqual([]);
  });
});

describe("questionService", () => {
  it("is a per-process singleton", () => {
    expect(questionService()).toBe(questionService());
  });
});

describe("two words on one day (AC4)", () => {
  it("revealing and answering the extra leaves the daily word untouched", async () => {
    const { repo, service } = await setup([pass]);
    const extra = makeWord(DAY, `${DAY}-2`);
    await repo.saveWord(extra);
    const daily = await readFile(path.join(dir, "words", `${DAY}.json`), "utf8");
    await service.reveal({ id: `${DAY}-2`, questionId: extra.topics[0].questions[0].id });
    await service.answer({ id: `${DAY}-2`, questionId: extra.topics[1].questions[0].id, answer: "a" });
    expect(await readFile(path.join(dir, "words", `${DAY}.json`), "utf8")).toBe(daily);
    const stored = (await repo.getWord(`${DAY}-2`))!;
    expect(stored.topics[0].questions[0].status).toBe("revealed");
    expect(stored.topics[1].questions[0].attempts).toHaveLength(1);
  });
});

describe("DRPK-031 deleteWord", () => {
  it("DRPK-031 removes the word", async () => {
    const { repo, service } = await setup([pass]);
    await service.deleteWord(DAY);
    expect(await repo.getWord(DAY)).toBeNull();
  });

  it("DRPK-031 rejects NotFoundError for a missing word", async () => {
    const { service } = await setup([pass]);
    await expect(service.deleteWord("2026-10-02")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("DRPK-031 an in-flight answer fails NotFoundError and does not recreate the file", async () => {
    const repo = createRepo(dir);
    const word = makeWord(DAY);
    await repo.saveWord(word);
    let release!: (value: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const llm: LlmProvider = {
      async generateWord() {
        throw new Error("unused");
      },
      async gradeAnswer() {
        return (await gate) as Awaited<ReturnType<LlmProvider["gradeAnswer"]>>;
      },
    };
    const service = createQuestionService({ repo, getProvider: () => ({ llm, name: "fake" }), now: () => NOW });
    const pending = service.answer({ id: DAY, questionId: word.topics[0].questions[0].id, answer: "a" });
    const settled = pending.catch((e: unknown) => e);
    await service.deleteWord(DAY);
    release(pass);
    expect(await settled).toBeInstanceOf(NotFoundError);
    expect(await repo.getWord(DAY)).toBeNull();
  });
});
