/**
 * @jest-environment node
 */
import crypto from "node:crypto";
import { ChatgptError } from "./chatgpt-errors";
import {
  API_BASE,
  AUTH_BASE,
  SCOPES,
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  hasInferenceGrant,
  refreshTokens,
  revokeToken,
  startCallbackServer,
  verifyIdToken,
} from "./chatgpt-auth";

const b64u = (b: Buffer | string): string => Buffer.from(b).toString("base64url");

async function rejection(p: Promise<unknown>): Promise<ChatgptError> {
  try {
    await p;
  } catch (e) {
    return e as ChatgptError;
  }
  throw new Error("expected rejection");
}

describe("createPkce", () => {
  it("challenge is unpadded base64url sha256 of the verifier", () => {
    const { verifier, challenge } = createPkce();
    expect(challenge).toBe(crypto.createHash("sha256").update(verifier).digest("base64url"));
    expect(challenge).not.toContain("=");
  });
});

describe("buildAuthorizeUrl", () => {
  const base = { hostId: "host-1", redirectUri: "http://127.0.0.1:1234/auth/callback", state: "st", nonce: "no", challenge: "ch" };

  it("carries every parameter; null clientId uses the dynamic client and agent hint", () => {
    const u = new URL(buildAuthorizeUrl({ ...base, clientId: null, idTokenHint: "ignored" }));
    expect(u.origin + u.pathname).toBe(`${AUTH_BASE}/api/accounts/authorize`);
    const q = u.searchParams;
    expect(q.get("client_id")).toBe("dynamic_agent_client");
    expect(q.get("agent_name_hint")).toBe("drpk");
    expect(q.get("id_token_hint")).toBeNull();
    expect(q.get("ext_agent_host_id")).toBe("host-1");
    expect(q.get("response_type")).toBe("code");
    expect(q.get("redirect_uri")).toBe(base.redirectUri);
    expect(q.get("scope")).toBe(SCOPES);
    expect(q.get("resource")).toBe(API_BASE);
    expect(q.get("state")).toBe("st");
    expect(q.get("nonce")).toBe("no");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe("ch");
  });

  it("known clientId: no agent hint; id_token_hint only when given", () => {
    const a = new URL(buildAuthorizeUrl({ ...base, clientId: "c1" })).searchParams;
    expect(a.get("client_id")).toBe("c1");
    expect(a.get("agent_name_hint")).toBeNull();
    expect(a.get("id_token_hint")).toBeNull();
    const b = new URL(buildAuthorizeUrl({ ...base, clientId: "c1", idTokenHint: "hint" })).searchParams;
    expect(b.get("id_token_hint")).toBe("hint");
  });
});

