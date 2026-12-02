"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AREA_IDS, AREAS, customAreaError } from "@/lib/domain/areas";
import { PROVIDERS, type ProviderId, type PublicSettings } from "@/lib/domain/settings";
import type { Level } from "@/lib/domain/types";
import ChatgptPanel from "./ChatgptPanel";

type Patch = Partial<Omit<PublicSettings, "hasApiKey">> | { apiKey: string | null };
type KeyTest =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok"; ms: number }
  | { kind: "error"; message: string };
type SignIn = { kind: "idle" } | { kind: "waiting" } | { kind: "ok" } | { kind: "error"; message: string };

const LEVELS: Level[] = ["mid", "mid-senior", "senior"];
const PROVIDER_LABELS: Record<ProviderId, string> = {
  demo: "Demo",
  anthropic: "Anthropic API key",
  "claude-code": "Claude Code",
  chatgpt: "ChatGPT Subscription",
};
const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KEY_ERRORS: Record<string, string> = {
  invalid_key: "Key rejected. Check it was copied in full.",
  provider_rejected: "The model was rejected — pick another model.",
  no_key: "Add an API key first.",
};

const INPUT =
  "rounded-md border border-field-line bg-panel text-ink px-2.5 py-[7px] font-mono [color-scheme:dark]";
const BUTTON =
  "border border-control-line bg-active text-ink rounded-md px-3.5 py-2 text-[13px] font-medium";

function Section({ title }: { title: string }): React.JSX.Element {
  return (
    <h2 className="mt-9 border-b border-line pb-2 text-xs tracking-[.08em] text-ink-faint uppercase first:mt-0">
      {title}
    </h2>
  );
}

function Row({
  title,
  help,
  children,
  stacked = false,
}: {
  title: string;
  help: string;
  children: React.ReactNode;
  stacked?: boolean;
}): React.JSX.Element {
  return (
    <div
      className={`border-b border-hover py-[18px] ${stacked ? "" : "flex items-center gap-6"}`}
    >
      <div className="flex-1">
        <div className="text-[15px] text-ink-strong">{title}</div>
        <div className="mt-[3px] text-[13px] text-ink-soft">{help}</div>
      </div>
      {children}
    </div>
  );
}

