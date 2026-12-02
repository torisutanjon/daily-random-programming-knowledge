/**
 * @jest-environment node
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ChatgptError } from "./chatgpt-errors";
import { createChatgptSession, type SessionDeps } from "./chatgpt-session";
import { createChatgptStore, type Credentials, type SecretBox } from "./chatgpt-store";

const realFetch = globalThis.fetch;

const b64url = (v: Buffer | string): string =>
  Buffer.from(v).toString("base64url");

const box: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from("ENC:" + Buffer.from(s).toString("base64")),
  decryptString: (e) =>
    Buffer.from(e.toString().slice(4), "base64").toString(),
};

const sse = (type: string, extra: Record<string, unknown> = {}): string =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`;

// ---- shared helpers for the G4 cases ----
const GRANT =
  "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const textStream = (text: string): Response => {
  const enc = new TextEncoder();
  const frames = [
    sse("response.output_text.delta", { delta: text }),
    sse("response.completed", { response: {} }),
  ];
  return new Response(
    new ReadableStream({
      start(c): void {
        for (const f of frames) c.enqueue(enc.encode(f));
        c.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
};
const err = (status: number, code: string): Response =>
  json({ error: { code } }, status);

const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = {
  keys: [
    {
      ...keys.publicKey.export({ format: "jwk" }),
      kid: "k1",
      alg: "RS256",
      use: "sig",
    },
  ],
};
const mintIdToken = (nonce: string): string => {
  const nowSec = Math.floor(Date.now() / 1000);
  const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const p = b64url(
    JSON.stringify({
      iss: "https://auth.openai.com",
      aud: "oaiapp_test",
      sub: "user-sub-SENTINEL",
      email: "me@example.com",
      exp: nowSec + 3600,
      iat: nowSec,
      nonce,
    }),
  );
  const sig = crypto.sign("RSA-SHA256", Buffer.from(h + "." + p), keys.privateKey);
  return `${h}.${p}.${b64url(sig)}`;
};

const seedCreds = (over: Partial<Credentials> = {}): Credentials => ({
  email: "me@example.com",
  subject: "user-sub-SENTINEL",
  clientId: "oaiapp_test",
  idToken: "IDT-OLD",
  accessToken: "AT-OLD",
  refreshToken: "RT-OLD",
  expiresAt: Date.now() + 3_600_000,
  scopes: GRANT.split(" "),
  savedAt: new Date().toISOString(),
  ...over,
});

interface World {
  session: ReturnType<typeof createChatgptSession>;
  store: ReturnType<typeof createChatgptStore>;
  sleep: jest.Mock<Promise<void>, [number?]>;
  authorizeUrls: URL[];
  refreshPosts: () => number;
  /** POSTs to /responses, in order. */
  respond: { n: number };
}

interface WorldOpts {
  seed?: Partial<Credentials> | null;
  tokenScope?: string;
  /** callback is never hit when false */
  callback?: boolean;
  refresh?: () => Response;
  /** the refresh call resolves only after this settles */
  refreshGate?: Promise<void>;
  revoke?: () => Response;
  responses?: (n: number) => Response;
  models?: unknown;
}

async function makeWorld(dir: string, o: WorldOpts = {}): Promise<World> {
  const store = createChatgptStore(dir, box);
  if (o.seed) {
    await store.setClientId("oaiapp_test");
    await store.saveCredentials(seedCreds(o.seed));
  }
  let nonce = "";
  let refreshes = 0;
  const respond = { n: 0 };
  const authorizeUrls: URL[] = [];
  const sleep = jest.fn(async (): Promise<void> => {});
  const fakeFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/.well-known/jwks.json")) return json(jwks);
    if (url.endsWith("/oauth/revoke")) return (o.revoke ?? (() => json({})))();
    if (url.endsWith("/oauth/token")) {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("grant_type") === "refresh_token") {
        refreshes++;
        if (o.refreshGate) await o.refreshGate;
        return (
          o.refresh ??
          ((): Response =>
            json({
              access_token: "AT-NEW",
              refresh_token: "RT-NEW",
              id_token: "IDT-NEW",
              expires_in: 3600,
              scope: GRANT,
            }))
        )();
      }
      return json({
        access_token: "AT-SENTINEL",
        refresh_token: "RT-SENTINEL",
        id_token: mintIdToken(nonce),
        token_type: "Bearer",
        expires_in: 3600,
        scope: o.tokenScope ?? GRANT,
      });
    }
    if (method === "GET" && url === "https://api.openai.com/v1/models") {
      return json(
        o.models ?? {
          models: [{ slug: "m1", display_name: "M1", visibility: "list" }],
        },
      );
    }
    if (method === "POST" && url === "https://api.openai.com/v1/responses") {
      return (o.responses ?? (() => textStream("ok")))(respond.n++);
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  }) as typeof fetch;
  const openExternal = async (url: string): Promise<void> => {
    const u = new URL(url);
    authorizeUrls.push(u);
    nonce = u.searchParams.get("nonce") ?? "";
    if (o.callback === false) return;
    const q = u.searchParams;
    await realFetch(
      `${q.get("redirect_uri")}?code=CODE-1&state=${q.get("state")}&client_id=oaiapp_test`,
    );
  };
  const deps: SessionDeps = {
    store,
    fetch: fakeFetch,
    openExternal,
    now: () => Date.now(),
    sleep,
  };
  const session = createChatgptSession(deps);
  if (o.seed) await session.restore();
  return {
    session,
    store,
    sleep,
    authorizeUrls,
    refreshPosts: () => refreshes,
    respond,
  };
}

