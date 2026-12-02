import { ChatgptError, failureFor } from "./chatgpt-errors";

interface Frame {
  type?: unknown;
  delta?: unknown;
  code?: unknown;
  error?: { code?: unknown } | null;
  response?: { error?: { code?: unknown } | null } | null;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Parses one SSE frame's data lines. Returns undefined for frames with no data or [DONE]. */
function parseFrame(raw: string): Frame | undefined {
  const data = raw
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (data === "" || data === "[DONE]") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    // Never rethrow the SyntaxError: its message can echo part of the body.
    throw new ChatgptError("unavailable", { code: "malformed" });
  }
  return typeof parsed === "object" && parsed !== null ? (parsed as Frame) : undefined;
}

export async function readResponseStream(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const raw of frames) {
        const event = parseFrame(raw);
        if (!event) continue;
        switch (event.type) {
          case "response.output_text.delta":
            if (typeof event.delta === "string") text += event.delta;
            break;
          case "response.completed":
            return text;
          case "response.failed": {
            const code = stringOf(event.response?.error?.code);
            throw new ChatgptError(failureFor(code, 200), { code });
          }
          case "error": {
            const code = stringOf(event.code) ?? stringOf(event.error?.code);
            throw new ChatgptError(failureFor(code, 200), { code });
          }
          case "response.incomplete":
            throw new ChatgptError("unavailable", { code: "incomplete" });
        }
      }
      if (done) break;
    }
    throw new ChatgptError("unavailable", { code: "truncated" });
  } finally {
    // Release the HTTP body on every exit path. Errors from cancel are ignored so they cannot mask the result.
    await reader.cancel().catch(() => {});
  }
}