describe("startCallbackServer", () => {
  const STATE = "good-state";
  let ctrl: AbortController;
  beforeEach(() => {
    ctrl = new AbortController();
  });

  async function start(expectedClientId: string | null = "c1", timeoutMs = 10_000) {
    const s = await startCallbackServer({ state: STATE, expectedClientId, timeoutMs, signal: ctrl.signal });
    // Avoid unhandled rejection warnings when a test asserts later.
    s.result.catch(() => undefined);
    return s;
  }
  const hit = (redirectUri: string, qs: string) => fetch(`${redirectUri}?${qs}`);
  async function expectClosed(redirectUri: string): Promise<void> {
    await expect(fetch(redirectUri)).rejects.toBeDefined();
  }

  it("redirect URI is loopback 127.0.0.1", async () => {
    const { redirectUri, result } = await start();
    expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    ctrl.abort();
    await rejection(result);
  });

  it("good callback resolves and the browser sees a 200 HTML page", async () => {
    const { redirectUri, result } = await start();
    const res = await hit(redirectUri, `state=${STATE}&code=abc&client_id=c1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("You can close this tab");
    await expect(result).resolves.toEqual({ code: "abc", clientId: "c1" });
    await expectClosed(redirectUri);
  });

  it("uses expectedClientId when the callback has none", async () => {
    const { redirectUri, result } = await start("c1");
    await hit(redirectUri, `state=${STATE}&code=abc`);
    await expect(result).resolves.toEqual({ code: "abc", clientId: "c1" });
  });

  it("wrong path is 404 and the attempt stays pending", async () => {
    const { redirectUri, result } = await start();
    const res = await fetch(redirectUri.replace("/auth/callback", "/other"));
    expect(res.status).toBe(404);
    const ok = await hit(redirectUri, `state=${STATE}&code=abc`);
    expect(ok.status).toBe(200);
    await expect(result).resolves.toEqual({ code: "abc", clientId: "c1" });
  });

  it.each([["state=nope&code=abc"], ["code=abc"]])("bad or missing state (%s) is 400 and rejected", async (qs) => {
    const { redirectUri, result } = await start();
    const res = await hit(redirectUri, qs);
    expect(res.status).toBe(400);
    expect((await rejection(result)).reason).toBe("rejected");
    await expectClosed(redirectUri);
  });

  it("access_denied with the right state is cancelled", async () => {
    const { redirectUri, result } = await start();
    const res = await hit(redirectUri, `state=${STATE}&error=access_denied`);
    expect(res.status).toBe(200);
    expect((await rejection(result)).reason).toBe("cancelled");
    await expectClosed(redirectUri);
  });

  it("other error is rejected", async () => {
    const { redirectUri, result } = await start();
    const res = await hit(redirectUri, `state=${STATE}&error=server_error`);
    expect(res.status).toBe(400);
    expect((await rejection(result)).reason).toBe("rejected");
  });

  it("new registration without client_id is rejected", async () => {
    const { redirectUri, result } = await start(null);
    const res = await hit(redirectUri, `state=${STATE}&code=abc`);
    expect(res.status).toBe(400);
    expect((await rejection(result)).reason).toBe("rejected");
    await expectClosed(redirectUri);
  });

  it("new registration with client_id resolves it", async () => {
    const { redirectUri, result } = await start(null);
    await hit(redirectUri, `state=${STATE}&code=abc&client_id=fresh`);
    await expect(result).resolves.toEqual({ code: "abc", clientId: "fresh" });
  });

  it("client_id differing from expected is rejected", async () => {
    const { redirectUri, result } = await start("c1");
    const res = await hit(redirectUri, `state=${STATE}&code=abc&client_id=other`);
    expect(res.status).toBe(400);
    expect((await rejection(result)).reason).toBe("rejected");
  });

  it("missing code is rejected", async () => {
    const { redirectUri, result } = await start();
    const res = await hit(redirectUri, `state=${STATE}&client_id=c1`);
    expect(res.status).toBe(400);
    expect((await rejection(result)).reason).toBe("rejected");
  });

  it("a second valid callback is a replay (400) or refused once closed", async () => {
    const { redirectUri, result } = await start();
    const first = await hit(redirectUri, `state=${STATE}&code=abc`);
    expect(first.status).toBe(200);
    await result;
    await expectClosed(redirectUri);
  });

  it("abort is cancelled and closes the port", async () => {
    const { redirectUri, result } = await start();
    ctrl.abort();
    expect((await rejection(result)).reason).toBe("cancelled");
    await expectClosed(redirectUri);
  });

  it("an already-aborted signal is cancelled immediately", async () => {
    ctrl.abort();
    const { redirectUri, result } = await start();
    expect((await rejection(result)).reason).toBe("cancelled");
    await expectClosed(redirectUri);
  });

  it("an abort-rejected result raises no unhandledRejection before the caller attaches", async () => {
    const spy = jest.fn();
    process.on("unhandledRejection", spy);
    try {
      ctrl.abort();
      const { result } = await startCallbackServer({ state: STATE, expectedClientId: "c1", timeoutMs: 10_000, signal: ctrl.signal });
      await new Promise((r) => setImmediate(r));
      expect(spy).not.toHaveBeenCalled();
      expect((await rejection(result)).reason).toBe("cancelled");
    } finally {
      process.off("unhandledRejection", spy);
    }
  });

  it("timeout is cancelled and closes the port", async () => {
    const { redirectUri, result } = await start("c1", 50);
    expect((await rejection(result)).reason).toBe("cancelled");
    await expectClosed(redirectUri);
  });
});

describe("token calls", () => {
  const tokens = { access_token: "a", refresh_token: "r", id_token: "i", expires_in: 3600, scope: "openid" };
  type Call = { url: string; init: RequestInit };

  function fake(status: number, body: unknown): { fetchFn: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { fetchFn, calls };
  }
  const throwing = (async () => {
    throw new TypeError("network");
  }) as unknown as typeof fetch;
  const form = (c: Call): URLSearchParams => new URLSearchParams(String(c.init.body));

  it("exchangeCode posts the form", async () => {
    const { fetchFn, calls } = fake(200, tokens);
    await expect(exchangeCode(fetchFn, { clientId: "c", code: "cd", verifier: "v", redirectUri: "http://127.0.0.1:1/auth/callback" })).resolves.toEqual(tokens);
    expect(calls[0].url).toBe(`${AUTH_BASE}/api/accounts/oauth/token`);
    expect(calls[0].init.method).toBe("POST");
    expect(new Headers(calls[0].init.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(form(calls[0]))).toEqual({
      grant_type: "authorization_code", client_id: "c", code: "cd", code_verifier: "v",
      redirect_uri: "http://127.0.0.1:1/auth/callback", resource: API_BASE,
    });
  });

  it("exchangeCode invalid_grant is rejected", async () => {
    const { fetchFn } = fake(400, { error: "invalid_grant" });
    const e = await rejection(exchangeCode(fetchFn, { clientId: "c", code: "cd", verifier: "v", redirectUri: "r" }));
    expect(e.reason).toBe("rejected");
    expect(e.code).toBe("invalid_grant");
  });

  it("refreshTokens posts the form with no scope", async () => {
    const { fetchFn, calls } = fake(200, tokens);
    await refreshTokens(fetchFn, { clientId: "c", refreshToken: "rt" });
    expect(Object.fromEntries(form(calls[0]))).toEqual({ grant_type: "refresh_token", client_id: "c", refresh_token: "rt", resource: API_BASE });
  });

  it.each(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"])(
    "refresh error %s is chatgpt_login",
    async (code) => {
      const { fetchFn } = fake(400, { error: code });
      const e = await rejection(refreshTokens(fetchFn, { clientId: "c", refreshToken: "rt" }));
      expect(e.reason).toBe("chatgpt_login");
      expect(e.code).toBe(code);
    },
  );

  it("refresh network failure and 5xx are unavailable", async () => {
    expect((await rejection(refreshTokens(throwing, { clientId: "c", refreshToken: "rt" }))).reason).toBe("unavailable");
    const { fetchFn } = fake(503, {});
    expect((await rejection(refreshTokens(fetchFn, { clientId: "c", refreshToken: "rt" }))).reason).toBe("unavailable");
  });

  it("a malformed 200 body is rejected", async () => {
    const { fetchFn } = fake(200, { access_token: "a" });
    expect((await rejection(refreshTokens(fetchFn, { clientId: "c", refreshToken: "rt" }))).reason).toBe("rejected");
  });

  it("error messages never contain tokens", async () => {
    const { fetchFn } = fake(400, { error: "invalid_grant" });
    const e = await rejection(refreshTokens(fetchFn, { clientId: "c", refreshToken: "SECRET-RT" }));
    expect(e.message).not.toContain("SECRET-RT");
  });

  it("revokeToken posts and reports success", async () => {
    const { fetchFn, calls } = fake(200, {});
    await expect(revokeToken(fetchFn, { clientId: "c", refreshToken: "rt" })).resolves.toBe(true);
    expect(calls[0].url).toBe(`${AUTH_BASE}/api/accounts/oauth/revoke`);
    expect(Object.fromEntries(form(calls[0]))).toEqual({ token: "rt", token_type_hint: "refresh_token", client_id: "c" });
  });

  it("revokeToken is false on network error or 5xx and never throws", async () => {
    await expect(revokeToken(throwing, { clientId: "c", refreshToken: "rt" })).resolves.toBe(false);
    const { fetchFn } = fake(500, {});
    await expect(revokeToken(fetchFn, { clientId: "c", refreshToken: "rt" })).resolves.toBe(false);
  });

  it("hasInferenceGrant", () => {
    expect(hasInferenceGrant("openid chatgpt.tokens.use.direct")).toBe(true);
    expect(hasInferenceGrant("openid profile")).toBe(false);
  });
});

describe("verifyIdToken", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const NOW = 1_700_000_000_000;
  const good = { iss: AUTH_BASE, aud: "c1", exp: NOW / 1000 + 600, nonce: "n1", sub: "sub-1", email: "u@example.com" };

  function sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: "k1" }): string {
    const h = b64u(JSON.stringify(header));
    const p = b64u(JSON.stringify(claims));
    return `${h}.${p}.${b64u(crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey))}`;
  }
  const jwksFetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as unknown as typeof fetch;
  const verify = (t: string) => verifyIdToken(jwksFetch, t, { clientId: "c1", nonce: "n1", now: NOW });

  it("valid token yields sub and email", async () => {
    await expect(verify(sign(good))).resolves.toEqual({ sub: "sub-1", email: "u@example.com" });
  });

  it("aud array containing clientId is accepted; missing email is null", async () => {
    await expect(verify(sign({ ...good, email: undefined, aud: ["x", "c1"] }))).resolves.toEqual({ sub: "sub-1", email: null });
  });

  it.each([
    ["iss", { iss: "https://evil.example" }],
    ["aud", { aud: "other" }],
    ["exp", { exp: NOW / 1000 - 1 }],
    ["nonce", { nonce: "bad" }],
    ["sub", { sub: "" }],
  ])("wrong %s is rejected", async (_n, patch) => {
    expect((await rejection(verify(sign({ ...good, ...patch })))).reason).toBe("rejected");
  });

  it("tampered payload is rejected", async () => {
    const [h, , s] = sign(good).split(".");
    const t = `${h}.${b64u(JSON.stringify({ ...good, sub: "attacker" }))}.${s}`;
    expect((await rejection(verify(t))).reason).toBe("rejected");
  });

  it("unknown kid and non-RS256 alg are rejected", async () => {
    expect((await rejection(verify(sign(good, { alg: "RS256", kid: "zzz" })))).reason).toBe("rejected");
    expect((await rejection(verify(sign(good, { alg: "none", kid: "k1" })))).reason).toBe("rejected");
  });

  it("malformed token is rejected", async () => {
    expect((await rejection(verify("a.b"))).reason).toBe("rejected");
  });

  it("JWKS network failure is unavailable", async () => {
    const throwing = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    const e = await rejection(verifyIdToken(throwing, sign(good), { clientId: "c1", nonce: "n1", now: NOW }));
    expect(e.reason).toBe("unavailable");
  });
});
