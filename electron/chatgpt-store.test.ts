/**
 * @jest-environment node
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ChatgptError } from "./chatgpt-errors";
import { createChatgptStore, type Credentials, type SecretBox } from "./chatgpt-store";

const SENTINEL = "SENTINEL-ACCESS-TOKEN-7f3a";
const KEY = 0x5a;

function xorBox(): SecretBox {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(Buffer.from(plain, "utf8").map((b) => b ^ KEY)),
    decryptString: (encrypted) => Buffer.from(encrypted.map((b) => b ^ KEY)).toString("utf8"),
  };
}

function credentials(): Credentials {
  return {
    email: "user@example.com",
    subject: "sub-1",
    clientId: "client-1",
    idToken: "id.token.value",
    accessToken: SENTINEL,
    refreshToken: "refresh-token-value",
    expiresAt: 1_000,
    scopes: ["openid", "chatgpt.tokens.use.direct"],
    savedAt: "2026-12-02T00:00:00.000Z",
  };
}

describe("chatgpt store", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "chatgpt-store-"));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("keeps the same stable host ID across calls and store instances", async () => {
    const first = createChatgptStore(dir, xorBox());
    const a = await first.getClient();
    const b = await first.getClient();
    const c = await createChatgptStore(dir, xorBox()).getClient();

    expect(a.hostId).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(b.hostId).toBe(a.hostId);
    expect(c.hostId).toBe(a.hostId);
    expect(a.clientId).toBeNull();
  });

  it("persists the client ID across store instances", async () => {
    await createChatgptStore(dir, xorBox()).setClientId("client-xyz");

    const client = await createChatgptStore(dir, xorBox()).getClient();
    expect(client.clientId).toBe("client-xyz");
  });

  it("round-trips saved credentials", async () => {
    const store = createChatgptStore(dir, xorBox());
    await store.saveCredentials(credentials());

    expect(await createChatgptStore(dir, xorBox()).loadCredentials()).toEqual(credentials());
  });

  it("never writes the access token in plaintext", async () => {
    await createChatgptStore(dir, xorBox()).saveCredentials(credentials());

    const raw = await fs.readFile(path.join(dir, "chatgpt-credentials.bin"));
    expect(raw.includes(SENTINEL)).toBe(false);
  });

  it("rejects save with storage_unavailable and writes no file when encryption is unavailable", async () => {
    const box: SecretBox = { ...xorBox(), isEncryptionAvailable: () => false };

    const store = createChatgptStore(dir, box);
    await expect(store.saveCredentials(credentials())).rejects.toMatchObject({
      reason: "storage_unavailable",
    });
    await expect(store.saveCredentials(credentials())).rejects.toBeInstanceOf(ChatgptError);
    await expect(fs.access(path.join(dir, "chatgpt-credentials.bin"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("loads a garbage credentials file as null", async () => {
    await fs.writeFile(path.join(dir, "chatgpt-credentials.bin"), Buffer.from("not-valid"));
    const box: SecretBox = {
      ...xorBox(),
      decryptString: () => {
        throw new Error("decrypt failed");
      },
    };

    expect(await createChatgptStore(dir, box).loadCredentials()).toBeNull();
  });

  it("clears credentials but keeps the client record", async () => {
    const store = createChatgptStore(dir, xorBox());
    await store.setClientId("client-keep");
    await store.saveCredentials(credentials());

    await store.clearCredentials();

    expect(await store.loadCredentials()).toBeNull();
    await expect(fs.access(path.join(dir, "chatgpt-credentials.bin"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect((await store.getClient()).clientId).toBe("client-keep");
  });

  it("returns null when no credentials file exists", async () => {
    expect(await createChatgptStore(dir, xorBox()).loadCredentials()).toBeNull();
  });
});
