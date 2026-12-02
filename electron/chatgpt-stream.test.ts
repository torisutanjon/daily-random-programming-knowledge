/**
 * @jest-environment node
 */
import { ChatgptError } from "./chatgpt-errors";
import { readResponseStream } from "./chatgpt-stream";

const encoder = new TextEncoder();

/** Builds a body whose chunks are the given strings, so frames can split across chunks. */
function bodyOf(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function frame(event: Record<string, unknown>): string {
  return `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
}

async function failureOf(body: ReadableStream<Uint8Array>): Promise<ChatgptError> {
  try {
    await readResponseStream(body);
  } catch (error) {
    if (error instanceof ChatgptError) return error;
    throw error;
  }
  throw new Error("expected readResponseStream to reject");
}

describe("readResponseStream", () => {
  it("joins the deltas only once response.completed arrives, across chunk boundaries", async () => {
    const payload =
      frame({ type: "response.output_text.delta", delta: "Hel" }) +
      frame({ type: "response.output_text.delta", delta: "lo" }) +
      frame({ type: "response.completed" });
    const mid = Math.floor(payload.length / 2);
    const text = await readResponseStream(bodyOf(payload.slice(0, mid), payload.slice(mid)));
    expect(text).toBe("Hello");
  });

  it("accepts CRLF frame separators", async () => {
    const payload = [
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}`,
      "",
      `data: ${JSON.stringify({ type: "response.completed" })}`,
      "",
      "",
    ].join("\r\n");
    expect(await readResponseStream(bodyOf(payload))).toBe("ok");
  });

  it("ignores a data: [DONE] line", async () => {
    const payload =
      frame({ type: "response.output_text.delta", delta: "hi" }) +
      "data: [DONE]\n\n" +
      frame({ type: "response.completed" });
    expect(await readResponseStream(bodyOf(payload))).toBe("hi");
  });

  it("maps response.failed to the failure for its error code", async () => {
    const error = await failureOf(
      bodyOf(
        frame({
          type: "response.failed",
          response: { error: { code: "subscription_sharing_usage_limit_exceeded" } },
        }),
      ),
    );
    expect(error.reason).toBe("chatgpt_limit");
    expect(error.code).toBe("subscription_sharing_usage_limit_exceeded");
  });

  it("maps an unknown response.failed code to unavailable", async () => {
    const error = await failureOf(
      bodyOf(frame({ type: "response.failed", response: { error: { code: "mystery" } } })),
    );
    expect(error.reason).toBe("unavailable");
    expect(error.code).toBe("mystery");
  });

  it("maps an error event with a top-level code", async () => {
    const error = await failureOf(
      bodyOf(frame({ type: "error", code: "subscription_sharing_invalid_user" })),
    );
    expect(error.reason).toBe("chatgpt_login");
    expect(error.code).toBe("subscription_sharing_invalid_user");
  });

  it("maps an error event with a code under error", async () => {
    const error = await failureOf(
      bodyOf(frame({ type: "error", error: { code: "model_not_found" } })),
    );
    expect(error.reason).toBe("chatgpt_model");
    expect(error.code).toBe("model_not_found");
  });

  it("maps response.incomplete to unavailable", async () => {
    const error = await failureOf(bodyOf(frame({ type: "response.incomplete" })));
    expect(error.reason).toBe("unavailable");
    expect(error.code).toBe("incomplete");
  });

  it("maps a stream that ends without response.completed to unavailable", async () => {
    const error = await failureOf(
      bodyOf(frame({ type: "response.output_text.delta", delta: "partial" })),
    );
    expect(error.reason).toBe("unavailable");
    expect(error.code).toBe("truncated");
  });

  it("cancels the body when a failure ends the read, even though the stream stays open", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            frame({
              type: "response.failed",
              response: { error: { code: "subscription_sharing_usage_limit_exceeded" } },
            }),
          ),
        );
      },
      cancel() {
        cancelled = true;
      },
    });
    const error = await failureOf(body);
    expect(error.reason).toBe("chatgpt_limit");
    expect(cancelled).toBe(true);
  });
});
