import {
  API_BASE,
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  hasInferenceGrant,
  randomToken,
  refreshTokens,
  revokeToken,
  SIGN_IN_TIMEOUT_MS,
  startCallbackServer,
  verifyIdToken,
} from "./chatgpt-auth";
import { ChatgptError, type ChatgptFailure, failureFor, isRetryable } from "./chatgpt-errors";
import type { ChatgptStore, Credentials } from "./chatgpt-store";
import { readResponseStream } from "./chatgpt-stream";

export interface Model { slug: string; displayName: string }
export type SessionState =
  | { state: "signed_out" }
  | { state: "waiting" }
  | { state: "connected"; email: string | null; scopes: string[]; models: Model[] }
  | { state: "reauth" }
  | { state: "error"; reason: ChatgptFailure };
export interface RespondRequest { model: string; instructions: string; input: string; format?: Record<string, unknown> }
export interface SessionDeps {
  store: ChatgptStore;
  fetch: typeof fetch;
  openExternal(url: string): Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
}
export interface ChatgptSession {
  status(): SessionState;
  restore(): Promise<void>;
  signIn(): Promise<{ done: Promise<void> }>;
  cancelSignIn(): void;
  signOut(): Promise<{ revokeConfirmed: boolean }>;
  refreshModels(): Promise<Model[]>;
  respond(req: RespondRequest): Promise<string>;
}

export const RESPOND_DEADLINE_MS = 180_000;
const REFRESH_MARGIN_MS = 60_000;
const BACKOFF_MS = [2000, 6000]; // 503 retries; max 2
const REVOKE_TRIES = 3;

async function errorCode(res: Response): Promise<string | undefined> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
  const code = body?.error?.code;
  return typeof code === "string" ? code : undefined;
}

