import { callBridge } from "@/lib/llm/bridge";
import { bridgeErrorResponse, guard } from "@/lib/http/guard";

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  try {
    const r = await callBridge<{ revokeConfirmed: boolean }>("signOut");
    return Response.json({ revokeConfirmed: Boolean(r.revokeConfirmed) });
  } catch (error) {
    return bridgeErrorResponse(error);
  }
}
