import { BridgeError } from "@/lib/llm/bridge";

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

/** CSRF + DNS-rebinding guard for the API routes. null = allowed; else a 403 Response. */
export function guard(request: Request, method: "GET" | "POST" | "PUT" | "DELETE"): Response | null {
  const port = process.env.PORT;
  const host = request.headers.get("host");
  const forbidden = errorResponse(403, "forbidden", "Forbidden");
  // The packaged app pins Host to its one port; unpackaged (no PORT) it must still be loopback.
  if (port ? host !== `127.0.0.1:${port}` : host === null || !LOOPBACK_HOST.test(host)) return forbidden;
  // Browsers label cross-site requests; same-origin fetches, navigations ("none") and Node fetch pass.
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return forbidden;
  if (method !== "GET") {
    const allowed = `http://${host}`;
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== allowed) return forbidden;
  }
  return null;
}

const MESSAGES: Record<string, string> = {
  busy: "A sign-in is already in progress.",
  storage_unavailable: "Secure storage isn't available on this computer.",
  chatgpt_desktop_only: "ChatGPT sign-in works only in the desktop app.",
};

export function bridgeErrorResponse(error: unknown): Response {
  if (!(error instanceof BridgeError)) {
    console.error(error);
    return errorResponse(500, "internal", "Something went wrong");
  }
  switch (error.reason) {
    case "busy":
      return errorResponse(409, "busy", MESSAGES.busy);
    case "storage_unavailable":
      return errorResponse(503, "storage_unavailable", MESSAGES.storage_unavailable);
    case "desktop_only":
      return errorResponse(503, "chatgpt_desktop_only", MESSAGES.chatgpt_desktop_only);
    default:
      return errorResponse(502, error.reason, "ChatGPT is unavailable right now — try again.");
  }
}
