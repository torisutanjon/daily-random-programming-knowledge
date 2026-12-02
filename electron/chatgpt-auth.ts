import crypto from "node:crypto";
import http from "node:http";
import { ChatgptError } from "./chatgpt-errors";

export const AUTH_BASE = "https://auth.openai.com";
export const API_BASE = "https://api.openai.com/v1";
export const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
export const AGENT_NAME = "drpk";
export const SIGN_IN_TIMEOUT_MS = 300_000;
const CALLBACK_PATH = "/auth/callback";
const TOKEN_URL = `${AUTH_BASE}/api/accounts/oauth/token`;
const REVOKE_URL = `${AUTH_BASE}/api/accounts/oauth/revoke`;
const JWKS_URL = `${AUTH_BASE}/.well-known/jwks.json`;
const TERMINAL_REFRESH = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  id_token: string;
  expires_in: number;
  scope: string;
}
export interface CallbackResult {
  code: string;
  clientId: string;
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomToken();
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

export function buildAuthorizeUrl(p: {
  clientId: string | null;
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
  idTokenHint?: string;
}): string {
  const url = new URL(`${AUTH_BASE}/api/accounts/authorize`);
  const q = url.searchParams;
  q.set("client_id", p.clientId ?? "dynamic_agent_client");
  if (p.clientId === null) q.set("agent_name_hint", AGENT_NAME);
  if (p.clientId !== null && p.idTokenHint) q.set("id_token_hint", p.idTokenHint);
  q.set("ext_agent_host_id", p.hostId);
  q.set("response_type", "code");
  q.set("redirect_uri", p.redirectUri);
  q.set("scope", SCOPES);
  q.set("resource", API_BASE);
  q.set("state", p.state);
  q.set("nonce", p.nonce);
  q.set("code_challenge_method", "S256");
  q.set("code_challenge", p.challenge);
  return url.toString();
}

export function startCallbackServer(p: {
  state: string;
  expectedClientId: string | null;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<{ redirectUri: string; result: Promise<CallbackResult> }> {
  let settled = false;
  let resolveResult!: (r: CallbackResult) => void;
  let rejectResult!: (e: ChatgptError) => void;
  const result = new Promise<CallbackResult>((res, rej) => {
    resolveResult = res;
    rejectResult = rej;
  });
  result.catch(() => {}); // handled: an abort can reject it before the caller attaches
  const server = http.createServer();
  const closeServer = (): void => {
    server.close();
    server.closeAllConnections();
  };
  const onAbort = (): void => finish({ error: new ChatgptError("cancelled") });
  const timer = setTimeout(() => finish({ error: new ChatgptError("cancelled") }), p.timeoutMs);

  // Settles once; with a response in flight, the socket closes only after it is flushed.
  function finish(outcome: { value: CallbackResult } | { error: ChatgptError }, res?: http.ServerResponse): void {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    p.signal.removeEventListener("abort", onAbort);
    if ("value" in outcome) resolveResult(outcome.value);
    else rejectResult(outcome.error);
    if (res) res.once("finish", closeServer);
    else closeServer();
  }

  const reply = (res: http.ServerResponse, status: number, text: string): void => {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "close",
    });
    res.end(text);
  };

  server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || url.pathname !== CALLBACK_PATH) return reply(res, 404, "Not found");
    if (settled) return reply(res, 400, "already used");
    const q = url.searchParams;
    const fail = (): void => {
      reply(res, 400, "Sign-in failed. You can close this tab.");
      finish({ error: new ChatgptError("rejected") }, res);
    };
    if (q.get("state") !== p.state) return fail();
    const err = q.get("error");
    if (err === "access_denied") {
      reply(res, 200, "Sign-in cancelled. You can close this tab.");
      return finish({ error: new ChatgptError("cancelled") }, res);
    }
    if (err) return fail();
    const callbackClient = q.get("client_id");
    const clientId = callbackClient ?? p.expectedClientId;
    if (!clientId) return fail();
    if (p.expectedClientId && callbackClient && callbackClient !== p.expectedClientId) return fail();
    const code = q.get("code");
    if (!code) return fail();
    reply(res, 200, "drpk is connected. You can close this tab.");
    finish({ value: { code, clientId } }, res);
  });

  if (p.signal.aborted) onAbort();
  else p.signal.addEventListener("abort", onAbort, { once: true });

  return new Promise((resolve, reject) => {
    server.once("error", (cause) => {
      finish({ error: new ChatgptError("unavailable", { cause }) });
      reject(new ChatgptError("unavailable", { cause }));
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      if (settled) closeServer(); // aborted before the socket was listening
      resolve({ redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`, result });
    });
  });
}

async function postForm(fetchFn: typeof fetch, url: string, form: Record<string, string>): Promise<Response> {
  try {
    return await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  } catch (cause) {
    throw new ChatgptError("unavailable", { cause });
  }
}

async function readTokenResponse(res: Response, terminal: (code: string | undefined) => boolean): Promise<TokenResponse> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const code = typeof body?.error === "string" ? body.error : undefined;
    if (terminal(code)) throw new ChatgptError("chatgpt_login", { code });
    throw new ChatgptError(res.status >= 500 ? "unavailable" : "rejected", { code });
  }
  if (
    !body ||
    typeof body.access_token !== "string" ||
    typeof body.refresh_token !== "string" ||
    typeof body.id_token !== "string" ||
    typeof body.scope !== "string" ||
    typeof body.expires_in !== "number"
  ) {
    throw new ChatgptError("rejected");
  }
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    id_token: body.id_token,
    expires_in: body.expires_in,
    scope: body.scope,
  };
}

export async function exchangeCode(
  fetchFn: typeof fetch,
  p: { clientId: string; code: string; verifier: string; redirectUri: string },
): Promise<TokenResponse> {
  const res = await postForm(fetchFn, TOKEN_URL, {
    grant_type: "authorization_code",
    client_id: p.clientId,
    code: p.code,
    code_verifier: p.verifier,
    redirect_uri: p.redirectUri,
    resource: API_BASE,
  });
  return readTokenResponse(res, () => false);
}

export async function refreshTokens(fetchFn: typeof fetch, p: { clientId: string; refreshToken: string }): Promise<TokenResponse> {
  const res = await postForm(fetchFn, TOKEN_URL, {
    grant_type: "refresh_token",
    client_id: p.clientId,
    refresh_token: p.refreshToken,
    resource: API_BASE,
  });
  return readTokenResponse(res, (code) => code !== undefined && TERMINAL_REFRESH.has(code));
}

export async function revokeToken(fetchFn: typeof fetch, p: { clientId: string; refreshToken: string }): Promise<boolean> {
  try {
    const res = await postForm(fetchFn, REVOKE_URL, {
      token: p.refreshToken,
      token_type_hint: "refresh_token",
      client_id: p.clientId,
    });
    return res.ok;
  } catch {
    return false;
  }
}

function decodePart(part: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ChatgptError("rejected");
}

export async function verifyIdToken(
  fetchFn: typeof fetch,
  idToken: string,
  p: { clientId: string; nonce: string; now: number },
): Promise<{ sub: string; email: string | null }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new ChatgptError("rejected");
  const [h, pl, sig] = parts;
  const header = decodePart(h);
  if (header.alg !== "RS256") throw new ChatgptError("rejected");

  let jwks: { keys?: Array<Record<string, unknown>> } | null;
  try {
    const res = await fetchFn(JWKS_URL);
    if (!res.ok) throw new ChatgptError("unavailable");
    jwks = (await res.json()) as { keys?: Array<Record<string, unknown>> } | null;
  } catch (cause) {
    throw cause instanceof ChatgptError ? cause : new ChatgptError("unavailable", { cause });
  }
  const jwk = jwks?.keys?.find((k) => k.kid === header.kid);
  if (!jwk) throw new ChatgptError("rejected");

  let valid = false;
  try {
    valid = crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${h}.${pl}`),
      crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" }),
      Buffer.from(sig, "base64url"),
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new ChatgptError("rejected");

  const c = decodePart(pl);
  const audOk = c.aud === p.clientId || (Array.isArray(c.aud) && c.aud.includes(p.clientId));
  if (
    c.iss !== AUTH_BASE ||
    !audOk ||
    typeof c.exp !== "number" ||
    c.exp * 1000 <= p.now ||
    c.nonce !== p.nonce ||
    typeof c.sub !== "string" ||
    c.sub === ""
  ) {
    throw new ChatgptError("rejected");
  }
  return { sub: c.sub, email: typeof c.email === "string" ? c.email : null };
}

export function hasInferenceGrant(scope: string): boolean {
  return scope.split(/\s+/).includes("chatgpt.tokens.use.direct");
}
