import { ChatgptError } from "./chatgpt-errors";
import type { ChatgptSession, Model, RespondRequest, SessionState } from "./chatgpt-session";

export type BridgeReply =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { reason: string; code?: string } };

export interface PublicStatus {
  state: SessionState["state"];
  email?: string | null;
  models?: Model[];
  reason?: string;
  plan: "chatgpt";
}

const MAX_MODEL = 200;
const MAX_TEXT = 100_000;
const RESPOND_KEYS = ["model", "instructions", "input", "format"];

const publicModels = (models: Model[]): Model[] => models.map((m) => ({ slug: m.slug, displayName: m.displayName }));

/** Allowlist: never scopes, tokens, sub. */
export function toPublicStatus(s: SessionState): PublicStatus {
  if (s.state === "connected") return { state: s.state, email: s.email, models: publicModels(s.models), plan: "chatgpt" };
  if (s.state === "error") return { state: s.state, reason: s.reason, plan: "chatgpt" };
  return { state: s.state, plan: "chatgpt" };
}

function isRespondRequest(a: unknown): a is RespondRequest {
  if (typeof a !== "object" || a === null || Array.isArray(a)) return false;
  const r = a as Record<string, unknown>;
  if (Object.keys(r).some((k) => !RESPOND_KEYS.includes(k))) return false;
  const fmt = r.format;
  return (
    typeof r.model === "string" &&
    r.model.length > 0 &&
    r.model.length <= MAX_MODEL &&
    typeof r.instructions === "string" &&
    r.instructions.length <= MAX_TEXT &&
    typeof r.input === "string" &&
    r.input.length <= MAX_TEXT &&
    (fmt === undefined || (typeof fmt === "object" && fmt !== null && !Array.isArray(fmt)))
  );
}

/** null when msg is not an object with a string id and string op. */
export async function handleBridgeMessage(session: ChatgptSession, msg: unknown): Promise<BridgeReply | null> {
  if (typeof msg !== "object" || msg === null) return null;
  const { id, op, args } = msg as { id?: unknown; op?: unknown; args?: unknown };
  if (typeof id !== "string" || typeof op !== "string") return null;
  try {
    switch (op) {
      case "status":
        return { id, ok: true, result: toPublicStatus(session.status()) };
      case "signIn": {
        const { done } = await session.signIn();
        done.catch(() => {});
        return { id, ok: true, result: {} };
      }
      case "cancelSignIn":
        session.cancelSignIn();
        return { id, ok: true, result: {} };
      case "signOut":
        return { id, ok: true, result: await session.signOut() };
      case "refreshModels":
        return { id, ok: true, result: publicModels(await session.refreshModels()) };
      case "respond":
        if (!isRespondRequest(args)) return { id, ok: false, error: { reason: "rejected" } };
        return { id, ok: true, result: await session.respond(args) };
      default:
        return { id, ok: false, error: { reason: "rejected" } };
    }
  } catch (e) {
    if (e instanceof ChatgptError) {
      return { id, ok: false, error: e.code === undefined ? { reason: e.reason } : { reason: e.reason, code: e.code } };
    }
    return { id, ok: false, error: { reason: "unavailable" } };
  }
}
