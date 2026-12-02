/*
 * DRPK-026 Phase 0 proof of concept: official Sign in with ChatGPT, run on Windows with your own Plus/Pro account.
 * Uses a separate data dir (app name "drpk-siwc-poc"), never drpk's real data.
 * Run from the repo root in PowerShell:
 *   corepack yarn install
 *   corepack yarn tsc -p electron/tsconfig.json
 *   corepack yarn electron scripts/siwc-poc.cjs            # signs in in your browser, then runs the checks
 *   corepack yarn electron scripts/siwc-poc.cjs --resume   # after it exits: restores, forces a refresh, infers again
 *   (PowerShell blocks npx.ps1 under the default execution policy; corepack yarn avoids it.)
 * Paste the printed report (it holds no tokens, email or account id) back to Claude.
 */
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS script run by electron */
const path = require("node:path");

const STEPS = {
  storage: "1 secure storage",
  signIn: "2 sign-in",
  grant: "3 inference grant",
  models: "4 model list",
  lesson: "5 streamed lesson",
  format: "6 text.format json_schema",
  refresh: "7 restart + forced refresh + inference",
};

const str = { type: "string" };
const LESSON_SCHEMA = {
  type: "object",
  properties: {
    term: str,
    subtitle: str,
    topics: {
      type: "array",
      minItems: 4,
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          title: str,
          questions: {
            type: "array",
            minItems: 1,
            maxItems: 2,
            items: {
              type: "object",
              properties: {
                prompt: str,
                rubric: { type: "array", minItems: 1, items: str },
                modelAnswer: str,
              },
              required: ["prompt", "rubric", "modelAnswer"],
              additionalProperties: false,
            },
          },
        },
        required: ["title", "questions"],
        additionalProperties: false,
      },
    },
  },
  required: ["term", "subtitle", "topics"],
  additionalProperties: false,
};

const INSTRUCTIONS = [
  'You are an expert interviewer teaching one programming concept a day to a mid-senior engineer whose stack is: TypeScript/JavaScript, React, Node.js.',
  'Pick one concrete term in the area "Concurrency". Do not pick any of the past terms (compare case-insensitively).',
  "Write 4-8 topics, each with 1-2 open questions, and at most 12 questions in total.",
  "Each question has a rubric of the key points a passing answer must cover, and a concise model answer.",
  "Ask for mechanisms and trade-offs, not definitions.",
  "Reply with only a JSON object matching this JSON Schema, no prose, no code fences:" + JSON.stringify(LESSON_SCHEMA),
].join("\n");
const INPUT = "Today's area: Concurrency.\nPast terms: none.";

const isStr = (v) => typeof v === "string" && v.length > 0;

function checkLesson(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, why: "not an object" };
  if (!isStr(obj.term)) return { ok: false, why: "missing term" };
  if (!isStr(obj.subtitle)) return { ok: false, why: "missing subtitle" };
  const topics = obj.topics;
  if (!Array.isArray(topics) || topics.length < 4 || topics.length > 8) return { ok: false, why: "topics must be 4-8" };
  let total = 0;
  for (const t of topics) {
    if (!t || !isStr(t.title)) return { ok: false, why: "topic without title" };
    if (!Array.isArray(t.questions) || t.questions.length < 1 || t.questions.length > 2) {
      return { ok: false, why: "each topic needs 1-2 questions" };
    }
    for (const q of t.questions) {
      if (!q || !isStr(q.prompt) || !isStr(q.modelAnswer)) return { ok: false, why: "question needs prompt and modelAnswer" };
      if (!Array.isArray(q.rubric) || q.rubric.length < 1 || !q.rubric.every(isStr)) return { ok: false, why: "empty rubric" };
    }
    total += t.questions.length;
  }
  if (total > 12) return { ok: false, why: "more than 12 questions" };
  return { ok: true };
}

function sanitize(text) {
  return String(text)
    .replace(/https?:\/\/\S*\?\S*/g, "[redacted]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[redacted]")
    .replace(/(?<![\w.-])[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}(?![\w.-])/g, "[redacted]")
    .replace(/\S{81,}/g, "[redacted]");
}

function formatReport(results) {
  const lines = results.map((r) => `${r.pass ? "PASS" : "FAIL"}  ${r.step}  — ${sanitize(r.detail)}`);
  const ok = results.filter((r) => r.step !== STEPS.format).every((r) => r.pass);
  return ["DRPK-026 SIWC PoC report", ...lines, `RESULT: ${ok ? "PASS" : "FAIL"}`, "(step 6 is informational: decides Phase 2 output mode)"].join("\n");
}