const req = { model: "m1", instructions: "sys", input: "hi" };
const reason = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ChatgptError ? e.reason : "not-chatgpt-error";
  }
  return undefined;
};

describe("chatgpt session", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "drpk-siwc-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("signs in through the loopback callback and returns streamed text from a simulated OpenAI", async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const jwks = {
      keys: [
        {
          ...publicKey.export({ format: "jwk" }),
          kid: "k1",
          alg: "RS256",
          use: "sig",
        },
      ],
    };
    let nonce = "";
    const json = (body: unknown): Response =>
      new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    const bearer = (init?: RequestInit): void => {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer AT-SENTINEL",
      );
    };

    const fakeFetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "https://auth.openai.com/.well-known/jwks.json") {
        return json(jwks);
      }
      if (
        method === "POST" &&
        url === "https://auth.openai.com/api/accounts/oauth/token"
      ) {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get("grant_type")).toBe("authorization_code");
        expect(form.get("client_id")).toBe("oaiapp_test");
        const nowSec = Math.floor(Date.now() / 1000);
        const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
        const p = b64url(
          JSON.stringify({
            iss: "https://auth.openai.com",
            aud: "oaiapp_test",
            sub: "user-sub-SENTINEL",
            email: "me@example.com",
            exp: nowSec + 3600,
            iat: nowSec,
            nonce,
          }),
        );
        const sig = crypto.sign("RSA-SHA256", Buffer.from(h + "." + p), privateKey);
        return json({
          access_token: "AT-SENTINEL",
          refresh_token: "RT-SENTINEL",
          id_token: `${h}.${p}.${b64url(sig)}`,
          token_type: "Bearer",
          expires_in: 3600,
          scope:
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        });
      }
      if (method === "GET" && url === "https://api.openai.com/v1/models") {
        bearer(init);
        return json({
          models: [
            { slug: "gpt-test", display_name: "GPT Test", visibility: "list" },
            { slug: "hidden", display_name: "Hidden", visibility: "hide" },
          ],
        });
      }
      if (method === "POST" && url === "https://api.openai.com/v1/responses") {
        bearer(init);
        const body = JSON.parse(String(init?.body));
        expect(body.store).toBe(false);
        expect(body.stream).toBe(true);
        expect(Array.isArray(body.input)).toBe(true);
        const enc = new TextEncoder();
        const frames = [
          sse("response.output_text.delta", { delta: "Hel" }),
          sse("response.output_text.delta", { delta: "lo" }),
          sse("response.completed", { response: {} }),
        ];
        return new Response(
          new ReadableStream({
            start(c): void {
              for (const f of frames) c.enqueue(enc.encode(f));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      throw new Error(`unexpected fetch ${method} ${url}`);
    }) as typeof fetch;

    const openExternal = async (url: string): Promise<void> => {
      const u = new URL(url);
      const q = u.searchParams;
      expect(q.get("client_id")).toBe("dynamic_agent_client");
      expect(q.get("agent_name_hint")).toBe("drpk");
      expect(q.get("code_challenge_method")).toBe("S256");
      expect(q.get("scope")).toContain("chatgpt.tokens.use.direct");
      nonce = q.get("nonce") ?? "";
      const cb = `${q.get("redirect_uri")}?code=CODE-1&state=${q.get("state")}&client_id=oaiapp_test`;
      await realFetch(cb);
    };

    const session = createChatgptSession({
      store: createChatgptStore(dir, box),
      fetch: fakeFetch,
      openExternal,
      now: () => Date.now(),
      sleep: async () => {},
    });

    const { done } = await session.signIn();
    await done;

    const status = session.status();
    expect(status).toMatchObject({ state: "connected" });
    if (status.state !== "connected") throw new Error("not connected");
    expect(status.models).toEqual([
      { slug: "gpt-test", displayName: "GPT Test" },
    ]);
    expect(status.scopes).toContain("chatgpt.tokens.use.direct");

    const serialized = JSON.stringify(session.status());
    expect(serialized).not.toContain("AT-SENTINEL");
    expect(serialized).not.toContain("RT-SENTINEL");
    expect(serialized).not.toContain("user-sub-SENTINEL");

    await expect(
      session.respond({ model: "gpt-test", instructions: "sys", input: "hi" }),
    ).resolves.toBe("Hello");
  });

  describe("G4 cases", () => {
    it("restores stored credentials as connected, without leaking secrets in status", async () => {
      const w = await makeWorld(dir, { seed: {} });
      const st = w.session.status();
      expect(st.state).toBe("connected");
      const ser = JSON.stringify(st);
      for (const s of ["AT-OLD", "RT-OLD", "IDT-OLD", "user-sub-SENTINEL"]) {
        expect(ser).not.toContain(s);
      }
    });

    it("single-flights the refresh across concurrent respond calls", async () => {
      const w = await makeWorld(dir, { seed: { expiresAt: 0 } });
      await Promise.all([
        w.session.respond(req),
        w.session.respond(req),
        w.session.respond(req),
      ]);
      expect(w.refreshPosts()).toBe(1);
      expect((await w.store.loadCredentials())?.refreshToken).toBe("RT-NEW");
    });

    it("on a terminal refresh error goes to reauth, clears credentials, keeps clientId", async () => {
      const w = await makeWorld(dir, {
        seed: { expiresAt: 0 },
        refresh: () => json({ error: "invalid_grant" }, 400),
      });
      expect(await reason(w.session.respond(req))).toBe("chatgpt_login");
      expect(w.session.status()).toEqual({ state: "reauth" });
      expect(await w.store.loadCredentials()).toBeNull();
      expect((await w.store.getClient()).clientId).toBe("oaiapp_test");
      expect(await reason(w.session.respond(req))).toBe("chatgpt_login");
    });

    it("a sign-out during a refresh wins: the new tokens are discarded", async () => {
      let release!: () => void;
      const refreshGate = new Promise<void>((r) => (release = r));
      const w = await makeWorld(dir, { seed: { expiresAt: Date.now() - 1000 }, refreshGate });
      const pending = reason(w.session.respond(req));
      while (w.refreshPosts() === 0) await new Promise((r) => setImmediate(r));
      await w.session.signOut();
      release();
      expect(await pending).toBe("chatgpt_login");
      expect(await w.store.loadCredentials()).toBeNull();
      expect(w.session.status().state).toBe("signed_out");
    });

    it("forces one refresh and retries once on a 401", async () => {
      const w = await makeWorld(dir, {
        seed: {},
        responses: (n) => (n === 0 ? err(401, "x") : textStream("ok")),
      });
      await expect(w.session.respond(req)).resolves.toBe("ok");
      expect(w.refreshPosts()).toBe(1);
      expect(w.respond.n).toBe(2);
    });

    it("retries a 503 twice with backoff, then succeeds", async () => {
      const w = await makeWorld(dir, {
        seed: {},
        responses: (n) => (n < 2 ? err(503, "x") : textStream("ok")),
      });
      await expect(w.session.respond(req)).resolves.toBe("ok");
      expect(w.sleep.mock.calls).toEqual([[2000], [6000]]);
    });

    it("gives up as unavailable after three 503s", async () => {
      const w = await makeWorld(dir, { seed: {}, responses: () => err(503, "x") });
      expect(await reason(w.session.respond(req))).toBe("unavailable");
      expect(w.respond.n).toBe(3);
    });

    it("maps a 429 usage limit to chatgpt_limit without retrying", async () => {
      const w = await makeWorld(dir, {
        seed: {},
        responses: () => err(429, "subscription_sharing_usage_limit_exceeded"),
      });
      expect(await reason(w.session.respond(req))).toBe("chatgpt_limit");
      expect(w.respond.n).toBe(1);
      expect(w.sleep).not.toHaveBeenCalled();
    });

    it("sends the exact inference body, adding text.format only when given", async () => {
      const bodies: unknown[] = [];
      await makeWorld(dir, { seed: {} });
      const store = createChatgptStore(dir, box);
      const s = createChatgptSession({
        store,
        fetch: (async (_u: RequestInfo | URL, init?: RequestInit) => {
          bodies.push(JSON.parse(String(init?.body)));
          return textStream("ok");
        }) as typeof fetch,
        openExternal: async () => {},
        now: () => Date.now(),
        sleep: async () => {},
      });
      await s.restore();
      await s.respond(req);
      await s.respond({ ...req, format: { type: "json_object" } });
      expect(bodies[0]).toEqual({
        model: "m1",
        instructions: "sys",
        input: [{ role: "user", content: "hi" }],
        store: false,
        stream: true,
      });
      expect(bodies[1]).toMatchObject({ text: { format: { type: "json_object" } } });
    });

    it("rejects sign-in without the inference grant, saving nothing but the clientId", async () => {
      const w = await makeWorld(dir, { tokenScope: "openid profile email" });
      const { done } = await w.session.signIn();
      expect(await reason(done)).toBe("chatgpt_ineligible");
      expect(w.session.status()).toEqual({
        state: "error",
        reason: "chatgpt_ineligible",
      });
      expect(await w.store.loadCredentials()).toBeNull();
      expect((await w.store.getClient()).clientId).toBe("oaiapp_test");
    });

    it("rejects a concurrent signIn with busy", async () => {
      const w = await makeWorld(dir, { callback: false });
      const { done } = await w.session.signIn();
      expect(await reason(w.session.signIn())).toBe("busy");
      w.session.cancelSignIn();
      await reason(done);
    });

    it("cancelSignIn rejects done with cancelled and returns to signed_out", async () => {
      const w = await makeWorld(dir, { callback: false });
      const { done } = await w.session.signIn();
      expect(w.session.status()).toEqual({ state: "waiting" });
      w.session.cancelSignIn();
      expect(await reason(done)).toBe("cancelled");
      expect(w.session.status()).toEqual({ state: "signed_out" });
    });

    it("signOut confirms revoke on a 200 and clears everything", async () => {
      const w = await makeWorld(dir, { seed: {} });
      await expect(w.session.signOut()).resolves.toEqual({ revokeConfirmed: true });
      expect(w.session.status()).toEqual({ state: "signed_out" });
      expect(await w.store.loadCredentials()).toBeNull();
    });

    it("signOut clears credentials even when revoke fails three times", async () => {
      const w = await makeWorld(dir, { seed: {}, revoke: () => json({}, 500) });
      await expect(w.session.signOut()).resolves.toEqual({ revokeConfirmed: false });
      expect(w.sleep.mock.calls).toEqual([[1000], [2000]]);
      expect(w.session.status()).toEqual({ state: "signed_out" });
      expect(await w.store.loadCredentials()).toBeNull();
      expect((await w.store.getClient()).clientId).toBe("oaiapp_test");
    });

    it("refreshModels keeps only listed models in server order", async () => {
      const w = await makeWorld(dir, {
        seed: {},
        models: {
          models: [
            { slug: "b", display_name: "B", visibility: "list" },
            { slug: "h", display_name: "H", visibility: "hide" },
            { slug: "a", display_name: "A", visibility: "list" },
            { slug: "x", visibility: "list" },
          ],
        },
      });
      await expect(w.session.refreshModels()).resolves.toEqual([
        { slug: "b", displayName: "B" },
        { slug: "a", displayName: "A" },
      ]);
    });

    it("a returning account sends no id_token_hint (the ID token never enters a URL) and no agent_name_hint", async () => {
      const w = await makeWorld(dir, { seed: {}, callback: false });
      const { done } = await w.session.signIn();
      const q = w.authorizeUrls[0].searchParams;
      expect(q.get("client_id")).toBe("oaiapp_test");
      expect(q.has("id_token_hint")).toBe(false);
      expect(w.authorizeUrls[0].href).not.toContain("IDT-OLD");
      expect(q.has("agent_name_hint")).toBe(false);
      w.session.cancelSignIn();
      await reason(done);
    });
  });
});
