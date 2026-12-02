import { type BridgeModel, callBridge } from "@/lib/llm/bridge";
import { bridgeErrorResponse, guard } from "@/lib/http/guard";

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  try {
    const models = await callBridge<BridgeModel[]>("refreshModels");
    return Response.json({ models: models.map((m) => ({ slug: m.slug, displayName: m.displayName })) });
  } catch (error) {
    return bridgeErrorResponse(error);
  }
}