function parseLesson(text) {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return null;
  }
}

async function main() {
  const { app, safeStorage, shell } = require("electron");
  app.setName("drpk-siwc-poc");
  await app.whenReady();
  const resume = process.argv.includes("--resume");
  const { createChatgptStore } = require(path.join(__dirname, "..", "dist-electron", "chatgpt-store.js"));
  const { createChatgptSession } = require(path.join(__dirname, "..", "dist-electron", "chatgpt-session.js"));
  const results = [];
  const record = (step, pass, detail) => results.push({ step, pass, detail });
  const reason = (e) => (e && e.reason ? `${e.reason}${e.code ? ` (${e.code})` : ""}` : "unexpected error"); // never e.message from non-ChatgptError
  const finish = () => {
    console.log(formatReport(results));
    const blocking = results.filter((r) => r.step !== STEPS.format); // format is informational: decides Phase 2 output mode
    app.exit(blocking.every((r) => r.pass) ? 0 : 1);
  };
  const lessonResult = (text) => {
    const lesson = parseLesson(text);
    const chk = lesson ? checkLesson(lesson) : { ok: false, why: "not JSON" };
    return { chk, lesson };
  };

  const available = safeStorage.isEncryptionAvailable();
  record(STEPS.storage, available, available ? "available" : "unavailable");
  if (!available) return finish();

  const store = createChatgptStore(app.getPath("userData"), safeStorage);
  const session = createChatgptSession({
    store,
    fetch,
    openExternal: (u) => shell.openExternal(u),
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });

  try {
    if (resume) {
      await session.restore();
      record(STEPS.signIn, session.status().state === "connected", "restored");
    } else {
      console.log("Opening your browser — sign in and approve drpk…");
      const { done } = await session.signIn();
      await done;
      record(STEPS.signIn, true, "signed in");
    }
  } catch (e) {
    record(STEPS.signIn, false, reason(e));
    return finish();
  }
  const st = session.status();
  if (st.state !== "connected") {
    record(STEPS.signIn, false, `state: ${st.state}`);
    return finish();
  }

  record(STEPS.grant, st.scopes.includes("chatgpt.tokens.use.direct"), `scopes: ${st.scopes.join(" ")}`);

  let model;
  try {
    const ms = await session.refreshModels();
    record(STEPS.models, ms.length > 0, `${ms.length} models; first: ${ms.slice(0, 3).map((m) => m.slug).join(", ")}`);
    if (ms.length === 0) return finish();
    model = ms[0].slug;
  } catch (e) {
    record(STEPS.models, false, reason(e));
    return finish();
  }

  try {
    const { chk, lesson } = lessonResult(await session.respond({ model, instructions: INSTRUCTIONS, input: INPUT }));
    record(STEPS.lesson, chk.ok, chk.ok ? `term length ${lesson.term.length}, ${lesson.topics.length} topics` : chk.why);
  } catch (e) {
    record(STEPS.lesson, false, reason(e));
  }

  if (!resume) {
    try {
      const text = await session.respond({
        model,
        instructions: INSTRUCTIONS,
        input: INPUT,
        format: { type: "json_schema", name: "lesson", strict: false, schema: LESSON_SCHEMA },
      });
      const { chk } = lessonResult(text);
      record(STEPS.format, chk.ok, chk.ok ? "accepted" : `not accepted: ${chk.why}`);
    } catch (e) {
      record(STEPS.format, false, `not accepted: ${reason(e)}`);
    }
  } else {
    try {
      const c = await store.loadCredentials();
      await store.saveCredentials({ ...c, expiresAt: 0 });
      await session.restore();
      const { chk } = lessonResult(await session.respond({ model, instructions: INSTRUCTIONS, input: INPUT }));
      record(STEPS.refresh, chk.ok, chk.ok ? "refreshed then inferred" : chk.why);
    } catch (e) {
      record(STEPS.refresh, false, reason(e));
    }
  }
  finish();
}

if (process.versions.electron) {
  main().catch((e) => {
    console.log(formatReport([{ step: "fatal", pass: false, detail: (e && e.reason) || "unexpected error" }]));
    process.exit(1);
  });
} else {
  module.exports = { STEPS, checkLesson, formatReport, sanitize, parseLesson, LESSON_SCHEMA };
}