export function createChatgptSession(deps: SessionDeps): ChatgptSession {
  const { store } = deps;
  let state: SessionState = { state: "signed_out" };
  let creds: Credentials | null = null;
  let models: Model[] = [];
  let pending: AbortController | null = null; // live sign-in
  let refreshing: Promise<string> | null = null; // single flight
  let epoch = 0; // bumped whenever credentials are replaced or cleared; a stale refresh must not adopt its tokens

  function connected(): void {
    if (!creds) return;
    state = { state: "connected", email: creds.email, scopes: [...creds.scopes], models: [...models] };
  }

  function toCredentials(
    base: Pick<Credentials, "email" | "subject" | "clientId">,
    t: { access_token: string; refresh_token: string; id_token: string; expires_in: number; scope: string },
  ): Credentials {
    return {
      ...base,
      idToken: t.id_token,
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: deps.now() + t.expires_in * 1000,
      scopes: t.scope.split(/\s+/).filter(Boolean),
      savedAt: new Date(deps.now()).toISOString(),
    };
  }

  async function restore(): Promise<void> {
    creds = await store.loadCredentials();
    if (creds) connected();
    else state = { state: "signed_out" };
  }

  async function signIn(): Promise<{ done: Promise<void> }> {
    if (pending) throw new ChatgptError("busy");
    const ac = new AbortController();
    pending = ac;
    let started: Awaited<ReturnType<typeof startCallbackServer>>;
    let client: Awaited<ReturnType<ChatgptStore["getClient"]>>;
    const stateToken = randomToken();
    const nonce = randomToken();
    const pkce = createPkce();
    try {
      client = await store.getClient();
      started = await startCallbackServer({
        state: stateToken,
        expectedClientId: client.clientId,
        timeoutMs: SIGN_IN_TIMEOUT_MS,
        signal: ac.signal,
      });
    } catch (e) {
      pending = null;
      throw e;
    }
    const hint = client.clientId !== null ? creds?.idToken : undefined;
    const { redirectUri, result } = started;
    state = { state: "waiting" };

    const done = (async (): Promise<void> => {
      try {
        const cb = await result;
        if (client.clientId === null) await store.setClientId(cb.clientId);
        const tokens = await exchangeCode(deps.fetch, {
          clientId: cb.clientId,
          code: cb.code,
          verifier: pkce.verifier,
          redirectUri,
        });
        const claims = await verifyIdToken(deps.fetch, tokens.id_token, {
          clientId: cb.clientId,
          nonce,
          now: deps.now(),
        });
        if (!hasInferenceGrant(tokens.scope)) throw new ChatgptError("chatgpt_ineligible");
        const next = toCredentials({ email: claims.email, subject: claims.sub, clientId: cb.clientId }, tokens);
        await store.saveCredentials(next);
        epoch++;
        creds = next;
        models = [];
        connected();
        try {
          await refreshModels();
        } catch {
          // stays connected; models empty
        }
      } catch (e) {
        const why = e instanceof ChatgptError ? e.reason : "unavailable";
        if (why === "cancelled") {
          if (creds) connected();
          else state = { state: "signed_out" };
        } else {
          state = { state: "error", reason: why };
        }
        throw e;
      } finally {
        pending = null;
      }
    })();
    done.catch(() => {}); // marked handled; the caller still gets the rejection

    try {
      await deps.openExternal(
        buildAuthorizeUrl({
          clientId: client.clientId,
          hostId: client.hostId,
          redirectUri,
          state: stateToken,
          nonce,
          challenge: pkce.challenge,
          idTokenHint: hint,
        }),
      );
    } catch {
      ac.abort();
      throw new ChatgptError("unavailable");
    }
    return { done };
  }

  function cancelSignIn(): void {
    pending?.abort();
  }

  async function getAccessToken(force = false): Promise<string> {
    if (!creds) throw new ChatgptError("chatgpt_login");
    if (!force && creds.expiresAt - deps.now() >= REFRESH_MARGIN_MS) return creds.accessToken;
    const current = creds;
    const startEpoch = epoch;
    refreshing ??= (async (): Promise<string> => {
      let tokens;
      try {
        tokens = await refreshTokens(deps.fetch, { clientId: current.clientId, refreshToken: current.refreshToken });
      } catch (e) {
        if (epoch !== startEpoch) throw new ChatgptError("chatgpt_login");
        if (e instanceof ChatgptError && e.reason === "chatgpt_login") {
          epoch++;
          await store.clearCredentials();
          creds = null;
          models = [];
          state = { state: "reauth" };
        }
        throw e;
      }
      if (epoch !== startEpoch) throw new ChatgptError("chatgpt_login"); // signed out or replaced meanwhile
      const next = toCredentials(current, tokens);
      await store.saveCredentials(next); // saved BEFORE use
      creds = next;
      return next.accessToken;
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function refreshModels(): Promise<Model[]> {
    const token = await getAccessToken();
    let res: Response;
    try {
      res = await deps.fetch(`${API_BASE}/models`, { headers: { authorization: `Bearer ${token}` } });
    } catch (cause) {
      throw new ChatgptError("unavailable", { cause });
    }
    if (!res.ok) {
      const code = await errorCode(res);
      throw new ChatgptError(failureFor(code, res.status), { code });
    }
    const body = (await res.json().catch(() => null)) as { models?: unknown } | null;
    const list = Array.isArray(body?.models) ? (body.models as Array<Record<string, unknown>>) : [];
    models = list.flatMap((m) =>
      m && m.visibility === "list" && typeof m.slug === "string" && typeof m.display_name === "string"
        ? [{ slug: m.slug, displayName: m.display_name }]
        : [],
    );
    if (state.state === "connected") connected();
    return [...models];
  }

  async function respond(req: RespondRequest): Promise<string> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), RESPOND_DEADLINE_MS); // one deadline for every attempt
    const body = JSON.stringify({
      model: req.model,
      instructions: req.instructions,
      input: [{ role: "user", content: req.input }],
      store: false,
      stream: true,
      ...(req.format ? { text: { format: req.format } } : {}),
    });
    let forced = false;
    let retries = 0;
    try {
      for (;;) {
        const token = await getAccessToken(forced);
        const res = await deps.fetch(`${API_BASE}/responses`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "text/event-stream" },
          body,
          signal: ac.signal,
        });
        if (res.status === 401 && !forced) {
          forced = true;
          continue;
        }
        if (!res.ok) {
          const code = await errorCode(res);
          if (isRetryable(res.status) && retries < BACKOFF_MS.length) {
            await deps.sleep(BACKOFF_MS[retries++]);
            continue;
          }
          throw new ChatgptError(failureFor(code, res.status), { code });
        }
        if (!res.body) throw new ChatgptError("unavailable");
        return await readResponseStream(res.body);
      }
    } catch (e) {
      if (e instanceof ChatgptError && !ac.signal.aborted) throw e;
      if (ac.signal.aborted) throw new ChatgptError("unavailable", { code: "timeout" });
      if (e instanceof TypeError) throw new ChatgptError("unavailable", { cause: e });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function signOut(): Promise<{ revokeConfirmed: boolean }> {
    pending?.abort();
    epoch++;
    let confirmed = creds === null;
    for (let i = 0; i < REVOKE_TRIES && !confirmed && creds; i++) {
      confirmed = await revokeToken(deps.fetch, { clientId: creds.clientId, refreshToken: creds.refreshToken });
      if (!confirmed && i < REVOKE_TRIES - 1) await deps.sleep(1000 * 2 ** i);
    }
    await store.clearCredentials();
    creds = null;
    models = [];
    state = { state: "signed_out" };
    return { revokeConfirmed: confirmed };
  }

  return { status: () => structuredClone(state), restore, signIn, cancelSignIn, signOut, refreshModels, respond };
}