export default function SettingsView({ initial }: { initial: PublicSettings }): React.JSX.Element {
  const router = useRouter();
  const [draft, setDraft] = useState<PublicSettings>(initial);
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");
  const [newTag, setNewTag] = useState("");
  const [newArea, setNewArea] = useState("");
  const [areaError, setAreaError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [keyTest, setKeyTest] = useState<KeyTest>({ kind: "idle" });
  const [signIn, setSignIn] = useState<SignIn>({ kind: "idle" });
  const signInAttempt = useRef(0);
  const savedRef = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const generation = useRef(0);

  function save(patch: Patch): Promise<boolean> {
    if (!("apiKey" in patch)) setDraft((d) => ({ ...d, ...patch }));
    const enqueuedIn = generation.current;
    pending.current++;
    const run = queue.current.then(async (): Promise<boolean> => {
      try {
        if (generation.current !== enqueuedIn) return false;
        const res = await fetch("/api/settings", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as PublicSettings;
        savedRef.current = next;
        if (pending.current === 1) setDraft(next);
        setStatus("saved");
        if ("apiKey" in patch) setKeyTest({ kind: "idle" });
        router.refresh();
        return true;
      } catch {
        generation.current++;
        setDraft(savedRef.current);
        setStatus("error");
        return false;
      } finally {
        pending.current--;
      }
    });
    queue.current = run.then(() => undefined);
    return run;
  }

  function addTag(): void {
    const tag = newTag.trim();
    setNewTag("");
    if (!tag || tag.length > 40) return;
    if (draft.stackProfile.some((t) => t.toLowerCase() === tag.toLowerCase())) return;
    save({ stackProfile: [...draft.stackProfile, tag] });
  }

  function addArea(): void {
    const name = newArea.trim();
    const message = customAreaError(name, draft.customAreas);
    if (message) {
      setAreaError(message);
      return;
    }
    setNewArea("");
    setAreaError(null);
    save({ customAreas: [...draft.customAreas, name], areas: [...draft.areas, name] });
  }

  function removeArea(name: string): void {
    if (lastArea === name) return;
    save({
      customAreas: draft.customAreas.filter((a) => a !== name),
      areas: draft.areas.filter((a) => a !== name),
    });
  }

  function toggleArea(id: string): void {
    const on = draft.areas.includes(id);
    if (on && draft.areas.length === 1) return;
    save({
      areas: [...AREA_IDS, ...draft.customAreas].filter((a) => (a === id ? !on : draft.areas.includes(a))),
    });
  }

  function saveKey(): void {
    const apiKey = keyInput.trim();
    void save({ apiKey }).then((saved) => {
      if (saved) setKeyInput((k) => (k.trim() === apiKey ? "" : k));
    });
  }

  async function testKey(): Promise<void> {
    setKeyTest({ kind: "testing" });
    const started = performance.now();
    try {
      const res = await fetch("/api/settings/test-key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(keyInput.trim() ? { apiKey: keyInput.trim() } : {}),
      });
      if (res.ok) {
        setKeyTest({ kind: "ok", ms: performance.now() - started });
        return;
      }
      const body = (await res.json()) as { error?: { code?: string; message?: string } };
      const code = body.error?.code ?? "";
      setKeyTest({
        kind: "error",
        message: KEY_ERRORS[code] ?? body.error?.message ?? "Couldn't reach drpk — try again.",
      });
    } catch {
      setKeyTest({ kind: "error", message: "Couldn't reach drpk — try again." });
    }
  }

  async function signInClaude(): Promise<void> {
    const id = ++signInAttempt.current;
    setSignIn({ kind: "waiting" });
    try {
      const res = await fetch("/api/claude-code/sign-in", { method: "POST" });
      if (id !== signInAttempt.current) return;
      if (res.ok) {
        setSignIn({ kind: "ok" });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (id !== signInAttempt.current) return;
      setSignIn({ kind: "error", message: body.error?.message ?? "Sign-in didn't finish — try again." });
    } catch {
      if (id === signInAttempt.current) setSignIn({ kind: "error", message: "Couldn't reach drpk — try again." });
    }
  }

  const models = MODELS.includes(draft.model) ? MODELS : [...MODELS, draft.model];
  const lastArea = draft.areas.length === 1 ? draft.areas[0] : null;

  return (
    <div className="@container mx-auto max-w-[760px] px-10 pt-12 pb-[100px]">
      <h1 className="text-[32px] font-semibold tracking-[-0.01em] text-ink-bright">Settings</h1>
      <p aria-live="polite" className={`mt-2 mb-5 min-h-5 text-[13px] ${status === "error" ? "text-fail" : "text-ink-soft"}`}>
        {status === "saved" && "Saved"}
        {status === "error" && "Couldn't save — your change was undone."}
      </p>

      <Section title="Daily word" />
      <Row title="Notify time" help="A Windows notification announces the new word.">
        <input
          type="time"
          aria-label="Notify time"
          value={draft.notifyTime}
          onChange={(e) => setDraft((d) => ({ ...d, notifyTime: e.target.value }))}
          onBlur={(e) => {
            const value = e.target.value;
            if (!TIME.test(value)) {
              setDraft((d) => ({ ...d, notifyTime: savedRef.current.notifyTime }));
            } else if (value !== savedRef.current.notifyTime) {
              void save({ notifyTime: value });
            }
          }}
          className={INPUT}
        />
      </Row>
      <Row title="Level" help="How deep the terms and questions go.">
        <div role="group" aria-label="Level" className="flex gap-[3px] rounded-[7px] border border-line bg-panel p-[3px]">
          {LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={draft.level === l}
              onClick={() => {
                if (draft.level !== l) save({ level: l });
              }}
              className={`rounded-[5px] px-3 py-[5px] text-[13px] ${
                draft.level === l ? "bg-control-line text-ink-strong" : "text-ink-soft"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </Row>
      <Row title="Areas" help="Words are drawn from these." stacked>
        <div className="mt-1 font-mono text-xs text-ink-faint">{draft.areas.length} of {AREAS.length + draft.customAreas.length}</div>
        <div className="mt-3.5 grid grid-cols-1 gap-x-5 gap-y-1 @xl:grid-cols-2">
          {AREAS.map((a) => (
            <label key={a.id} className="flex items-center gap-2.5 rounded-[5px] px-1.5 py-1.5 text-sm text-ink hover:bg-hover">
              <input
                type="checkbox"
                className="accent-accent"
                checked={draft.areas.includes(a.id)}
                disabled={lastArea === a.id}
                aria-describedby={lastArea === a.id ? "last-area-hint" : undefined}
                onChange={() => toggleArea(a.id)}
              />
              {a.label}
            </label>
          ))}
          {draft.customAreas.map((name) => (
            <div key={name} className="flex items-center rounded-[5px] hover:bg-hover">
              <label className="flex min-w-0 flex-1 items-center gap-2.5 px-1.5 py-1.5 text-sm text-ink">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={draft.areas.includes(name)}
                  disabled={lastArea === name}
                  aria-describedby={lastArea === name ? "last-area-hint" : undefined}
                  onChange={() => toggleArea(name)}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
              </label>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={lastArea === name}
                onClick={() => removeArea(name)}
                className="ml-auto mr-1.5 size-4 shrink-0 rounded-full text-[10px] text-ink-soft hover:bg-control-line hover:text-ink-bright disabled:opacity-40"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <input
            aria-label="New area"
            placeholder="New area…"
            value={newArea}
            onChange={(e) => {
              setNewArea(e.target.value);
              setAreaError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addArea();
              }
            }}
            aria-invalid={areaError !== null}
            aria-describedby={areaError ? "area-error" : undefined}
            className={`${INPUT} min-w-0 flex-1 font-sans text-sm`}
          />
          <button type="button" onClick={addArea} className={BUTTON}>
            Add area
          </button>
        </div>
        {areaError && (
          <div id="area-error" role="alert" className="mt-2 text-[13px] text-fail">
            {areaError}
          </div>
        )}
        {lastArea && <div id="last-area-hint" className="mt-2 text-[13px] text-ink-soft">At least one area stays on.</div>}
      </Row>
      <Row title="Stack" help="Examples and questions lean on these." stacked>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {draft.stackProfile.map((tag) => (
            <span key={tag} className="flex items-center gap-1.5 rounded-full bg-active py-1 pr-1.5 pl-2.5 text-[13px] text-ink-body">
              {tag}
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                onClick={() => save({ stackProfile: draft.stackProfile.filter((t) => t !== tag) })}
                className="size-4 rounded-full text-[10px] text-ink-soft hover:bg-control-line hover:text-ink-bright"
              >
                ✕
              </button>
            </span>
          ))}
          <input
            value={newTag}
            placeholder="Add… ⏎"
            maxLength={40}
            aria-label="Add stack tag"
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTag();
              }
            }}
            className="w-[90px] rounded-full border border-dashed border-control-line bg-transparent px-2.5 py-1 text-[13px] text-ink"
          />
        </div>
      </Row>

      <Section title="AI grading" />
      <Row title="Provider" help="Where words and grades come from." stacked>
        <div role="group" aria-label="Provider" className="mt-3 flex flex-wrap gap-[3px] rounded-[7px] border border-line bg-panel p-[3px]">
          {PROVIDERS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={draft.provider === p}
              onClick={() => {
                if (draft.provider !== p) save({ provider: p });
              }}
              className={`rounded-[5px] px-3 py-[5px] text-[13px] ${
                draft.provider === p ? "bg-control-line text-ink-strong" : "text-ink-soft"
              }`}
            >
              {PROVIDER_LABELS[p]}
            </button>
          ))}
        </div>
      </Row>
      {draft.provider === "demo" && <p className="py-[18px] text-[13px] text-ink-soft">Sample words, no AI.</p>}
      {draft.provider === "claude-code" && (
        <Row title="Claude account" help="Uses your local Claude Code login." stacked>
          <button type="button" onClick={() => void signInClaude()} className={`${BUTTON} mt-3`}>
            {signIn.kind === "waiting" ? "Restart sign-in" : "Sign in with Claude"}
          </button>
          <div aria-live="polite">
            {signIn.kind === "waiting" && (
              <div className="mt-2.5 text-[13.5px] text-ink-soft">Finish signing in in your browser…</div>
            )}
            {signIn.kind === "ok" && <div className="mt-2.5 text-[13.5px] text-pass">✓ Signed in to Claude</div>}
            {signIn.kind === "error" && <div className="mt-2.5 text-[13.5px] text-fail">{signIn.message}</div>}
          </div>
        </Row>
      )}
      {draft.provider === "anthropic" && (
        <>
      <Row title="API key" help="Stored locally on this computer." stacked>
        <div className="mt-2 text-[13px] text-ink-soft">
          {draft.hasApiKey ? "A key is saved." : "No key — the app runs in demo mode."}
        </div>
        <div className="mt-3 flex gap-2">
          <input
            type="password"
            aria-label="API key"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-…"
            value={keyInput}
            onChange={(e) => {
              setKeyInput(e.target.value);
              setKeyTest({ kind: "idle" });
            }}
            className={`${INPUT} min-w-0 flex-1`}
          />
          {keyInput.trim() && (
            <button type="button" onClick={saveKey} className={BUTTON}>
              Save key
            </button>
          )}
          <button
            type="button"
            disabled={keyTest.kind === "testing"}
            onClick={() => void testKey()}
            className={BUTTON}
          >
            Test key
          </button>
          {draft.hasApiKey && (
            <button type="button" onClick={() => save({ apiKey: null })} className={BUTTON}>
              Remove key
            </button>
          )}
        </div>
        <div aria-live="polite">
        {keyTest.kind === "testing" && <div className="mt-2.5 text-[13.5px] text-ink-soft">Testing…</div>}
        {keyTest.kind === "ok" && (
          <div className="mt-2.5 text-[13.5px] text-pass">
            ✓ Key works — checked in {(keyTest.ms / 1000).toFixed(1)} s
          </div>
        )}
        {keyTest.kind === "error" && <div className="mt-2.5 text-[13.5px] text-fail">{keyTest.message}</div>}
        </div>
      </Row>
        </>
      )}
      {(draft.provider === "anthropic" || draft.provider === "claude-code") && (
        <>
      <Row title="Model" help="Used for generating words and grading.">
        <select
          aria-label="Model"
          value={draft.model}
          onChange={(e) => {
            setKeyTest({ kind: "idle" });
            void save({ model: e.target.value });
          }}
          className={INPUT}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </Row>

        </>
      )}
      {draft.provider === "chatgpt" && (
        <ChatgptPanel model={draft.chatgptModel} onModel={(slug) => void save({ chatgptModel: slug })} />
      )}

      <Section title="App" />
      <Row title="Launch at login" help="Starts quietly in the system tray.">
        <button
          type="button"
          role="switch"
          aria-checked={draft.launchAtLogin}
          aria-label="Launch at login"
          onClick={() => save({ launchAtLogin: !draft.launchAtLogin })}
          className={`relative h-5 w-9 rounded-full ${draft.launchAtLogin ? "bg-accent" : "bg-control-line"}`}
        >
          <span
            className={`absolute top-0.5 size-4 rounded-full bg-ink-bright ${draft.launchAtLogin ? "left-[18px]" : "left-0.5"}`}
          />
        </button>
      </Row>
    </div>
  );
}
