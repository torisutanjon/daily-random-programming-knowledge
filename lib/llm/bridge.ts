export type BridgeOp = "status" | "signIn" | "cancelSignIn" | "signOut" | "refreshModels" | "respond";
export interface BridgeModel {
  slug: string;
  displayName: string;
}
export interface BridgeStatus {
  state: "signed_out" | "waiting" | "connected" | "reauth" | "error";
  email?: string | null;
  models?: BridgeModel[];
  reason?: string;
  plan: "chatgpt";
}
export interface BridgePort {
  on(event: "message", listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

export const BRIDGE_TIMEOUT_MS = 200_000;

/** reason: a failure name from main (e.g. chatgpt_login, busy), or "desktop_only" (no port) or "timeout". */
export class BridgeError extends Error {
  readonly reason: string;
  readonly code: string | undefined;

  constructor(reason: string, code?: string) {
    super(`bridge: ${reason}`);
    this.name = "BridgeError";
    this.reason = reason;
    this.code = code;
  }
}

interface Pending {
  resolve: (result: unknown) => void;
  reject: (error: BridgeError) => void;
}
const pendingByPort = new WeakMap<BridgePort, Map<string, Pending>>();

function pendingFor(port: BridgePort): Map<string, Pending> {
  const existing = pendingByPort.get(port);
  if (existing) return existing;
  const map = new Map<string, Pending>();
  pendingByPort.set(port, map);
  port.on("message", (e) => {
    const data = e.data as { id?: unknown; ok?: unknown; result?: unknown; error?: { reason?: unknown; code?: unknown } } | null;
    if (typeof data !== "object" || data === null || typeof data.id !== "string") return;
    const entry = map.get(data.id);
    if (!entry) return;
    map.delete(data.id);
    if (data.ok) entry.resolve(data.result);
    else {
      const reason = typeof data.error?.reason === "string" ? data.error.reason : "unavailable";
      const code = typeof data.error?.code === "string" ? data.error.code : undefined;
      entry.reject(new BridgeError(reason, code));
    }
  });
  return map;
}

function defaultPort(): BridgePort | undefined {
  return (process as { parentPort?: BridgePort }).parentPort;
}

/** Sends { id, op, args } and resolves the matching reply's result, or throws BridgeError. */
export function callBridge<T>(op: BridgeOp, args?: unknown, port: BridgePort | undefined = defaultPort()): Promise<T> {
  if (!port) return Promise.reject(new BridgeError("desktop_only"));
  const pending = pendingFor(port);
  return new Promise<T>((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new BridgeError("timeout"));
    }, BRIDGE_TIMEOUT_MS);
    pending.set(id, {
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result as T);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    port.postMessage({ id, op, args });
  });
}

export type CallBridge = typeof callBridge;
