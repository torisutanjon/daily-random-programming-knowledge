import { BridgeError, callBridge, type BridgeStatus } from "@/lib/llm/bridge";
import { bridgeErrorResponse, guard } from "@/lib/http/guard";

export async function GET(request: Request): Promise<Response> {
  const blocked = guard(request, "GET");
  if (blocked) return blocked;
  try {
    const s = await callBridge<BridgeStatus>("status");
    return Response.json({
      state: s.state,
      ...(s.email !== undefined && { email: s.email }),
      ...(s.models && { models: s.models.map((m) => ({ slug: m.slug, displayName: m.displayName })) }),
      ...(s.reason !== undefined && { reason: s.reason }),
    });
  } catch (error) {
    if (error instanceof BridgeError && error.reason === "desktop_only") {
      return Response.json({ state: "unavailable", reason: "desktop_only" });
    }
    return bridgeErrorResponse(error);
  }
}
