"use client";

import { useCallback, useEffect, useState } from "react";

interface ModelOption {
  slug: string;
  displayName: string;
}
type Chatgpt =
  | { state: "loading" }
  | { state: "signed_out" | "waiting" | "reauth" | "unavailable"; reason?: string }
  | { state: "connected"; email: string | null; models: ModelOption[] }
  | { state: "error"; reason: string };
type Test = { kind: "idle" } | { kind: "testing" } | { kind: "ok"; ms: number } | { kind: "error"; message: string };

const POLL_MS = 1500;
const OFFLINE = "Couldn't reach drpk — try again.";
const BUTTON = "border border-control-line bg-active text-ink rounded-md px-3.5 py-2 text-[13px] font-medium";
const INPUT = "rounded-md border border-field-line bg-panel text-ink px-2.5 py-[7px] font-mono [color-scheme:dark]";
const REVOKE_WARNING =
  "Signed out on this computer. OpenAI didn't confirm the revoke — you can remove drpk in your ChatGPT settings.";
const LINES: Record<string, string> = {
  reauth: "Your ChatGPT session expired — sign in again.",
  cancelled: "Sign-in was cancelled.",
  chatgpt_ineligible: "This ChatGPT account can't use its plan in apps — Plus or Pro is required.",
  storage_unavailable: "Secure storage isn't available on this computer, so drpk can't keep you signed in.",
  chatgpt_login: "Sign in again to keep using ChatGPT.",
  offline: OFFLINE,
};

function failureLine(reason: string): React.ReactNode {
  if (reason === "chatgpt_limit") {
    return (
      <>
        <div className="font-medium">Usage limit reached</div>
        <div>Review your plan or this app&apos;s limit in ChatGPT settings.</div>
      </>
    );
  }
  return LINES[reason] ?? "Couldn't sign in — try again.";
}

function toModels(value: unknown): ModelOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((m: { slug?: unknown; displayName?: unknown }) =>
    typeof m?.slug === "string" && typeof m.displayName === "string" ? [{ slug: m.slug, displayName: m.displayName }] : [],
  );
}

