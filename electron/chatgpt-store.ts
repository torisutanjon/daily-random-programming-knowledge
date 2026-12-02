import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ChatgptError } from "./chatgpt-errors";

export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}
export interface Credentials {
  email: string | null; subject: string; clientId: string; idToken: string;
  accessToken: string; refreshToken: string; expiresAt: number; scopes: string[]; savedAt: string;
}
export interface ClientRecord { hostId: string; clientId: string | null }
export interface ChatgptStore {
  getClient(): Promise<ClientRecord>;
  setClientId(clientId: string): Promise<void>;
  loadCredentials(): Promise<Credentials | null>;
  saveCredentials(credentials: Credentials): Promise<void>;
  clearCredentials(): Promise<void>;
}

const CLIENT_FILE = "chatgpt-client.json";
const CREDENTIALS_FILE = "chatgpt-credentials.bin";

async function readOrNull(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, data, { mode: 0o600 });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export function createChatgptStore(dir: string, box: SecretBox): ChatgptStore {
  const clientPath = path.join(dir, CLIENT_FILE);
  const credentialsPath = path.join(dir, CREDENTIALS_FILE);

  async function readClient(): Promise<Partial<ClientRecord> | null> {
    const buf = await readOrNull(clientPath);
    if (!buf) return null;
    try {
      const parsed: unknown = JSON.parse(buf.toString("utf8"));
      return parsed && typeof parsed === "object" ? (parsed as Partial<ClientRecord>) : null;
    } catch {
      return null;
    }
  }

  async function getClient(): Promise<ClientRecord> {
    const parsed = await readClient();
    const clientId = typeof parsed?.clientId === "string" ? parsed.clientId : null;
    if (typeof parsed?.hostId === "string") return { hostId: parsed.hostId, clientId };
    const record: ClientRecord = { hostId: `urn:uuid:${crypto.randomUUID()}`, clientId };
    await writeAtomic(clientPath, JSON.stringify(record));
    return record;
  }

  return {
    getClient,

    async setClientId(clientId) {
      const current = await getClient();
      await writeAtomic(clientPath, JSON.stringify({ hostId: current.hostId, clientId }));
    },

    async loadCredentials() {
      const buf = await readOrNull(credentialsPath);
      if (!buf) return null;
      try {
        return JSON.parse(box.decryptString(buf)) as Credentials;
      } catch {
        return null;
      }
    },

    async saveCredentials(credentials) {
      if (!box.isEncryptionAvailable()) throw new ChatgptError("storage_unavailable");
      await writeAtomic(credentialsPath, box.encryptString(JSON.stringify(credentials)));
    },

    async clearCredentials() {
      await fs.rm(credentialsPath, { force: true });
    },
  };
}
