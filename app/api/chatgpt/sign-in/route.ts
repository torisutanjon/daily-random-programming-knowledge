import { callBridge } from "@/lib/llm/bridge";
import { bridgeErrorResponse, guard } from "@/lib/http/guard";

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  try {
    await callBridge("signIn");
    return Response.json({}, { status: 202 });
  } catch (error) {
    return bridgeErrorResponse(error);
  }
}