export default function ChatgptPanel({
  model,
  onModel,
}: {
  model: string | null;
  onModel: (slug: string) => void;
}): React.JSX.Element {
  const [chatgpt, setChatgpt] = useState<Chatgpt>({ state: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  const [test, setTest] = useState<Test>({ kind: "idle" });
  const [catalog, setCatalog] = useState<"idle" | "loading" | "done" | "error">("idle");

  const load = useCallback(async (quiet: boolean): Promise<void> => {
    try {
      const res = await fetch("/api/chatgpt");
      if (!res.ok) throw new Error(String(res.status));
      const b = (await res.json()) as { state?: string; email?: string | null; models?: unknown; reason?: string };
      if (b.state === "connected") {
        setChatgpt({ state: "connected", email: typeof b.email === "string" ? b.email : null, models: toModels(b.models) });
      } else if (b.state === "signed_out" || b.state === "waiting" || b.state === "reauth" || b.state === "unavailable") {
        setChatgpt({ state: b.state, reason: b.reason });
      } else {
        setChatgpt({ state: "error", reason: typeof b.reason === "string" ? b.reason : "unavailable" });
      }
    } catch {
      if (!quiet) setChatgpt({ state: "error", reason: "offline" });
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(false), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const loadCatalog = useCallback(async (): Promise<void> => {
    setCatalog("loading");
    try {
      const res = await fetch("/api/chatgpt/models", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const models = toModels(((await res.json()) as { models?: unknown }).models);
      setChatgpt((c) => (c.state === "connected" ? { ...c, models } : c));
      setCatalog("done");
    } catch {
      setCatalog("error");
    }
  }, []);

  const needsCatalog = chatgpt.state === "connected" && chatgpt.models.length === 0 && catalog === "idle";
  useEffect(() => {
    if (!needsCatalog) return;
    const timer = setTimeout(() => void loadCatalog(), 0);
    return () => clearTimeout(timer);
  }, [needsCatalog, loadCatalog]);

  const waiting = chatgpt.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  async function post(path: string): Promise<Response | null> {
    try {
      return await fetch(`/api/chatgpt/${path}`, { method: "POST" });
    } catch {
      setChatgpt({ state: "error", reason: "offline" });
      return null;
    }
  }

  async function signIn(): Promise<void> {
    setNotice(null);
    const res = await post("sign-in");
    if (!res) return;
    if (res.status === 202 || res.status === 409) {
      setChatgpt({ state: "waiting" });
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    setChatgpt({ state: "error", reason: body?.error?.code ?? "unavailable" });
  }

  async function cancel(): Promise<void> {
    if (await post("cancel")) await load(false);
  }

  async function disconnect(): Promise<void> {
    setNotice(null);
    setTest({ kind: "idle" });
    setCatalog("idle");
    const res = await post("sign-out");
    if (!res) return;
    const body = (await res.json().catch(() => null)) as { revokeConfirmed?: boolean } | null;
    await load(false);
    if (res.ok && body?.revokeConfirmed === false) setNotice(REVOKE_WARNING);
  }

  async function testConnection(): Promise<void> {
    setTest({ kind: "testing" });
    const started = performance.now();
    try {
      const res = await fetch("/api/chatgpt/test", { method: "POST" });
      if (res.ok) {
        setTest({ kind: "ok", ms: performance.now() - started });
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setTest({ kind: "error", message: body?.error?.message ?? OFFLINE });
    } catch {
      setTest({ kind: "error", message: OFFLINE });
    }
  }

  if (chatgpt.state === "loading") return <div className="py-[18px] text-[13px] text-ink-soft">Loading…</div>;

  if (chatgpt.state === "unavailable" && chatgpt.reason === "desktop_only") {
    return (
      <div role="alert" className="py-[18px] text-[13px] text-fail">
        ChatGPT sign-in works only in the desktop app.
      </div>
    );
  }

  if (chatgpt.state === "waiting") {
    return (
      <div className="flex items-center gap-3 py-[18px]">
        <span className="flex-1 text-[13px] text-ink-soft">Finish signing in in your browser…</span>
        <button type="button" onClick={() => void cancel()} className={BUTTON}>
          Cancel
        </button>
      </div>
    );
  }

  if (chatgpt.state === "connected") {
    const options = model && !chatgpt.models.some((m) => m.slug === model) ? [{ slug: model, displayName: model }, ...chatgpt.models] : chatgpt.models;
    return (
      <div className="border-b border-hover py-[18px]">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-ink-soft">
          {chatgpt.email && <span className="text-ink">{chatgpt.email}</span>}
          <span>Using ChatGPT plan</span>
          <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer" className="underline">
            Manage usage
          </a>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            aria-label="ChatGPT model"
            value={model ?? options[0]?.slug ?? ""}
            onChange={(e) => onModel(e.target.value)}
            className={INPUT}
          >
            {options.map((m) => (
              <option key={m.slug} value={m.slug}>
                {m.displayName}
              </option>
            ))}
          </select>
          <button type="button" disabled={test.kind === "testing"} onClick={() => void testConnection()} className={BUTTON}>
            Test connection
          </button>
          <button type="button" onClick={() => void disconnect()} className={BUTTON}>
            Disconnect
          </button>
        </div>
        {catalog === "error" && (
          <div className="mt-2.5 flex items-center gap-2 text-[13.5px] text-fail">
            <span>Couldn&apos;t load ChatGPT models.</span>
            <button type="button" onClick={() => void loadCatalog()} className={BUTTON}>
              Retry
            </button>
          </div>
        )}
        <div aria-live="polite">
          {test.kind === "testing" && <div className="mt-2.5 text-[13.5px] text-ink-soft">Testing…</div>}
          {test.kind === "ok" && (
            <div className="mt-2.5 text-[13.5px] text-pass">✓ Connected — checked in {(test.ms / 1000).toFixed(1)} s</div>
          )}
          {test.kind === "error" && <div className="mt-2.5 text-[13.5px] text-fail">{test.message}</div>}
        </div>
      </div>
    );
  }

  const reason = chatgpt.state === "reauth" ? "reauth" : (chatgpt.reason ?? null);
  return (
    <div className="border-b border-hover py-[18px]">
      <p className="text-[13px] text-ink-soft">
        Use your own eligible ChatGPT Plus or Pro plan. No OpenAI API key. Usage counts toward your plan&apos;s limits.
      </p>
      <button type="button" onClick={() => void signIn()} className={`${BUTTON} mt-3`}>
        Continue with ChatGPT
      </button>
      {reason && (
        <div role="alert" className="mt-2.5 text-[13.5px] text-fail">
          {failureLine(reason)}
        </div>
      )}
      {notice && <div className="mt-2.5 text-[13px] text-ink-soft">{notice}</div>}
    </div>
  );
}
